package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/store"
)

// dialLive opens a vault's live connection as the browser c, from origin.
func (k *ink) dialLive(c *http.Client, vaultID, origin string) (*websocket.Conn, *http.Response, error) {
	u, _ := url.Parse(k.srv.URL)
	header := http.Header{"Origin": {origin}}
	for _, ck := range c.Jar.Cookies(u) {
		header.Add("Cookie", ck.Name+"="+ck.Value)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return websocket.Dial(ctx, "ws"+strings.TrimPrefix(k.srv.URL, "http")+"/api/vaults/"+vaultID+"/live", &websocket.DialOptions{HTTPHeader: header})
}

// receive reads messages until one of type typ.
func receive(t *testing.T, ws *websocket.Conn, typ string) map[string]any {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		_, data, err := ws.Read(ctx)
		if err != nil {
			t.Fatalf("waiting for %q: %v", typ, err)
		}
		var m map[string]any
		_ = json.Unmarshal(data, &m)
		if m["t"] == typ {
			return m
		}
	}
}

func sendLive(t *testing.T, ws *websocket.Conn, msg any) {
	t.Helper()
	b, _ := json.Marshal(msg)
	if err := ws.Write(context.Background(), websocket.MessageText, b); err != nil {
		t.Fatal(err)
	}
}

func TestLiveEditing(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}})
	k.addUser("ada", "correct horse battery", true)
	grace := k.addUser("grace", "another horse battery", false)
	ada, other := k.web, newBrowser(t)
	k.login(ada, "ada", "correct horse battery")
	k.login(other, "grace", "another horse battery")

	var team store.Vault
	k.call(ada, "POST", "/api/vaults", map[string]string{"name": "Team"}, &team)
	var note store.Note
	k.call(ada, "POST", "/api/vaults/"+team.ID+"/notes", map[string]string{"title": "Plans", "content": "hello"}, &note)

	// Another site's page cannot open the connection with the browser's cookie
	if _, res, err := k.dialLive(ada, team.ID, "https://evil.example"); err == nil || res == nil || res.StatusCode != http.StatusForbidden {
		t.Errorf("a cross-site connection: %v", err)
	}
	// Nor can someone outside the vault
	if _, res, err := k.dialLive(other, team.ID, k.srv.URL); err == nil || res == nil || res.StatusCode != http.StatusNotFound {
		t.Errorf("an outsider's connection: %v", err)
	}

	k.call(ada, "PUT", "/api/vaults/"+team.ID+"/members/"+grace.ID, map[string]string{"role": "editor"}, nil)
	wa, _, err := k.dialLive(ada, team.ID, k.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer wa.CloseNow()
	wg, _, err := k.dialLive(other, team.ID, k.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer wg.CloseNow()
	receive(t, wa, "hello")
	receive(t, wg, "hello")

	sendLive(t, wa, map[string]any{"t": "open", "note": note.ID})
	sendLive(t, wg, map[string]any{"t": "open", "note": note.ID})
	if d := receive(t, wa, "doc"); d["doc"] != "hello" {
		t.Fatalf("ada opened %v", d)
	}
	receive(t, wg, "doc")
	sendLive(t, wg, map[string]any{"t": "push", "note": note.ID, "version": 0, "updates": []any{
		map[string]any{"clientID": "g", "changes": json.RawMessage(`[5,[0," world"]]`)},
	}})
	if u := receive(t, wa, "updates"); u["version"] != 0.0 {
		t.Errorf("ada got %v", u)
	}
	if p := receive(t, wg, "pushed"); p["ok"] != true {
		t.Errorf("grace's push: %v", p)
	}

	// Renaming over the API reaches the open editors too, and the text typed is saved first
	k.call(ada, "POST", "/api/vaults/"+team.ID+"/notes", map[string]string{"title": "Linker", "content": "see [[Plans]]"}, nil)
	title := "Roadmap"
	if code := k.call(ada, "PATCH", "/api/vaults/"+team.ID+"/notes/"+note.ID, map[string]any{"title": title}, nil); code != http.StatusOK {
		t.Fatalf("rename: %d", code)
	}
	saved, err := k.st.Note(context.Background(), store.Scope{VaultID: team.ID}, note.ID)
	if err != nil || saved.Content != "hello world" || saved.Title != title {
		t.Errorf("after the rename the note is %+v (%v)", saved, err)
	}

	// Taken out of the vault, grace is disconnected
	k.call(ada, "DELETE", "/api/vaults/"+team.ID+"/members/"+grace.ID, nil, nil)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		if _, _, err := wg.Read(ctx); err != nil {
			if websocket.CloseStatus(err) != closeNoVault {
				t.Errorf("grace's connection ended with %v, want %d", err, closeNoVault)
			}
			break
		}
	}
}

// A dated checkbox checked from Today: in the database for a note nobody has open, through the hub for one being
// edited, which the editor hears of; never by a reader.
func TestCheckingDatedCheckboxes(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}})
	k.addUser("ada", "correct horse battery", true)
	reader := k.addUser("ralph", "another horse battery", false)
	ada, rb := k.web, newBrowser(t)
	k.login(ada, "ada", "correct horse battery")
	k.login(rb, "ralph", "another horse battery")
	var team store.Vault
	k.call(ada, "POST", "/api/vaults", map[string]string{"name": "Team"}, &team)
	v := "/api/vaults/" + team.ID
	k.call(ada, "PUT", v+"/members/"+reader.ID, map[string]string{"role": "reader"}, nil)
	var closed, open store.Note
	k.call(ada, "POST", v+"/notes", map[string]string{"title": "Closed", "content": "- [ ] Send the report 📅 2026-12-08"}, &closed)
	k.call(ada, "POST", v+"/notes", map[string]string{"title": "Open", "content": "- [ ] Call Ana 📅 2026-12-07"}, &open)
	check := func(who *http.Client, note, text, due string, done bool) int {
		return k.call(who, "PUT", v+"/notes/"+note+"/check", map[string]any{"text": text, "due": due, "done": done, "today": "2026-12-07"}, nil)
	}

	if code := check(ada, closed.ID, "Send the report", "2026-12-08", true); code != http.StatusNoContent {
		t.Fatalf("checking a note nobody has open: %d", code)
	}
	if n, _ := k.st.Note(context.Background(), store.Scope{VaultID: team.ID}, closed.ID); n.Content != "- [x] Send the report 📅 2026-12-08 ✅ 2026-12-07" {
		t.Errorf("the note reads %q", n.Content)
	}
	if code := check(ada, closed.ID, "Send the report", "2026-12-08", true); code != http.StatusConflict {
		t.Errorf("checking it again: %d, want 409", code)
	}
	if code := check(rb, closed.ID, "Send the report", "2026-12-08", false); code != http.StatusForbidden {
		t.Errorf("a reader unchecking it: %d, want 403", code)
	}

	ws, _, err := k.dialLive(ada, team.ID, k.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.CloseNow()
	receive(t, ws, "hello")
	sendLive(t, ws, map[string]any{"t": "open", "note": open.ID})
	receive(t, ws, "doc")
	if code := check(ada, open.ID, "Call Ana", "2026-12-07", true); code != http.StatusNoContent {
		t.Fatalf("checking a note being edited: %d", code)
	}
	if u := receive(t, ws, "updates"); u == nil {
		t.Error("the editor did not hear of the box checked")
	}
}
