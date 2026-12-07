package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Thrashy190/ink/internal/store"
)

// fakeStore records the last note patch and answers everything else with zero values.
type fakeStore struct {
	Store // what a test does not override panics if called
	patch store.NotePatch
	err   error
}

func (f *fakeStore) Ping(context.Context) error                 { return nil }
func (f *fakeStore) Vault(context.Context) (store.Vault, error) { return store.Vault{}, nil }
func (f *fakeStore) CreateNote(context.Context, store.NewNote) (store.Note, error) {
	return store.Note{}, f.err
}
func (f *fakeStore) UpdateNote(_ context.Context, _ string, p store.NotePatch) (store.Note, []store.Note, error) {
	f.patch = p
	return store.Note{}, nil, f.err
}
func (f *fakeStore) DeleteNote(context.Context, string) error { return f.err }
func (f *fakeStore) CreateFolder(context.Context, store.NewFolder) (store.Folder, error) {
	return store.Folder{}, f.err
}
func (f *fakeStore) UpdateFolder(context.Context, string, store.FolderPatch) (store.Folder, error) {
	return store.Folder{}, f.err
}
func (f *fakeStore) DeleteFolder(context.Context, string) error { return f.err }
func (f *fakeStore) Search(context.Context, string, int) ([]store.SearchHit, error) {
	return nil, f.err
}

const noteID = "6f1c2a3e-8b4d-4c5e-9f60-718293a4b5c6"

func do(t *testing.T, st Store, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	NewRouter(st, nil).ServeHTTP(rec, req)
	return rec
}

func TestPatchNoteTellsNullFromMissing(t *testing.T) {
	st := &fakeStore{}

	do(t, st, http.MethodPatch, "/api/notes/"+noteID, `{"content":"hi"}`)
	if st.patch.Move {
		t.Error("a patch without folderId moved the note")
	}

	do(t, st, http.MethodPatch, "/api/notes/"+noteID, `{"folderId":null}`)
	if !st.patch.Move || st.patch.FolderID != nil {
		t.Errorf("folderId null: move = %v, folder = %v; want a move to the root", st.patch.Move, st.patch.FolderID)
	}

	do(t, st, http.MethodPatch, "/api/notes/"+noteID, `{"folderId":"`+noteID+`"}`)
	if !st.patch.Move || st.patch.FolderID == nil || *st.patch.FolderID != noteID {
		t.Errorf("folderId set: move = %v, folder = %v", st.patch.Move, st.patch.FolderID)
	}
}

func TestStatusCodes(t *testing.T) {
	tests := []struct {
		name         string
		err          error
		method, path string
		body         string
		want         int
	}{
		{"bad id", nil, http.MethodDelete, "/api/notes/nope", "", http.StatusNotFound},
		{"bad folder id", nil, http.MethodPost, "/api/notes", `{"title":"a","folderId":"x"}`, http.StatusBadRequest},
		{"bad json", nil, http.MethodPost, "/api/notes", `{`, http.StatusBadRequest},
		{"conflict", &store.Error{Kind: store.ErrConflict, Msg: "taken"}, http.MethodPost, "/api/notes", `{"title":"a"}`, http.StatusConflict},
		{"not found", &store.Error{Kind: store.ErrNotFound, Msg: "gone"}, http.MethodDelete, "/api/notes/" + noteID, "", http.StatusNotFound},
		{"deleted", nil, http.MethodDelete, "/api/notes/" + noteID, "", http.StatusNoContent},
		{"created", nil, http.MethodPost, "/api/folders", `{"name":"a"}`, http.StatusCreated},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := do(t, &fakeStore{err: tt.err}, tt.method, tt.path, tt.body)
			if rec.Code != tt.want {
				t.Errorf("status = %d, want %d (body %s)", rec.Code, tt.want, rec.Body)
			}
		})
	}
}
