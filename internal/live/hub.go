// Package live keeps the people with a vault open in step: the notes they edit together, who is where, and what
// changed in the vault while they had it open.
//
// The hub is the authority for every note someone has open (the protocol of @codemirror/collab): it holds the text
// and a version, accepts a browser's changes only when they start from its latest version, and sends every accepted
// change to everyone with the note open, the sender too, which is how the sender learns they were accepted. Text is
// saved to Postgres a moment after the last change, and when Ink stops.
package live

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/Thrashy190/ink/internal/store"
)

// Store is what the hub needs from the database.
type Store interface {
	Note(ctx context.Context, sc store.Scope, id string) (store.Note, error)
	UpdateNote(ctx context.Context, sc store.Scope, id string, patch store.NotePatch) (store.Note, []store.Note, error)
}

const (
	// saveAfter is how long a note waits after its last change before it is saved.
	saveAfter = 1500 * time.Millisecond
	// keepFor is how long a note stays in memory after the last person closes it.
	keepFor = 10 * time.Minute
	// keepUpdates is how many accepted changes a note remembers, for a browser that reconnects to catch up with.
	keepUpdates = 1000
	// maxDocUnits caps a note's length, as the API caps a request (8 MiB).
	maxDocUnits = 8 << 20
	// outBuffer is how many messages wait for a slow browser before it is disconnected.
	outBuffer = 1024
)

// Person is someone connected, as the others see them.
type Person struct {
	ID          string `json:"id"`
	Username    string `json:"username"`
	DisplayName string `json:"displayName"`
}

// Update is one accepted change to a note: CodeMirror's ChangeSet in JSON, and the editor that made it.
type Update struct {
	ClientID string          `json:"clientID"`
	Changes  json.RawMessage `json:"changes"`
}

// ServerClient marks the changes the server makes itself, such as links rewritten by a rename.
const ServerClient = "ink-server"

// In is a message from a browser.
type In struct {
	T string `json:"t"`
	// open: the note, and what the browser already has of it (Since and Epoch), to send only what it misses
	Note  string `json:"note"`
	Since *int   `json:"since"`
	Epoch string `json:"epoch"`
	// push: the version the changes start from
	Version int      `json:"version"`
	Updates []Update `json:"updates"`
	// cursor
	Anchor int `json:"anchor"`
	Head   int `json:"head"`
	// Set by the server, never the browser, on open: whether this person may change the note, or may not even read it
	// (then it is "missing" to them, as a note that does not exist).
	Write bool `json:"-"`
	Deny  bool `json:"-"`
}

// Presence is where someone is in the vault: the note they have open, if any, and their selection in it.
type Presence struct {
	Conn   string `json:"conn"`
	User   Person `json:"user"`
	Note   string `json:"note"`
	Anchor int    `json:"anchor"`
	Head   int    `json:"head"`
}

// Conn is one browser tab with a vault open.
type Conn struct {
	ID    string
	Vault string
	User  Person

	out       chan []byte
	done      chan struct{}
	closeOnce sync.Once

	// guarded by Hub.mu
	role store.Role
	// guest: someone with only part of the vault shared with them, who is told less (see toVaultLocked)
	guest  bool
	note   string
	write  bool // may change note
	anchor int
	head   int
}

// Out is what to send the browser, in order.
func (c *Conn) Out() <-chan []byte { return c.out }

// Done is closed when the hub lets go of the connection: the browser should be disconnected.
func (c *Conn) Done() <-chan struct{} { return c.done }

func (c *Conn) presence() Presence {
	return Presence{Conn: c.ID, User: c.User, Note: c.note, Anchor: c.anchor, Head: c.head}
}

type doc struct {
	id, vault string
	text      []uint16
	version   int
	// updates are the changes accepted since version base
	base    int
	updates []Update
	// epoch tells this copy of the note apart from an earlier one, whose versions meant something else
	epoch    string
	subs     map[*Conn]struct{}
	dirty    bool
	timer    *time.Timer
	lastSeen time.Time
	// saved is the text as the database last had it; editor the last person who changed it since
	saved  string
	editor string
}

// Hub is shared by every connection.
type Hub struct {
	store Store
	// OnSave, when set, hears of every save of a note's text: its vault, the note as saved, its text before, and who
	// changed it last. It runs on its own goroutine. (The server finds new @mentions in it.)
	OnSave func(vault string, note store.Note, before, editor string)
	// saveAfter is how long a note waits after its last change before it is saved (tests shorten it)
	saveAfter time.Duration
	// writeMu orders the writes of notes' text to the database. Taken before mu, never after.
	writeMu sync.Mutex
	mu      sync.Mutex
	conns   map[*Conn]struct{}
	docs    map[string]*doc
}

func NewHub(st Store) *Hub {
	return &Hub{store: st, saveAfter: saveAfter, conns: map[*Conn]struct{}{}, docs: map[string]*doc{}}
}

func randomID() string {
	b := make([]byte, 9)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func message(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

// send queues a message; a browser too slow to take it is let go of, and reconnects.
func (h *Hub) send(c *Conn, msg []byte) {
	select {
	case c.out <- msg:
	default:
		h.dropLocked(c)
	}
}

// Join connects someone to a vault and tells them who else is there.
func (h *Hub) Join(vault string, user Person, role store.Role) *Conn {
	c := &Conn{ID: randomID(), Vault: vault, User: user, role: role, guest: role == store.RoleGuest, out: make(chan []byte, outBuffer), done: make(chan struct{})}
	h.mu.Lock()
	defer h.mu.Unlock()
	others := []Presence{}
	for o := range h.conns {
		if o.Vault == vault && sees(c, o) {
			others = append(others, o.presence())
		}
	}
	h.conns[c] = struct{}{}
	h.send(c, message(map[string]any{"t": "hello", "conn": c.ID, "role": role, "people": others}))
	h.presenceLocked(c)
	return c
}

// Leave disconnects a browser.
func (h *Hub) Leave(c *Conn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.dropLocked(c)
}

func (h *Hub) dropLocked(c *Conn) {
	if _, ok := h.conns[c]; !ok {
		return
	}
	delete(h.conns, c)
	h.unsubscribeLocked(c)
	c.closeOnce.Do(func() { close(c.done) })
	left := message(map[string]any{"t": "left", "conn": c.ID})
	for o := range h.conns {
		if o.Vault == c.Vault {
			h.send(o, left)
		}
	}
}

// sees says whether viewer is told where other is. A guest sees only the people in the note they have open: the rest
// of the vault is not theirs to know about.
func sees(viewer, other *Conn) bool {
	return !viewer.guest || other.note == "" || other.note == viewer.note
}

// presenceLocked tells the vault where c is now.
func (h *Hub) presenceLocked(c *Conn) {
	msg := message(map[string]any{"t": "presence", "presence": c.presence()})
	for o := range h.conns {
		if o.Vault == c.Vault && o != c && sees(o, c) {
			h.send(o, msg)
		}
	}
}

func (h *Hub) unsubscribeLocked(c *Conn) {
	if d := h.docs[c.note]; d != nil {
		delete(d.subs, c)
		d.lastSeen = time.Now()
	}
	c.note = ""
}

// ErrForbidden is a change from someone who may only read the vault.
var ErrForbidden = errors.New("you can read this vault, not change it")

// Handle acts on a message from a browser.
func (h *Hub) Handle(ctx context.Context, c *Conn, in In) error {
	switch in.T {
	case "open":
		return h.open(ctx, c, in)
	case "push":
		return h.push(c, in)
	case "cursor":
		h.mu.Lock()
		defer h.mu.Unlock()
		if c.note == in.Note {
			c.anchor, c.head = max(0, in.Anchor), max(0, in.Head)
			h.presenceLocked(c)
		}
		return nil
	case "close":
		h.mu.Lock()
		defer h.mu.Unlock()
		h.unsubscribeLocked(c)
		h.presenceLocked(c)
		return nil
	}
	return errors.New("unknown message")
}

// open subscribes the browser to a note and sends what it lacks: the changes since the version it has, or the whole
// note when those are no longer known.
func (h *Hub) open(ctx context.Context, c *Conn, in In) error {
	var d *doc
	err := ErrForbidden
	if !in.Deny {
		d, err = h.load(ctx, c.Vault, in.Note)
	}
	if err != nil {
		h.mu.Lock()
		h.send(c, message(map[string]any{"t": "missing", "note": in.Note}))
		h.mu.Unlock()
		return nil
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.note != d.id {
		h.unsubscribeLocked(c)
	}
	d.subs[c] = struct{}{}
	c.note, c.anchor, c.head, c.write = d.id, 0, 0, in.Write
	if in.Since != nil && in.Epoch == d.epoch && *in.Since >= d.base && *in.Since <= d.version {
		// Never nil: a note nobody changed since it was loaded has no updates, and null broke the editor
		missed := append([]Update{}, d.updates[*in.Since-d.base:]...)
		h.send(c, message(map[string]any{"t": "updates", "note": d.id, "version": *in.Since, "updates": missed}))
	} else {
		h.send(c, message(map[string]any{"t": "doc", "note": d.id, "epoch": d.epoch, "version": d.version, "doc": fromUnits(d.text)}))
	}
	h.presenceLocked(c)
	// A guest is told where people are only in the note they have open: those already there, now
	if c.guest {
		for o := range d.subs {
			if o != c {
				h.send(c, message(map[string]any{"t": "presence", "presence": o.presence()}))
			}
		}
	}
	return nil
}

// load returns the note's copy in memory, reading it from the database the first time.
func (h *Hub) load(ctx context.Context, vault, id string) (*doc, error) {
	h.mu.Lock()
	if d := h.docs[id]; d != nil {
		h.mu.Unlock()
		if d.vault != vault {
			return nil, errors.New("not in this vault")
		}
		return d, nil
	}
	h.mu.Unlock()
	note, err := h.store.Note(ctx, store.Scope{VaultID: vault}, id)
	if err != nil {
		return nil, err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if d := h.docs[id]; d != nil { // someone else read it meanwhile
		return d, nil
	}
	d := &doc{id: id, vault: vault, text: toUnits(note.Content), saved: note.Content, epoch: randomID(), subs: map[*Conn]struct{}{}, lastSeen: time.Now()}
	h.docs[id] = d
	return d, nil
}

// push applies a browser's changes when they start from the latest version, and sends them to everyone with the note
// open. Otherwise the browser is told no: the changes it lacks are on their way, and it sends its own again after them.
func (h *Hub) push(c *Conn, in In) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	d := h.docs[in.Note]
	if d == nil || d.vault != c.Vault || c.note != d.id {
		h.send(c, message(map[string]any{"t": "pushed", "note": in.Note, "ok": false}))
		return nil
	}
	if !c.write {
		h.send(c, message(map[string]any{"t": "pushed", "note": in.Note, "ok": false, "error": ErrForbidden.Error()}))
		return ErrForbidden
	}
	if in.Version != d.version || len(in.Updates) == 0 {
		h.send(c, message(map[string]any{"t": "pushed", "note": in.Note, "ok": false}))
		return nil
	}
	text := d.text
	for _, u := range in.Updates {
		if len(u.ClientID) > 64 {
			return errors.New("a client id is too long")
		}
		next, err := applyChanges(text, u.Changes)
		if err != nil {
			h.send(c, message(map[string]any{"t": "pushed", "note": in.Note, "ok": false, "error": err.Error()}))
			return err
		}
		if len(next) > maxDocUnits {
			h.send(c, message(map[string]any{"t": "pushed", "note": in.Note, "ok": false, "error": "the note is too long"}))
			return nil
		}
		text = next
	}
	h.acceptLocked(d, text, in.Updates)
	d.editor = c.User.ID
	h.send(c, message(map[string]any{"t": "pushed", "note": in.Note, "ok": true}))
	return nil
}

// acceptLocked makes text the note's latest version through updates, tells everyone with it open, and saves it soon.
func (h *Hub) acceptLocked(d *doc, text []uint16, updates []Update) {
	from := d.version
	d.text = text
	d.version += len(updates)
	d.updates = append(d.updates, updates...)
	if over := len(d.updates) - keepUpdates; over > 0 {
		d.updates = append([]Update(nil), d.updates[over:]...)
		d.base += over
	}
	msg := message(map[string]any{"t": "updates", "note": d.id, "version": from, "updates": updates})
	for c := range d.subs {
		h.send(c, msg)
	}
	d.dirty = true
	if d.timer == nil {
		d.timer = time.AfterFunc(h.saveAfter, func() { h.save(d) })
	} else {
		d.timer.Reset(h.saveAfter)
	}
}

// save writes a note's text to the database, then tells the vault the note changed.
func (h *Hub) save(d *doc) {
	h.writeMu.Lock()
	defer h.writeMu.Unlock()
	h.mu.Lock()
	if !d.dirty || h.docs[d.id] != d {
		h.mu.Unlock()
		return
	}
	text, version := fromUnits(d.text), d.version
	h.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	note, _, err := h.store.UpdateNote(ctx, store.Scope{VaultID: d.vault}, d.id, store.NotePatch{Content: &text})

	h.mu.Lock()
	defer h.mu.Unlock()
	switch {
	case errors.Is(err, store.ErrNotFound):
		h.forgetLocked(d.id)
	case err != nil:
		slog.Error("saving a note", "note", d.id, "err", err)
		d.timer.Reset(5 * time.Second)
	default:
		if d.version == version {
			d.dirty = false
		}
		before := d.saved
		d.saved = text
		if h.OnSave != nil {
			go h.OnSave(d.vault, note, before, d.editor)
		}
		h.toVaultLocked(d.vault, "", message(map[string]any{"t": "note", "note": note}))
	}
}

// Rename runs fn, a change that rewrites notes' text in the database (renaming a note rewrites the links to it), with
// every note of the vault in memory saved before and nobody's changes accepted until it is done. The notes fn changed
// are then given to whoever has them open, as changes from the server.
func (h *Hub) Rename(ctx context.Context, vault string, fn func() ([]store.Note, error)) error {
	h.writeMu.Lock()
	defer h.writeMu.Unlock()
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, d := range h.docs {
		if d.vault != vault || !d.dirty {
			continue
		}
		text := fromUnits(d.text)
		if _, _, err := h.store.UpdateNote(ctx, store.Scope{VaultID: vault}, d.id, store.NotePatch{Content: &text}); err != nil {
			return err
		}
		d.dirty = false
		d.saved = text
	}
	changed, err := fn()
	if err != nil {
		return err
	}
	for _, n := range changed {
		if d := h.docs[n.ID]; d != nil {
			h.replaceLocked(d, n.Content)
			d.dirty = false // the database has it already
			d.saved = n.Content
		}
	}
	return nil
}

func (h *Hub) replaceLocked(d *doc, content string) {
	next := toUnits(content)
	if changes, ok := diffChanges(d.text, next); ok {
		h.acceptLocked(d, next, []Update{{ClientID: ServerClient, Changes: changes}})
	}
}

// Replace sets a note's whole text for editor, a change that did not come from an editor (the API's PATCH). It
// reports whether the note was open in memory; when it was not, the caller saves it.
func (h *Hub) Replace(vault, id, content, editor string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	d := h.docs[id]
	if d == nil || d.vault != vault {
		return false
	}
	h.replaceLocked(d, content)
	d.editor = editor
	return true
}

// Edit changes a note's text with change, for editor, when the note is open in memory: whoever is editing it sees the
// change at once, and the hub saves it. It reports whether the note was open (when it was not, the caller changes the
// database's copy) and whether change changed anything.
func (h *Hub) Edit(vault, id, editor string, change func(text string) (string, bool)) (open, changed bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	d := h.docs[id]
	if d == nil || d.vault != vault {
		return false, false
	}
	next, ok := change(fromUnits(d.text))
	if !ok {
		return true, false
	}
	h.replaceLocked(d, next)
	d.editor = editor
	return true, true
}

// Forget drops a deleted note and tells whoever had it open.
func (h *Hub) Forget(id string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.forgetLocked(id)
}

func (h *Hub) forgetLocked(id string) {
	d := h.docs[id]
	if d == nil {
		return
	}
	if d.timer != nil {
		d.timer.Stop()
	}
	delete(h.docs, id)
	for c := range d.subs {
		c.note = ""
	}
}

// ToVault tells everyone with the vault open, except the connection except ("" for none), about a note or folder that
// changed. Guests are only told that something did, and load what they may see again: the message could be about a
// note that is not shared with them.
func (h *Hub) ToVault(vault, except string, msg any) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.toVaultLocked(vault, except, message(msg))
}

var treeChanged = message(map[string]any{"t": "tree"})

func (h *Hub) toVaultLocked(vault, except string, msg []byte) {
	for c := range h.conns {
		if c.Vault == vault && c.ID != except {
			if c.guest {
				h.send(c, treeChanged)
			} else {
				h.send(c, msg)
			}
		}
	}
}

// ToUser sends msg to one person's connections: in one vault, or in all of them when vault is "".
func (h *Hub) ToUser(vault, user, except string, msg any) {
	b := message(msg)
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.conns {
		if c.User.ID == user && (vault == "" || c.Vault == vault) && c.ID != except {
			h.send(c, b)
		}
	}
}

// SetRole changes what someone may do in a vault they have open, and tells them.
func (h *Hub) SetRole(vault, user string, role store.Role) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.conns {
		if c.Vault == vault && c.User.ID == user {
			c.role, c.guest = role, role == store.RoleGuest
			c.write = c.note != "" && role.CanWrite()
			h.send(c, message(map[string]any{"t": "role", "role": role}))
		}
	}
}

// Kick disconnects someone from a vault they are no longer in (vault "" for every vault: an account disabled or
// deleted), after telling them their vaults changed.
func (h *Hub) Kick(vault, user string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.conns {
		if c.User.ID == user && (vault == "" || c.Vault == vault) {
			h.send(c, message(map[string]any{"t": "vaults"}))
			h.dropLocked(c)
		}
	}
}

// CloseVault disconnects everyone from a deleted vault and forgets its notes.
func (h *Hub) CloseVault(vault string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.conns {
		if c.Vault == vault {
			h.send(c, message(map[string]any{"t": "vaults"}))
			h.dropLocked(c)
		}
	}
	for id, d := range h.docs {
		if d.vault == vault {
			h.forgetLocked(id)
		}
	}
}

// Run forgets the notes nobody has had open for a while, until ctx ends; then it saves what is still unsaved.
func (h *Hub) Run(ctx context.Context) {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			h.Flush()
			return
		case <-tick.C:
			h.mu.Lock()
			for id, d := range h.docs {
				if len(d.subs) == 0 && !d.dirty && time.Since(d.lastSeen) > keepFor {
					h.forgetLocked(id)
				}
			}
			h.mu.Unlock()
		}
	}
}

// Stop disconnects everyone and saves every note with unsaved changes: Ink is stopping. A browser reconnects to the
// next Ink and sends again what it had not had accepted.
func (h *Hub) Stop() {
	h.mu.Lock()
	for c := range h.conns {
		h.dropLocked(c)
	}
	h.mu.Unlock()
	h.Flush()
}

// Flush saves every note with unsaved changes, now.
func (h *Hub) Flush() {
	h.mu.Lock()
	var dirty []*doc
	for _, d := range h.docs {
		if d.dirty {
			dirty = append(dirty, d)
		}
	}
	h.mu.Unlock()
	for _, d := range dirty {
		h.save(d)
	}
}
