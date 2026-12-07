package live

import (
	"context"
	"encoding/json"
	"sync"
	"testing"
	"time"

	"github.com/Thrashy190/ink/internal/store"
)

// memStore keeps notes in memory, in one vault.
type memStore struct {
	mu    sync.Mutex
	notes map[string]string
	saves int
}

const vault = "v1"

func (m *memStore) Note(_ context.Context, sc store.Scope, id string) (store.Note, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	text, ok := m.notes[id]
	if !ok || sc.VaultID != vault {
		return store.Note{}, &store.Error{Kind: store.ErrNotFound, Msg: "note not found"}
	}
	return store.Note{ID: id, Content: text}, nil
}

func (m *memStore) UpdateNote(_ context.Context, _ store.Scope, id string, p store.NotePatch) (store.Note, []store.Note, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.notes[id]; !ok {
		return store.Note{}, nil, &store.Error{Kind: store.ErrNotFound, Msg: "note not found"}
	}
	if p.Content != nil {
		m.notes[id] = *p.Content
		m.saves++
	}
	return store.Note{ID: id, Content: m.notes[id]}, nil, nil
}

func (m *memStore) text(id string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.notes[id]
}

type out map[string]any

// skipped keeps the messages next passed over, so a later call can still find them.
var skipped = map[*Conn][]out{}

// next is the first message of type typ the connection got, in order.
func next(t *testing.T, c *Conn, typ string) out {
	t.Helper()
	for i, m := range skipped[c] {
		if m["t"] == typ {
			skipped[c] = append(skipped[c][:i:i], skipped[c][i+1:]...)
			return m
		}
	}
	timeout := time.After(2 * time.Second)
	for {
		select {
		case b := <-c.Out():
			var m out
			if err := json.Unmarshal(b, &m); err != nil {
				t.Fatal(err)
			}
			if m["t"] == typ {
				return m
			}
			skipped[c] = append(skipped[c], m)
		case <-timeout:
			t.Fatalf("no %q message", typ)
		}
	}
}

func open(t *testing.T, h *Hub, c *Conn, note string) out {
	t.Helper()
	// The server says whether the person may change the note; here, as their role in the vault allows
	if err := h.Handle(context.Background(), c, In{T: "open", Note: note, Write: c.role.CanWrite()}); err != nil {
		t.Fatal(err)
	}
	return next(t, c, "doc")
}

func push(t *testing.T, h *Hub, c *Conn, version int, changes string) bool {
	t.Helper()
	_ = h.Handle(context.Background(), c, In{T: "push", Note: "n1", Version: version, Updates: []Update{{ClientID: c.ID, Changes: json.RawMessage(changes)}}})
	return next(t, c, "pushed")["ok"] == true
}

func TestTwoEditors(t *testing.T) {
	st := &memStore{notes: map[string]string{"n1": "hello"}}
	h := NewHub(st)
	h.saveAfter = 20 * time.Millisecond
	ada := h.Join(vault, Person{ID: "ada"}, store.RoleOwner)
	grace := h.Join(vault, Person{ID: "grace"}, store.RoleEditor)

	if d := open(t, h, ada, "n1"); d["doc"] != "hello" || d["version"] != 0.0 {
		t.Fatalf("ada opened %v", d)
	}
	open(t, h, grace, "n1")

	if !push(t, h, ada, 0, `[5,[0," world"]]`) {
		t.Fatal("ada's change was refused")
	}
	for _, c := range []*Conn{ada, grace} {
		if u := next(t, c, "updates"); u["version"] != 0.0 || len(u["updates"].([]any)) != 1 {
			t.Errorf("%s got %v", c.User.ID, u)
		}
	}
	// grace changed the old text: refused, she gets ada's change first and tries again
	if push(t, h, grace, 0, `[[5,"HELLO"]]`) {
		t.Fatal("a change from an old version was accepted")
	}
	if !push(t, h, grace, 1, `[[5,"HELLO"],6]`) {
		t.Fatal("the rebased change was refused")
	}
	deadline := time.Now().Add(2 * time.Second)
	for st.text("n1") != "HELLO world" && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if got := st.text("n1"); got != "HELLO world" {
		t.Errorf("saved %q", got)
	}
	// A change that does not fit the text is refused and changes nothing
	if push(t, h, ada, 2, `[3]`) {
		t.Error("changes for a shorter text were accepted")
	}
}

func TestReadersCannotChange(t *testing.T) {
	h := NewHub(&memStore{notes: map[string]string{"n1": "read me"}})
	reader := h.Join(vault, Person{ID: "ana"}, store.RoleReader)
	open(t, h, reader, "n1")
	if push(t, h, reader, 0, `[[7,"mine"]]`) {
		t.Fatal("a reader's change was accepted")
	}
	// Promoted, she can
	h.SetRole(vault, "ana", store.RoleEditor)
	if !push(t, h, reader, 0, `[[7,"ours"]]`) {
		t.Error("an editor's change was refused")
	}
}

func TestOtherVaultsNotes(t *testing.T) {
	h := NewHub(&memStore{notes: map[string]string{"n1": "secret"}})
	other := h.Join("v2", Person{ID: "mallory"}, store.RoleOwner)
	_ = h.Handle(context.Background(), other, In{T: "open", Note: "n1"})
	if m := next(t, other, "missing"); m["note"] != "n1" {
		t.Errorf("got %v", m)
	}
	// Even once the note is in memory for its own vault
	ada := h.Join(vault, Person{ID: "ada"}, store.RoleOwner)
	open(t, h, ada, "n1")
	_ = h.Handle(context.Background(), other, In{T: "open", Note: "n1"})
	next(t, other, "missing")
	if push(t, h, other, 0, `[[6,"mine"]]`) {
		t.Error("a change from another vault was accepted")
	}
}

// Opening again a note nobody changed since it was loaded, with the version already had, sends no updates as an empty
// list: it was null, the editor threw on it, and changes made while away waited for the next key to be sent.
func TestReopenWithNothingNew(t *testing.T) {
	h := NewHub(&memStore{notes: map[string]string{"n1": "a"}})
	ada := h.Join(vault, Person{ID: "ada"}, store.RoleOwner)
	d := open(t, h, ada, "n1")
	since := 0
	_ = h.Handle(context.Background(), ada, In{T: "open", Note: "n1", Since: &since, Epoch: d["epoch"].(string), Write: true})
	u := next(t, ada, "updates")
	if list, ok := u["updates"].([]any); !ok || len(list) != 0 {
		t.Errorf("nothing new: updates %#v, want an empty list", u["updates"])
	}
}

func TestReconnectCatchesUp(t *testing.T) {
	h := NewHub(&memStore{notes: map[string]string{"n1": "a"}})
	ada := h.Join(vault, Person{ID: "ada"}, store.RoleOwner)
	d := open(t, h, ada, "n1")
	push(t, h, ada, 0, `[1,[0,"b"]]`)
	push(t, h, ada, 1, `[2,[0,"c"]]`)

	again := h.Join(vault, Person{ID: "ada"}, store.RoleOwner)
	since := 1
	_ = h.Handle(context.Background(), again, In{T: "open", Note: "n1", Since: &since, Epoch: d["epoch"].(string), Write: true})
	if u := next(t, again, "updates"); u["version"] != 1.0 || len(u["updates"].([]any)) != 1 {
		t.Errorf("catching up from 1: %v", u)
	}
	_ = h.Handle(context.Background(), again, In{T: "open", Note: "n1", Since: &since, Epoch: "another"})
	if doc := next(t, again, "doc"); doc["doc"] != "abc" || doc["version"] != 2.0 {
		t.Errorf("from another epoch: %v", doc)
	}
}

// A rename saves every note in memory first, so the links it rewrites are in the latest text, and the rewritten text
// reaches whoever has the note open.
func TestRenameSeesUnsavedText(t *testing.T) {
	st := &memStore{notes: map[string]string{"n1": "x"}}
	h := NewHub(st)
	h.saveAfter = time.Hour
	ada := h.Join(vault, Person{ID: "ada"}, store.RoleOwner)
	open(t, h, ada, "n1")
	push(t, h, ada, 0, `[1,[0," [[Old]]"]]`)
	next(t, ada, "updates")

	err := h.Rename(context.Background(), vault, func() ([]store.Note, error) {
		if got := st.text("n1"); got != "x [[Old]]" {
			t.Errorf("the rename read %q, not the latest text", got)
		}
		st.notes["n1"] = "x [[New]]"
		return []store.Note{{ID: "n1", Content: "x [[New]]"}}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	u := next(t, ada, "updates")
	if u["version"] != 1.0 || u["updates"].([]any)[0].(map[string]any)["clientID"] != ServerClient {
		t.Errorf("the rewrite reached the editor as %v", u)
	}
}

func TestKick(t *testing.T) {
	h := NewHub(&memStore{notes: map[string]string{}})
	ana := h.Join(vault, Person{ID: "ana"}, store.RoleReader)
	h.Kick(vault, "ana")
	select {
	case <-ana.Done():
	case <-time.After(time.Second):
		t.Fatal("a removed member stays connected")
	}
}

// A guest hears that the tree changed, never what changed; and sees only the people in the note they have open.
func TestGuestsAreToldLess(t *testing.T) {
	h := NewHub(&memStore{notes: map[string]string{"n1": "shared", "n2": "private"}})
	ada := h.Join(vault, Person{ID: "ada"}, store.RoleOwner)
	guest := h.Join(vault, Person{ID: "gus"}, store.RoleGuest)
	next(t, guest, "hello")
	open(t, h, ada, "n2")
	h.ToVault(vault, "", map[string]any{"t": "note", "note": map[string]string{"id": "n2", "title": "Private plans"}})
	if m := next(t, guest, "tree"); len(m) != 1 {
		t.Errorf("the guest got %v", m)
	}
	for _, m := range skipped[guest] {
		if m["t"] == "presence" {
			t.Errorf("the guest learned where ada is: %v", m)
		}
	}
	_ = h.Handle(context.Background(), guest, In{T: "open", Note: "n1", Write: false})
	next(t, guest, "doc")
	if push(t, h, guest, 0, `[[6,"mine"]]`) {
		t.Error("a guest who may only read changed the note")
	}
}
