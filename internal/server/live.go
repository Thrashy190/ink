package server

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/url"
	"time"

	"github.com/coder/websocket"
	"github.com/gin-gonic/gin"

	"github.com/Thrashy190/ink/internal/live"
	"github.com/Thrashy190/ink/internal/store"
)

const (
	// liveCheck is how often an open connection checks that its session still holds.
	liveCheck = time.Minute
	// livePing keeps proxies from closing a connection that is quiet.
	livePing = 30 * time.Second
	// Close codes the web app understands: signed out, and no longer in the vault.
	closeSignedOut = websocket.StatusCode(4401)
	closeNoVault   = websocket.StatusCode(4404)
)

// live is the connection a browser keeps open to a vault: the notes edited together, who is where, and what changes
// in the vault meanwhile (internal/live). It is a GET, so the cross-site protection around the router does not see
// it: websocket.Accept refuses a browser whose Origin is another site's.
func (h *handlers) live(c *gin.Context) {
	opts := &websocket.AcceptOptions{}
	if h.publicURL != "" {
		if u, err := url.Parse(h.publicURL); err == nil {
			opts.OriginPatterns = []string{u.Host}
		}
	}
	ws, err := websocket.Accept(c.Writer, c.Request, opts)
	if err != nil {
		return // Accept answered already
	}
	ws.SetReadLimit(maxBodyBytes)

	user, vault, session := userOf(c), vaultOf(c), sessionOf(c)
	conn := h.hub.Join(vault.ID, live.Person{ID: user.ID, Username: user.Username, DisplayName: user.DisplayName}, vault.Role)
	defer h.hub.Leave(conn)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	// Writes what the hub sends, pings, and ends the connection when the session or the membership ends
	go func() {
		defer cancel()
		ping := time.NewTicker(livePing)
		check := time.NewTicker(liveCheck)
		defer ping.Stop()
		defer check.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-conn.Done():
				_ = ws.Close(closeNoVault, "no longer in this vault")
				return
			case msg := <-conn.Out():
				wctx, done := context.WithTimeout(ctx, 10*time.Second)
				err := ws.Write(wctx, websocket.MessageText, msg)
				done()
				if err != nil {
					return
				}
			case <-ping.C:
				pctx, done := context.WithTimeout(ctx, 10*time.Second)
				err := ws.Ping(pctx)
				done()
				if err != nil {
					return
				}
			case <-check.C:
				if !h.stillIn(ctx, session, vault.ID) {
					_ = ws.Close(closeSignedOut, "signed out")
					return
				}
			}
		}
	}()

	for {
		_, data, err := ws.Read(ctx)
		if err != nil {
			return
		}
		var in live.In
		if err := json.Unmarshal(data, &in); err != nil {
			_ = ws.Close(websocket.StatusUnsupportedData, "not a message Ink knows")
			return
		}
		if in.T == "open" {
			read, write := h.mayOpen(ctx, store.Scope{VaultID: vault.ID, UserID: user.ID}, vault.Role, in.Note)
			in.Deny, in.Write = !read, write
		}
		if err := h.hub.Handle(ctx, conn, in); err != nil && !errors.Is(err, live.ErrForbidden) {
			slog.Info("live message refused", "vault", vault.ID, "user", user.Username, "type", in.T, "err", err)
		}
	}
}

// mayOpen says whether someone may read a note through the live connection, and change it. A member's role decides;
// a guest's is looked up now, as shares change while the connection is open (and closing it when one is taken back).
func (h *handlers) mayOpen(ctx context.Context, sc store.Scope, role store.Role, noteID string) (read, write bool) {
	if role != store.RoleGuest {
		return true, role.CanWrite()
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	n, err := h.store.Note(ctx, sc, noteID)
	if err != nil {
		return false, false
	}
	a, err := h.store.GuestAccess(ctx, sc)
	if err != nil {
		return false, false
	}
	r := a.NoteRole(n)
	return r != "", r == store.RoleEditor
}

// stillIn says whether the session still signs its user in, and they are still in the vault.
func (h *handlers) stillIn(ctx context.Context, session []byte, vaultID string) bool {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	user, _, err := h.store.SessionUser(ctx, session)
	if err != nil || user.Disabled {
		return false
	}
	_, err = h.store.VaultOf(ctx, store.Scope{VaultID: vaultID, UserID: user.ID})
	return err == nil
}

// connOf is the live connection the request comes from, which already knows what it changed: the others are told.
func connOf(c *gin.Context) string { return c.GetHeader("X-Ink-Conn") }

// toVault tells everyone else with the vault open about a change to its notes or folders.
func (h *handlers) toVault(c *gin.Context, msg map[string]any) {
	h.hub.ToVault(scopeOf(c).VaultID, connOf(c), msg)
}

// plannerChanged tells the person's other tabs which of their planner's data to load again.
func (h *handlers) plannerChanged(c *gin.Context, keys ...[]string) {
	sc := scopeOf(c)
	h.hub.ToUser(sc.VaultID, sc.UserID, connOf(c), map[string]any{"t": "planner", "keys": keys})
}
