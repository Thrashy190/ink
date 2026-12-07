package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/files"
	"github.com/Thrashy190/ink/internal/live"
	"github.com/Thrashy190/ink/internal/store"
)

// fakeStore records the last note patch and answers everything else with zero values. The signed-in user is a member
// of vaultID with role (owner when empty), and of no other vault.
type fakeStore struct {
	Store // what a test does not override panics if called
	patch store.NotePatch
	err   error
	role  store.Role
	scope store.Scope // the last one a note or folder call got
}

const vaultID = "3d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a"

func (f *fakeStore) Ping(context.Context) error { return nil }
func (f *fakeStore) VaultOf(_ context.Context, sc store.Scope) (store.Vault, error) {
	if sc.VaultID != vaultID {
		return store.Vault{}, &store.Error{Kind: store.ErrNotFound, Msg: "vault not found"}
	}
	role := f.role
	if role == "" {
		role = store.RoleOwner
	}
	return store.Vault{ID: vaultID, Name: "Personal", Role: role, Members: 1}, nil
}
func (f *fakeStore) Tree(context.Context, store.Scope) (store.Tree, error) { return store.Tree{}, nil }
func (f *fakeStore) SharedItems(context.Context, string) ([]string, error) { return nil, nil }
func (f *fakeStore) Note(_ context.Context, _ store.Scope, id string) (store.Note, error) {
	return store.Note{ID: id}, nil
}
func (f *fakeStore) Folder(_ context.Context, _ store.Scope, id string) (store.Folder, error) {
	return store.Folder{ID: id}, nil
}
func (f *fakeStore) Record(context.Context, string, store.NewActivity) error { return nil }

// Every board and event of the fake is the signed-in person's own
func (f *fakeStore) PageOf(_ context.Context, _, kind, id string) (store.Page, error) {
	return store.Page{Kind: kind, ID: id, OwnerID: &testUser.ID}, nil
}
func (f *fakeStore) KeepVersion(context.Context, string, store.Note, string, string, bool) error {
	return nil
}
func (f *fakeStore) CreateNote(_ context.Context, sc store.Scope, _ store.NewNote) (store.Note, error) {
	f.scope = sc
	return store.Note{}, f.err
}
func (f *fakeStore) UpdateNote(_ context.Context, sc store.Scope, _ string, p store.NotePatch) (store.Note, []store.Note, error) {
	f.scope, f.patch = sc, p
	return store.Note{}, nil, f.err
}
func (f *fakeStore) DeleteNote(context.Context, store.Scope, string) error { return f.err }
func (f *fakeStore) CreateFolder(context.Context, store.Scope, store.NewFolder) (store.Folder, error) {
	return store.Folder{}, f.err
}
func (f *fakeStore) UpdateFolder(context.Context, store.Scope, string, store.FolderPatch) (store.Folder, error) {
	return store.Folder{}, f.err
}
func (f *fakeStore) DeleteFolder(context.Context, store.Scope, string) error { return f.err }
func (f *fakeStore) Search(context.Context, store.Scope, string, int) ([]store.SearchHit, error) {
	return nil, f.err
}
func (f *fakeStore) CreateTask(_ context.Context, sc store.Scope, _ store.NewTask) (store.Task, error) {
	f.scope = sc
	return store.Task{}, f.err
}

// The fake has one account, signed in on every request that carries a session cookie, whatever its value.
var testUser = store.User{ID: "0b7c4e1a-2d3f-4a5b-8c6d-7e8f9a0b1c2d", Username: "ada", IsAdmin: true}

func (f *fakeStore) CountUsers(context.Context) (int, error) { return 1, nil }
func (f *fakeStore) SessionUser(context.Context, []byte) (store.User, store.Session, error) {
	return testUser, store.Session{UserID: testUser.ID, CreatedAt: time.Now(), LastSeenAt: time.Now()}, nil
}

// fakeAuth signs people in with passwords, set in the environment, so no setup is pending.
func fakeAuth(t *testing.T, st Store) *Auth {
	t.Helper()
	a, err := NewAuth(context.Background(), st, config.Config{SessionDays: 30, Auth: config.Auth{Mode: "local"}})
	if err != nil {
		t.Fatal(err)
	}
	return a
}

const noteID = "6f1c2a3e-8b4d-4c5e-9f60-718293a4b5c6"

// in is the path of something in the fake's vault.
func in(path string) string { return "/api/vaults/" + vaultID + path }

func do(t *testing.T, st Store, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(&http.Cookie{Name: cookiePlain, Value: "signed-in"})
	rec := httptest.NewRecorder()
	NewRouter(st, fakeAuth(t, st), live.NewHub(st), testFiles(t), nil).ServeHTTP(rec, req)
	return rec
}

func TestPatchNoteTellsNullFromMissing(t *testing.T) {
	st := &fakeStore{}

	do(t, st, http.MethodPatch, in("/notes/"+noteID), `{"content":"hi"}`)
	if st.patch.Move {
		t.Error("a patch without folderId moved the note")
	}

	do(t, st, http.MethodPatch, in("/notes/"+noteID), `{"folderId":null}`)
	if !st.patch.Move || st.patch.FolderID != nil {
		t.Errorf("folderId null: move = %v, folder = %v; want a move to the root", st.patch.Move, st.patch.FolderID)
	}

	do(t, st, http.MethodPatch, in("/notes/"+noteID), `{"folderId":"`+noteID+`"}`)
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
		{"bad id", nil, http.MethodDelete, in("/notes/nope"), "", http.StatusNotFound},
		{"bad folder id", nil, http.MethodPost, in("/notes"), `{"title":"a","folderId":"x"}`, http.StatusBadRequest},
		{"bad json", nil, http.MethodPost, in("/notes"), `{`, http.StatusBadRequest},
		{"conflict", &store.Error{Kind: store.ErrConflict, Msg: "taken"}, http.MethodPost, in("/notes"), `{"title":"a"}`, http.StatusConflict},
		{"not found", &store.Error{Kind: store.ErrNotFound, Msg: "gone"}, http.MethodDelete, in("/notes/" + noteID), "", http.StatusNotFound},
		{"deleted", nil, http.MethodDelete, in("/notes/" + noteID), "", http.StatusNoContent},
		{"created", nil, http.MethodPost, in("/folders"), `{"name":"a"}`, http.StatusCreated},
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

// Readers read a vault's notes and folders and change none of them; their own tasks they still keep. Someone who is not
// a member finds no vault at all.
func TestVaultRoles(t *testing.T) {
	reader := &fakeStore{role: store.RoleReader}
	if rec := do(t, reader, http.MethodGet, in("/tree"), ""); rec.Code != http.StatusOK {
		t.Errorf("a reader reading the tree: %d", rec.Code)
	}
	for _, r := range []struct{ method, path, body string }{
		{http.MethodPost, in("/notes"), `{"title":"a"}`},
		{http.MethodPatch, in("/notes/" + noteID), `{"content":"x"}`},
		{http.MethodDelete, in("/folders/" + noteID), ""},
		{http.MethodPatch, in(""), `{"name":"Mine now"}`},
		{http.MethodPut, in("/members/" + noteID), `{"role":"owner"}`},
		{http.MethodDelete, in("/members/" + noteID), ""},
	} {
		if rec := do(t, reader, r.method, r.path, r.body); rec.Code != http.StatusForbidden {
			t.Errorf("a reader: %s %s answered %d, want 403", r.method, r.path, rec.Code)
		}
	}
	if rec := do(t, reader, http.MethodPost, in("/tasks"), `{"title":"Read it","day":"2026-12-07"}`); rec.Code != http.StatusCreated {
		t.Errorf("a reader's own task: %d", rec.Code)
	}
	if reader.scope != (store.Scope{VaultID: vaultID, UserID: testUser.ID}) {
		t.Errorf("the task was scoped to %+v", reader.scope)
	}

	editor := &fakeStore{role: store.RoleEditor}
	if rec := do(t, editor, http.MethodPost, in("/notes"), `{"title":"a"}`); rec.Code != http.StatusCreated {
		t.Errorf("an editor creating a note: %d", rec.Code)
	}
	if rec := do(t, editor, http.MethodPatch, in(""), `{"name":"x"}`); rec.Code != http.StatusForbidden {
		t.Errorf("an editor renaming the vault: %d, want 403", rec.Code)
	}

	other := "/api/vaults/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"
	for _, path := range []string{other + "/tree", other + "/notes/" + noteID, "/api/vaults/not-a-uuid/tree"} {
		if rec := do(t, &fakeStore{}, http.MethodGet, path, ""); rec.Code != http.StatusNotFound {
			t.Errorf("GET %s, not a member: %d, want 404", path, rec.Code)
		}
	}
}

// testFiles keeps attachments in a folder the test throws away.
func testFiles(t *testing.T) *files.Store {
	t.Helper()
	fs, err := files.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return fs
}
