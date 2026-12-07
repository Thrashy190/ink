package server

import (
	"log/slog"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/Thrashy190/ink/internal/store"
)

// Guests see and change only what is shared with them (store.Access). Every handler for notes and folders asks these
// before doing anything for a guest; for members they always say yes, as far as the route's role allows.

var errNotShared = &store.Error{Kind: store.ErrNotFound, Msg: "note not found"}

// noteFor reads a note the request may see, or write when write is true. A guest gets a 404 for a note not shared
// with them (as if it did not exist) and a 403 for one they may only read.
func (h *handlers) noteFor(c *gin.Context, id string, write bool) (store.Note, bool) {
	a := guestAccess(c)
	if a == nil {
		return store.Note{}, true
	}
	n, err := h.store.Note(c.Request.Context(), scopeOf(c), id)
	if err != nil {
		fail(c, err)
		return n, false
	}
	switch role := a.NoteRole(n); {
	case role == "":
		fail(c, errNotShared)
		return n, false
	case write && role != store.RoleEditor:
		c.JSON(http.StatusForbidden, gin.H{"error": "this was shared with you to read, not to change"})
		return n, false
	}
	return n, true
}

// folderFor says whether a guest may write in a folder: create, rename or move things in it. A guest has no root of
// their own, so nil (the root) is never theirs.
func folderFor(c *gin.Context, id *string) bool {
	a := guestAccess(c)
	if a == nil {
		return true
	}
	switch a.FolderRole(id) {
	case store.RoleEditor:
		return true
	case store.RoleReader:
		c.JSON(http.StatusForbidden, gin.H{"error": "this folder was shared with you to read, not to change"})
	default:
		c.JSON(http.StatusForbidden, gin.H{"error": "choose a folder shared with you to edit"})
	}
	return false
}

// notRoot keeps a guest from moving, renaming or deleting what was shared itself: that is its owners' to do.
func notRoot(c *gin.Context, id string) bool {
	if a := guestAccess(c); a != nil && a.Roots[id] {
		c.JSON(http.StatusForbidden, gin.H{"error": "only the vault's owners can move, rename or delete what they shared"})
		return false
	}
	return true
}

// visible keeps the notes a guest may see.
func visible(c *gin.Context, notes []store.Note) []store.Note {
	a := guestAccess(c)
	if a == nil {
		return notes
	}
	out := []store.Note{}
	for _, n := range notes {
		if a.NoteRole(n) != "" {
			out = append(out, n)
		}
	}
	return out
}

// ---- Sharing, for the vault's owners ----

type shareRequest struct {
	FolderID *string    `json:"folderId"`
	NoteID   *string    `json:"noteId"`
	UserID   string     `json:"userId"`
	Role     store.Role `json:"role"`
}

func (h *handlers) shares(c *gin.Context) {
	folder, note := nonEmpty(c.Query("folder")), nonEmpty(c.Query("note"))
	if !validOptionalID(c, folder, note) {
		return
	}
	shares, err := h.store.Shares(c.Request.Context(), scopeOf(c).VaultID, folder, note)
	respond(c, http.StatusOK, emptyIfNil(shares), err)
}

func (h *handlers) setShare(c *gin.Context) {
	var req shareRequest
	if !bind(c, &req) || !validOptionalID(c, req.FolderID, req.NoteID, &req.UserID) {
		return
	}
	sc := scopeOf(c)
	sh, err := h.store.SetShare(c.Request.Context(), sc, store.NewShare{FolderID: req.FolderID, NoteID: req.NoteID, UserID: req.UserID, Role: req.Role})
	if err != nil {
		fail(c, err)
		return
	}
	slog.Info("shared", "vault", sc.VaultID, "with", sh.Username, "role", sh.Role, "by", userOf(c).Username)
	title := h.itemTitle(c, sh)
	h.notify(c.Request.Context(), store.NewNotification{UserID: sh.UserID, Kind: "share", VaultID: sc.VaultID, NoteID: sh.NoteID, ActorID: sc.UserID, Title: title, Detail: string(sh.Role)})
	h.record(c, store.NewActivity{Action: "share.add", NoteID: sh.NoteID, FolderID: sh.FolderID, Title: title, Detail: personName(sh.Username, sh.DisplayName) + ":" + string(sh.Role)})
	// Their list of vaults shows this one; if they have it open, what they reach changed
	h.hub.ToUser("", sh.UserID, "", map[string]any{"t": "vaults"})
	h.hub.Kick(sc.VaultID, sh.UserID)
	c.JSON(http.StatusOK, sh)
}

func (h *handlers) deleteShare(c *gin.Context) {
	sc := scopeOf(c)
	sh, err := h.store.DeleteShare(c.Request.Context(), sc.VaultID, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	slog.Info("unshared", "vault", sc.VaultID, "with", sh.Username, "by", userOf(c).Username)
	h.record(c, store.NewActivity{Action: "share.remove", NoteID: sh.NoteID, FolderID: sh.FolderID, Title: h.itemTitle(c, sh), Detail: personName(sh.Username, sh.DisplayName)})
	// Their open tabs connect again, with what they still reach
	h.hub.Kick(sc.VaultID, sh.UserID)
	c.Status(http.StatusNoContent)
}

// itemTitle is what a share's notification calls what was shared: the note's title, or the folder's name.
func (h *handlers) itemTitle(c *gin.Context, sh store.Share) string {
	if sh.NoteID != nil {
		if n, err := h.store.Note(c.Request.Context(), scopeOf(c), *sh.NoteID); err == nil {
			return n.Title
		}
		return ""
	}
	if f, err := h.store.Folder(c.Request.Context(), scopeOf(c), *sh.FolderID); err == nil {
		return f.Name
	}
	return ""
}
