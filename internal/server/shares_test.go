package server

import (
	"context"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/store"
)

// A guest reaches what was shared with them, each part as its share allows, and nothing else of the vault: not in the
// tree, search, the API or the live connection.
func TestGuests(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}})
	k.addUser("ada", "correct horse battery", true)
	grace := k.addUser("grace", "another horse battery", false)
	ada, guest := k.web, newBrowser(t)
	k.login(ada, "ada", "correct horse battery")
	k.login(guest, "grace", "another horse battery")

	var team store.Vault
	k.call(ada, "POST", "/api/vaults", map[string]string{"name": "Team"}, &team)
	v := "/api/vaults/" + team.ID
	folder := func(name string, parent *string) store.Folder {
		var f store.Folder
		k.call(ada, "POST", v+"/folders", map[string]any{"name": name, "parentId": parent}, &f)
		return f
	}
	note := func(title string, folder *string, content string) store.Note {
		var n store.Note
		k.call(ada, "POST", v+"/notes", map[string]any{"title": title, "folderId": folder, "content": content}, &n)
		return n
	}
	shared := folder("Shared", nil)
	sub := folder("Sub", &shared.ID)
	private := folder("Private", nil)
	inSub := note("In sub", &sub.ID, "hello")
	secret := note("Secret", &private.ID, "launch codes; see [[Lonely]]")
	lonely := note("Lonely", nil, "on its own")

	share := func(body map[string]any) (int, store.Share) {
		var sh store.Share
		code := k.call(ada, "PUT", v+"/shares", body, &sh)
		return code, sh
	}
	if code, _ := share(map[string]any{"folderId": shared.ID, "userId": grace.ID, "role": "reader"}); code != http.StatusOK {
		t.Fatalf("sharing a folder: %d", code)
	}
	share(map[string]any{"noteId": lonely.ID, "userId": grace.ID, "role": "editor"})

	var vaults []store.Vault
	k.call(guest, "GET", "/api/vaults", nil, &vaults)
	if len(vaults) != 2 || vaults[1].ID != team.ID || vaults[1].Role != store.RoleGuest {
		t.Fatalf("grace's vaults: %+v", vaults)
	}

	var tree treeResponse
	k.call(guest, "GET", v+"/tree", nil, &tree)
	var titles, folders []string
	for _, n := range tree.Notes {
		titles = append(titles, n.Title)
	}
	for _, f := range tree.Folders {
		folders = append(folders, f.Name)
		if f.ID == shared.ID && f.ParentID != nil {
			t.Error("the shared folder is not at the guest's root")
		}
	}
	slices.Sort(titles)
	slices.Sort(folders)
	if tree.Access == nil || tree.Access.Notes[lonely.ID] != store.RoleEditor || tree.Access.Folders[sub.ID] != store.RoleReader || !slices.Contains(tree.Access.Roots, shared.ID) {
		t.Errorf("grace's access in the tree: %+v", tree.Access)
	}
	if !slices.Equal(titles, []string{"In sub", "Lonely"}) || !slices.Equal(folders, []string{"Shared", "Sub"}) {
		t.Errorf("grace's tree: notes %v, folders %v", titles, folders)
	}

	cases := []struct {
		what, method, path string
		body               any
		want               int
	}{
		{"edit a note not shared", "PATCH", v + "/notes/" + secret.ID, map[string]string{"content": "x"}, http.StatusNotFound},
		{"edit a note shared to read", "PATCH", v + "/notes/" + inSub.ID, map[string]string{"content": "x"}, http.StatusForbidden},
		{"edit a note shared to edit", "PATCH", v + "/notes/" + lonely.ID, map[string]string{"content": "mine too"}, http.StatusOK},
		{"delete what was shared", "DELETE", v + "/notes/" + lonely.ID, nil, http.StatusForbidden},
		{"make a note in a folder shared to read", "POST", v + "/notes", map[string]any{"title": "New", "folderId": shared.ID}, http.StatusForbidden},
		{"make a note at the root", "POST", v + "/notes", map[string]any{"title": "New"}, http.StatusForbidden},
		{"see who is in the vault", "GET", v + "/members", nil, http.StatusForbidden},
		{"share something", "PUT", v + "/shares", map[string]any{"noteId": lonely.ID, "userId": grace.ID, "role": "editor"}, http.StatusForbidden},
	}
	for _, c := range cases {
		if code := k.call(guest, c.method, c.path, c.body, nil); code != c.want {
			t.Errorf("a guest trying to %s: %d, want %d", c.what, code, c.want)
		}
	}
	var hits []store.SearchHit
	k.call(guest, "GET", v+"/search?q=launch", nil, &hits)
	if len(hits) != 0 {
		t.Errorf("grace's search found %+v", hits)
	}

	// Shared to edit, the folder's insides are hers to change; the folder itself stays its owners'
	share(map[string]any{"folderId": shared.ID, "userId": grace.ID, "role": "editor"})
	for _, c := range []struct {
		what, method, path string
		body               any
		want               int
	}{
		{"make a note in the folder", "POST", v + "/notes", map[string]any{"title": "Grace's", "folderId": sub.ID}, http.StatusCreated},
		{"rename a folder in it", "PATCH", v + "/folders/" + sub.ID, map[string]any{"name": "Below"}, http.StatusOK},
		{"rename the shared folder", "PATCH", v + "/folders/" + shared.ID, map[string]any{"name": "Mine"}, http.StatusForbidden},
		{"move a note out of it", "PATCH", v + "/notes/" + inSub.ID, map[string]any{"folderId": nil}, http.StatusForbidden},
		{"move a note into the private folder", "PATCH", v + "/notes/" + inSub.ID, map[string]any{"folderId": private.ID}, http.StatusForbidden},
	} {
		if code := k.call(guest, c.method, c.path, c.body, nil); code != c.want {
			t.Errorf("a guest editor trying to %s: %d, want %d", c.what, code, c.want)
		}
	}

	// Renaming rewrites links everywhere, but tells her only of what she may see
	var res updateNoteResponse
	k.call(guest, "PATCH", v+"/notes/"+lonely.ID, map[string]any{"title": "Not alone"}, &res)
	if len(res.Updated) != 0 {
		t.Errorf("the rename told grace about %+v", res.Updated)
	}
	if n, _ := k.st.Note(context.Background(), store.Scope{VaultID: team.ID}, secret.ID); n.Content != "launch codes; see [[Not alone]]" {
		t.Errorf("the link in the private note: %q", n.Content)
	}

	// Live: a note not shared is missing; a shared one opens
	ws, _, err := k.dialLive(guest, team.ID, k.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.CloseNow()
	if hello := receive(t, ws, "hello"); len(hello["people"].([]any)) != 0 {
		t.Errorf("grace was told who is in the vault: %v", hello["people"])
	}
	sendLive(t, ws, map[string]any{"t": "open", "note": secret.ID})
	if m := receive(t, ws, "missing"); m["note"] != secret.ID {
		t.Errorf("opening a note not shared: %v", m)
	}
	sendLive(t, ws, map[string]any{"t": "open", "note": lonely.ID})
	if d := receive(t, ws, "doc"); d["doc"] != "mine too" {
		t.Errorf("opening the shared note: %v", d)
	}
	// Something changes elsewhere in the vault: she hears only that her tree may have changed
	k.call(ada, "PATCH", v+"/notes/"+secret.ID, map[string]any{"title": "Top secret"}, nil)
	if m := receive(t, ws, "tree"); len(m) != 1 {
		t.Errorf("grace was told %v", m)
	}

	// Taking the share back disconnects her, and the folder is gone from what she reaches
	var all []store.Share
	k.call(ada, "GET", v+"/shares?folder="+shared.ID, nil, &all)
	if len(all) != 1 {
		t.Fatalf("shares on the folder: %+v", all)
	}
	k.call(ada, "DELETE", v+"/shares/"+all[0].ID, nil, nil)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		if _, _, err := ws.Read(ctx); err != nil {
			if websocket.CloseStatus(err) != closeNoVault {
				t.Errorf("after unsharing, the connection ended with %v", err)
			}
			break
		}
	}
	k.call(guest, "GET", v+"/tree", nil, &tree)
	if len(tree.Folders) != 0 || len(tree.Notes) != 1 {
		t.Errorf("after unsharing the folder, grace reaches %+v", tree)
	}

	// A member sees everything already: no share for them
	k.call(ada, "PUT", v+"/members/"+grace.ID, map[string]string{"role": "reader"}, nil)
	if code, _ := share(map[string]any{"noteId": secret.ID, "userId": grace.ID, "role": "editor"}); code != http.StatusConflict {
		t.Errorf("sharing with a member: %d, want 409", code)
	}
}
