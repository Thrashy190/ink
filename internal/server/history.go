package server

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/Thrashy190/ink/internal/store"
)

// A vault's history, for its owners: what happened in it (activity), and the earlier text of its notes (versions),
// from which a note can be restored, even after it was deleted.

// record adds to the vault's activity; a failure is logged and the request goes on.
func (h *handlers) record(c *gin.Context, a store.NewActivity) {
	a.UserID = userOf(c).ID
	if err := h.store.Record(c.Request.Context(), scopeOf(c).VaultID, a); err != nil {
		slog.Error("recording activity", "action", a.Action, "err", err)
	}
}

// noteSaved hears of a note's text saved, from the live hub or the API: it keeps the text from before when there is
// reason to (store.KeepVersion), records the edit, and looks for new @mentions.
func (h *handlers) noteSaved(vault string, note store.Note, before, by string) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	old := note
	old.Content = before
	if before != note.Content {
		if err := h.store.KeepVersion(ctx, vault, old, note.Content, by, false); err != nil {
			slog.Error("keeping a version", "note", note.ID, "err", err)
		}
		if err := h.store.Record(ctx, vault, store.NewActivity{Action: "note.edit", UserID: by, NoteID: &note.ID, Title: note.Title}); err != nil {
			slog.Error("recording activity", "action", "note.edit", "err", err)
		}
	}
	h.mentions.saved(vault, note, before, by)
}

// keepBeforeDelete keeps the text of the notes about to be deleted, so they can be brought back.
func (h *handlers) keepBeforeDelete(c *gin.Context, notes ...store.Note) {
	for _, n := range notes {
		if err := h.store.KeepVersion(c.Request.Context(), scopeOf(c).VaultID, n, "", userOf(c).ID, true); err != nil {
			slog.Error("keeping a version", "note", n.ID, "err", err)
		}
	}
}

// notesUnder lists the notes in a folder and in every folder inside it.
func (h *handlers) notesUnder(c *gin.Context, folderID string) []store.Note {
	t, err := h.store.Tree(c.Request.Context(), scopeOf(c))
	if err != nil {
		return nil
	}
	inside := map[string]bool{folderID: true}
	for changed := true; changed; {
		changed = false
		for _, f := range t.Folders {
			if f.ParentID != nil && inside[*f.ParentID] && !inside[f.ID] {
				inside[f.ID], changed = true, true
			}
		}
	}
	var out []store.Note
	for _, n := range t.Notes {
		if n.FolderID != nil && inside[*n.FolderID] {
			out = append(out, n)
		}
	}
	return out
}

func (h *handlers) activity(c *gin.Context) {
	before, _ := strconv.ParseInt(c.Query("before"), 10, 64)
	list, err := h.store.ActivityOf(c.Request.Context(), scopeOf(c).VaultID, before, 100)
	respond(c, http.StatusOK, emptyIfNil(list), err)
}

func (h *handlers) versions(c *gin.Context) {
	list, err := h.store.Versions(c.Request.Context(), scopeOf(c).VaultID, c.Param("id"))
	respond(c, http.StatusOK, emptyIfNil(list), err)
}

func versionID(c *gin.Context) (int64, bool) {
	id, err := strconv.ParseInt(c.Param("version"), 10, 64)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "version not found"})
		return 0, false
	}
	return id, true
}

func (h *handlers) version(c *gin.Context) {
	id, ok := versionID(c)
	if !ok {
		return
	}
	v, err := h.store.Version(c.Request.Context(), scopeOf(c).VaultID, c.Param("id"), id)
	respond(c, http.StatusOK, v, err)
}

// restoreVersion puts a version's text back in its note, keeping the text it replaces as a version first. Whoever has
// the note open sees it change.
func (h *handlers) restoreVersion(c *gin.Context) {
	id, ok := versionID(c)
	if !ok {
		return
	}
	ctx, sc, noteID := c.Request.Context(), scopeOf(c), c.Param("id")
	v, err := h.store.Version(ctx, sc.VaultID, noteID, id)
	if err != nil {
		fail(c, err)
		return
	}
	current, err := h.store.Note(ctx, sc, noteID)
	if err != nil {
		fail(c, err)
		return
	}
	if err := h.store.KeepVersion(ctx, sc.VaultID, current, v.Content, sc.UserID, true); err != nil {
		fail(c, err)
		return
	}
	note := current
	note.Content = v.Content
	if !h.hub.Replace(sc.VaultID, noteID, v.Content, sc.UserID) {
		if note, _, err = h.store.UpdateNote(ctx, sc, noteID, store.NotePatch{Content: &v.Content}); err != nil {
			fail(c, err)
			return
		}
		h.toVault(c, map[string]any{"t": "note", "note": note})
	}
	h.record(c, store.NewActivity{Action: "note.restore", NoteID: &note.ID, Title: note.Title, Detail: v.CreatedAt.UTC().Format(time.RFC3339)})
	c.JSON(http.StatusOK, note)
}

// undelete brings back a deleted note from its last version.
func (h *handlers) undelete(c *gin.Context) {
	note, err := h.store.Undelete(c.Request.Context(), scopeOf(c), c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	h.toVault(c, map[string]any{"t": "note", "note": note})
	h.record(c, store.NewActivity{Action: "note.restore", NoteID: &note.ID, Title: note.Title, Detail: "deleted"})
	c.JSON(http.StatusOK, note)
}
