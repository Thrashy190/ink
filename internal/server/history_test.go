package server

import (
	"fmt"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/store"
)

// Owners see what happened in their vault and the earlier text of its notes, and get back a version, or a deleted
// note; nobody else does.
func TestHistory(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}})
	k.addUser("ada", "correct horse battery", true)
	grace := k.addUser("grace", "another horse battery", false)
	ada, editor := k.web, newBrowser(t)
	k.login(ada, "ada", "correct horse battery")
	k.login(editor, "grace", "another horse battery")

	var team store.Vault
	k.call(ada, "POST", "/api/vaults", map[string]string{"name": "Team"}, &team)
	v := "/api/vaults/" + team.ID
	k.call(ada, "PUT", v+"/members/"+grace.ID, map[string]string{"role": "editor"}, nil)
	var note store.Note
	k.call(ada, "POST", v+"/notes", map[string]string{"title": "Plans", "content": "first draft"}, &note)
	n := v + "/notes/" + note.ID
	k.call(editor, "PATCH", n, map[string]string{"content": "second draft"}, nil)
	k.call(editor, "PATCH", n, map[string]string{"title": "Roadmap"}, nil)

	// The first edit kept the text before it
	var versions []store.Version
	waitFor(t, func() bool {
		k.call(ada, "GET", n+"/versions", nil, &versions)
		return len(versions) == 1
	})
	var first store.Version
	k.call(ada, "GET", fmt.Sprintf("%s/versions/%d", n, versions[0].ID), nil, &first)
	if first.Content != "first draft" || first.User == nil || first.User.Username != "grace" {
		t.Errorf("the version kept: %+v", first)
	}

	// Restoring it keeps the text it replaces
	if code := k.call(ada, "POST", fmt.Sprintf("%s/versions/%d/restore", n, versions[0].ID), nil, nil); code != http.StatusOK {
		t.Fatalf("restore: %d", code)
	}
	if got, _ := k.st.Note(t.Context(), store.Scope{VaultID: team.ID}, note.ID); got.Content != "first draft" {
		t.Errorf("after restoring: %q", got.Content)
	}
	k.call(ada, "GET", n+"/versions", nil, &versions)
	if len(versions) != 2 {
		t.Errorf("after restoring, %d versions, want 2", len(versions))
	}

	// A deleted note comes back
	k.call(editor, "DELETE", n, nil, nil)
	var back store.Note
	if code := k.call(ada, "POST", n+"/undelete", nil, &back); code != http.StatusOK || back.Title != "Roadmap" || back.Content != "first draft" {
		t.Errorf("undelete: %d %+v", code, back)
	}

	var acts []store.Activity
	k.call(ada, "GET", v+"/activity", nil, &acts)
	var got []string
	for _, a := range acts {
		got = append(got, a.Action)
	}
	slices.Reverse(got)
	want := []string{"member.add", "note.create", "note.edit", "note.rename", "note.restore", "note.delete", "note.restore"}
	if !slices.Equal(got, want) {
		t.Errorf("activity %v, want %v", got, want)
	}

	for _, path := range []string{v + "/activity", n + "/versions"} {
		if code := k.call(editor, "GET", path, nil, nil); code != http.StatusForbidden {
			t.Errorf("an editor reading %s: %d, want 403", path, code)
		}
	}
}

// waitFor waits up to 3 seconds for ok, for what happens a moment after a request (saved on its own goroutine).
func waitFor(t *testing.T, ok func() bool) {
	t.Helper()
	for i := 0; i < 60 && !ok(); i++ {
		time.Sleep(50 * time.Millisecond)
	}
}
