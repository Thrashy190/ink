package server

import (
	"net/http"
	"testing"

	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/store"
)

// A vault's notes are its members' only, each as their role allows; a member's tasks are theirs alone.
func TestVaultMembers(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}})
	k.addUser("ada", "correct horse battery", true)
	grace := k.addUser("grace", "another horse battery", false)
	ada, other := k.web, newBrowser(t)
	k.login(ada, "ada", "correct horse battery")
	k.login(other, "grace", "another horse battery")

	var team store.Vault
	if code := k.call(ada, "POST", "/api/vaults", map[string]string{"name": "Team"}, &team); code != http.StatusCreated || team.Role != store.RoleOwner {
		t.Fatalf("creating a vault: %d %+v", code, team)
	}
	v := "/api/vaults/" + team.ID
	var note store.Note
	if code := k.call(ada, "POST", v+"/notes", map[string]string{"title": "Plans"}, &note); code != http.StatusCreated {
		t.Fatalf("a note in the new vault: %d", code)
	}

	// Not a member: the vault does not exist for grace, nor does the note through any other vault
	if code := k.call(other, "GET", v+"/tree", nil, nil); code != http.StatusNotFound {
		t.Errorf("an outsider reading the tree: %d, want 404", code)
	}
	var mine []store.Vault
	k.call(other, "GET", "/api/vaults", nil, &mine)
	if len(mine) != 1 {
		t.Fatalf("grace's vaults: %+v, want her own only", mine)
	}
	if code := k.call(other, "PATCH", "/api/vaults/"+mine[0].ID+"/notes/"+note.ID, map[string]string{"content": "mine"}, nil); code != http.StatusNotFound {
		t.Errorf("editing ada's note through grace's own vault: %d, want 404", code)
	}

	// A reader reads and changes nothing
	if code := k.call(ada, "PUT", v+"/members/"+grace.ID, map[string]string{"role": "reader"}, nil); code != http.StatusOK {
		t.Fatalf("adding grace as a reader: %d", code)
	}
	var tree store.Tree
	if code := k.call(other, "GET", v+"/tree", nil, &tree); code != http.StatusOK || len(tree.Notes) != 1 {
		t.Errorf("a reader reading the tree: %d, %d notes", code, len(tree.Notes))
	}
	if code := k.call(other, "PATCH", v+"/notes/"+note.ID, map[string]string{"content": "mine"}, nil); code != http.StatusForbidden {
		t.Errorf("a reader editing: %d, want 403", code)
	}
	if code := k.call(other, "PUT", v+"/members/"+grace.ID, map[string]string{"role": "owner"}, nil); code != http.StatusForbidden {
		t.Errorf("a reader making herself owner: %d, want 403", code)
	}

	// Tasks are each member's own
	k.call(ada, "POST", v+"/tasks", map[string]string{"title": "Ada's", "day": "2026-12-07"}, nil)
	var tasks []store.Task
	k.call(other, "GET", v+"/tasks?from=2026-12-07&to=2026-12-07", nil, &tasks)
	if len(tasks) != 0 {
		t.Errorf("grace sees ada's tasks: %+v", tasks)
	}

	// An editor writes; the last owner cannot go
	k.call(ada, "PUT", v+"/members/"+grace.ID, map[string]string{"role": "editor"}, nil)
	if code := k.call(other, "PATCH", v+"/notes/"+note.ID, map[string]string{"content": "ours"}, nil); code != http.StatusOK {
		t.Errorf("an editor editing: %d", code)
	}
	if code := k.call(ada, "DELETE", v+"/members/"+userID(t, k, ada), nil, nil); code != http.StatusConflict {
		t.Errorf("the only owner leaving: %d, want 409", code)
	}

	// Leaving takes effect at once
	if code := k.call(other, "DELETE", v+"/members/"+grace.ID, nil, nil); code != http.StatusNoContent {
		t.Errorf("grace leaving: %d", code)
	}
	if code := k.call(other, "GET", v+"/tree", nil, nil); code != http.StatusNotFound {
		t.Errorf("after leaving: %d, want 404", code)
	}
}

func userID(t *testing.T, k *ink, c *http.Client) string {
	t.Helper()
	var me store.User
	k.call(c, "GET", "/api/me", nil, &me)
	return me.ID
}
