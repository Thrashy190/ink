package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// openTestStore migrates a throwaway schema in the database named by INK_TEST_DATABASE_URL
// and drops it when the test ends. Without that variable the test is skipped.
func openTestStore(t *testing.T) *Store {
	t.Helper()
	return openTestStoreAt(t, "")
}

// openTestStoreAt is openTestStore with the migrations applied up to and including last only ("" for all).
func openTestStoreAt(t *testing.T, last string) *Store {
	t.Helper()
	url := os.Getenv("INK_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set INK_TEST_DATABASE_URL to run the Postgres tests")
	}
	ctx := context.Background()
	schema := fmt.Sprintf("ink_test_%d", time.Now().UnixNano())

	admin, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	// The first migration creates pg_trgm in the first schema on the search path: in a test, its own schema, which is
	// dropped afterwards and takes the extension along while tests in other packages still use it. On a fresh
	// database (as in CI) they failed with "operator class gin_trgm_ops does not exist". Keep it in public instead.
	if _, err := admin.Exec(ctx, "CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public"); err != nil && !createdMeanwhile(err) {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = admin.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
		_ = admin.Close(context.Background())
	})

	sep := "?"
	if strings.Contains(url, "?") {
		sep = "&"
	}
	st, err := Open(ctx, url+sep+"search_path="+schema+",public")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	if err := st.migrate(ctx, last); err != nil {
		t.Fatal(err)
	}
	return st
}

func must[T any](t *testing.T) func(T, error) T {
	return func(v T, err error) T {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
}

func TestRenameRewritesLinks(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")

	alpha := must[Note](t)(st.CreateNote(ctx, sc, NewNote{Title: "Alpha"}))
	beta := must[Note](t)(st.CreateNote(ctx, sc, NewNote{Title: "Beta", Content: "See [[alpha]] and [[Alpha#Intro|this]]. `[[Alpha]]`"}))

	title := "Gamma"
	renamed, changed, err := st.UpdateNote(ctx, sc, alpha.ID, NotePatch{Title: &title})
	if err != nil {
		t.Fatal(err)
	}
	if renamed.Title != "Gamma" {
		t.Errorf("title = %q", renamed.Title)
	}
	if len(changed) != 1 || changed[0].ID != beta.ID {
		t.Fatalf("changed = %+v, want only Beta", changed)
	}
	if want := "See [[Gamma]] and [[Gamma#Intro|this]]. `[[Alpha]]`"; changed[0].Content != want {
		t.Errorf("content = %q, want %q", changed[0].Content, want)
	}

	if _, err := st.CreateNote(ctx, sc, NewNote{Title: "gamma"}); !errors.Is(err, ErrConflict) {
		t.Errorf("duplicate title: err = %v, want ErrConflict", err)
	}
	other := "GAMMA"
	if _, _, err := st.UpdateNote(ctx, sc, beta.ID, NotePatch{Title: &other}); !errors.Is(err, ErrConflict) {
		t.Errorf("rename onto a taken title: err = %v, want ErrConflict", err)
	}
}

func TestFolders(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")

	parent := must[Folder](t)(st.CreateFolder(ctx, sc, NewFolder{Name: "Projects"}))
	child := must[Folder](t)(st.CreateFolder(ctx, sc, NewFolder{Name: "Atlas", ParentID: &parent.ID}))
	note := must[Note](t)(st.CreateNote(ctx, sc, NewNote{Title: "Kickoff", FolderID: &child.ID}))

	if _, err := st.UpdateFolder(ctx, sc, parent.ID, FolderPatch{Move: true, ParentID: &child.ID}); !errors.Is(err, ErrInvalid) {
		t.Errorf("moving a folder into its child: err = %v, want ErrInvalid", err)
	}
	if _, err := st.CreateFolder(ctx, sc, NewFolder{Name: "atlas", ParentID: &parent.ID}); !errors.Is(err, ErrConflict) {
		t.Errorf("duplicate sibling name: err = %v, want ErrConflict", err)
	}
	if _, err := st.CreateFolder(ctx, sc, NewFolder{Name: "Atlas"}); err != nil {
		t.Errorf("same name in another folder: %v", err)
	}

	moved, _, err := st.UpdateNote(ctx, sc, note.ID, NotePatch{Move: true})
	if err != nil || moved.FolderID != nil {
		t.Fatalf("move to root: folder = %v, err = %v", moved.FolderID, err)
	}
	if _, _, err := st.UpdateNote(ctx, sc, note.ID, NotePatch{Move: true, FolderID: &child.ID}); err != nil {
		t.Fatal(err)
	}

	if err := st.DeleteFolder(ctx, sc, parent.ID); err != nil {
		t.Fatal(err)
	}
	v := must[Tree](t)(st.Tree(ctx, sc))
	if len(v.Notes) != 0 || len(v.Folders) != 1 {
		t.Errorf("after deleting Projects: %d notes, %d folders; want 0 and 1", len(v.Notes), len(v.Folders))
	}
}

func TestSearch(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")

	must[Note](t)(st.CreateNote(ctx, sc, NewNote{Title: "Garden", Content: "Plant tomatoes in spring. #ideas"}))
	must[Note](t)(st.CreateNote(ctx, sc, NewNote{Title: "Tomato soup", Content: "A recipe."}))
	must[Note](t)(st.CreateNote(ctx, sc, NewNote{Title: "Unrelated", Content: "Nothing here."}))

	hits := must[[]SearchHit](t)(st.Search(ctx, sc, "tomat", 10))
	if len(hits) != 2 || hits[0].Title != "Tomato soup" {
		t.Fatalf("hits = %+v, want title match first", hits)
	}
	if !strings.Contains(hits[1].Snippet, MarkStart+"tomatoes"+MarkEnd) {
		t.Errorf("snippet = %q, want the match marked", hits[1].Snippet)
	}

	tags := must[[]SearchHit](t)(st.Search(ctx, sc, "#ideas", 10))
	if len(tags) != 1 || !strings.Contains(tags[0].Snippet, MarkStart) {
		t.Errorf("tag search = %+v", tags)
	}
	if empty := must[[]SearchHit](t)(st.Search(ctx, sc, "  ", 10)); len(empty) != 0 {
		t.Errorf("blank query returned %d hits", len(empty))
	}
}

// newScope makes an account and returns the vault it starts with, as that account.
func newScope(t *testing.T, st *Store, username string) Scope {
	t.Helper()
	ctx := context.Background()
	u := must[User](t)(st.CreateUser(ctx, NewUser{ID: newID(""), Username: username}))
	vaults := must[[]Vault](t)(st.Vaults(ctx, u.ID))
	if len(vaults) != 1 {
		t.Fatalf("a new account has %d vaults, want 1", len(vaults))
	}
	return Scope{VaultID: vaults[0].ID, UserID: u.ID}
}

// createdMeanwhile says whether err comes from another test creating the same extension at the same moment.
func createdMeanwhile(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && (pgErr.Code == "23505" || pgErr.Code == "42710")
}
