package server

import (
	"context"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/Thrashy190/ink/internal/markdown"
	"github.com/Thrashy190/ink/internal/store"
)

// mentionDelay is how long a new @mention has to stay in a note before its person is told. Text is saved while it is
// typed, so "@di" may be on its way to "@diego": waiting keeps "di" from hearing of it.
var mentionDelay = 20 * time.Second

// mentions tells people they were @mentioned in a note they can read.
type mentions struct {
	h       *handlers
	mu      sync.Mutex
	pending map[string]*pendingMentions // by note
}

type pendingMentions struct {
	vault, by string
	names     map[string]bool
	timer     *time.Timer
}

// saved hears of a note's text saved (live.Hub.OnSave, and the API): the names it mentions that its text before did not
// are checked again after mentionDelay.
func (m *mentions) saved(vault string, note store.Note, before, by string) {
	old := map[string]bool{}
	for _, name := range markdown.Mentions(before) {
		old[name] = true
	}
	var fresh []string
	for _, name := range markdown.Mentions(note.Content) {
		if !old[name] {
			fresh = append(fresh, name)
		}
	}
	if len(fresh) == 0 {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	p := m.pending[note.ID]
	if p == nil {
		p = &pendingMentions{vault: vault, names: map[string]bool{}}
		m.pending[note.ID] = p
		id := note.ID
		p.timer = time.AfterFunc(mentionDelay, func() { m.fire(id) })
	} else {
		p.timer.Reset(mentionDelay)
	}
	p.by = by
	for _, name := range fresh {
		p.names[name] = true
	}
}

// fire tells the people still mentioned in the note, and able to read it, that they were.
func (m *mentions) fire(noteID string) {
	m.mu.Lock()
	p := m.pending[noteID]
	delete(m.pending, noteID)
	m.mu.Unlock()
	if p == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	st := m.h.store
	note, err := st.Note(ctx, store.Scope{VaultID: p.vault}, noteID)
	if err != nil {
		return // deleted meanwhile
	}
	still := map[string]bool{}
	for _, name := range markdown.Mentions(note.Content) {
		still[name] = true
	}
	for name := range p.names {
		if !still[name] {
			continue
		}
		u, err := st.UserByUsername(ctx, name)
		if err != nil || u.Disabled || u.ID == p.by {
			continue
		}
		sc := store.Scope{VaultID: p.vault, UserID: u.ID}
		v, err := st.VaultOf(ctx, sc)
		if err != nil {
			continue // not in the vault: mentioning them tells them nothing
		}
		if v.Role == store.RoleGuest {
			a, err := st.GuestAccess(ctx, sc)
			if err != nil || a.NoteRole(note) == "" {
				continue
			}
		}
		m.h.notify(ctx, store.NewNotification{UserID: u.ID, Kind: "mention", VaultID: p.vault, NoteID: &note.ID, ActorID: p.by, Title: note.Title})
	}
}

// notify stores a notification and sends it to the person's open tabs.
func (h *handlers) notify(ctx context.Context, in store.NewNotification) {
	n, err := h.store.Notify(ctx, in)
	if err != nil {
		slog.Error("notifying", "kind", in.Kind, "err", err)
		return
	}
	h.hub.ToUser("", in.UserID, "", map[string]any{"t": "notification", "notification": n})
}

func (h *handlers) notifications(c *gin.Context) {
	list, unread, err := h.store.Notifications(c.Request.Context(), userOf(c).ID, 50)
	respond(c, http.StatusOK, gin.H{"notifications": emptyIfNil(list), "unread": unread}, err)
}

func (h *handlers) readNotifications(c *gin.Context) {
	var req struct {
		IDs []string `json:"ids"`
	}
	if !bind(c, &req) {
		return
	}
	for _, id := range req.IDs {
		if !validOptionalID(c, &id) {
			return
		}
	}
	deleted(c, h.store.ReadNotifications(c.Request.Context(), userOf(c).ID, emptyIfNil(req.IDs)))
}
