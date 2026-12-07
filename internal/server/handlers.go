package server

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/Thrashy190/ink/internal/files"
	"github.com/Thrashy190/ink/internal/live"
	"github.com/Thrashy190/ink/internal/markdown"
	"github.com/Thrashy190/ink/internal/store"
)

type handlers struct {
	store     Store
	hub       *live.Hub
	files     *files.Store
	uploadMax int64
	publicURL string
	mentions  *mentions
}

// optional tells a field that was left out of the JSON apart from one sent as null.
// {"folderId": null} moves a note to the root; leaving folderId out doesn't move it.
type optional[T any] struct {
	Set   bool
	Value T
}

func (o *optional[T]) UnmarshalJSON(b []byte) error {
	o.Set = true
	return json.Unmarshal(b, &o.Value)
}

type createNoteRequest struct {
	ID       string  `json:"id"`
	Title    string  `json:"title"`
	FolderID *string `json:"folderId"`
	Content  string  `json:"content"`
	// Tie makes it the notes of a story, an epic or an event's day
	Tie *store.NoteTie `json:"tie"`
}

type updateNoteRequest struct {
	Title    *string           `json:"title"`
	Content  *string           `json:"content"`
	FolderID optional[*string] `json:"folderId"`
}

type updateNoteResponse struct {
	Note store.Note `json:"note"`
	// Updated lists other notes whose links changed because this one was renamed.
	Updated []store.Note `json:"updated"`
}

type createFolderRequest struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	ParentID *string `json:"parentId"`
}

type updateFolderRequest struct {
	Name     *string           `json:"name"`
	ParentID optional[*string] `json:"parentId"`
}

func (h *handlers) health(c *gin.Context) {
	if err := h.store.Ping(c.Request.Context()); err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"status": "database unreachable"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

// treeResponse is a vault's tree, and which of its folders and notes are shared with guests (for members only). For a
// guest, it says what they may do with each part shared with them.
type treeResponse struct {
	store.Tree
	Shared []string         `json:"shared"`
	Access *guestAccessJSON `json:"access,omitempty"`
}

type guestAccessJSON struct {
	Folders map[string]store.Role `json:"folders"`
	Notes   map[string]store.Role `json:"notes"`
	Roots   []string              `json:"roots"`
}

func (h *handlers) tree(c *gin.Context) {
	ctx := c.Request.Context()
	t, err := h.store.Tree(ctx, scopeOf(c))
	if err != nil {
		fail(c, err)
		return
	}
	if a := guestAccess(c); a != nil {
		roots := []string{}
		for id := range a.Roots {
			roots = append(roots, id)
		}
		c.JSON(http.StatusOK, treeResponse{Tree: a.Filter(t), Shared: []string{}, Access: &guestAccessJSON{Folders: a.Folders, Notes: a.Notes, Roots: roots}})
		return
	}
	shared, err := h.store.SharedItems(ctx, scopeOf(c).VaultID)
	respond(c, http.StatusOK, treeResponse{Tree: t, Shared: emptyIfNil(shared)}, err)
}

func (h *handlers) search(c *gin.Context) {
	limit, err := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if err != nil || limit < 1 || limit > 200 {
		limit = 50
	}
	a := guestAccess(c)
	ask := limit
	if a != nil {
		ask = 200 // a guest's hits are a few of the vault's: look further for them
	}
	hits, err := h.store.Search(c.Request.Context(), scopeOf(c), c.Query("q"), ask)
	if err != nil {
		fail(c, err)
		return
	}
	if a != nil {
		mine := []store.SearchHit{}
		for _, hit := range hits {
			if a.NoteRole(store.Note{ID: hit.ID, FolderID: hit.FolderID}) != "" && len(mine) < limit {
				mine = append(mine, hit)
			}
		}
		hits = mine
	}
	c.JSON(http.StatusOK, hits)
}

// bind decodes the JSON body into req, answering 400 when it can't.
func bind(c *gin.Context, req any) bool {
	if err := c.ShouldBindJSON(req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON body"})
		return false
	}
	return true
}

func validOptionalID(c *gin.Context, ids ...*string) bool {
	for _, id := range ids {
		if id != nil && uuid.Validate(*id) != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
			return false
		}
	}
	return true
}

func (h *handlers) createNote(c *gin.Context) {
	var req createNoteRequest
	if !bind(c, &req) {
		return
	}
	var id *string
	if req.ID != "" {
		id = &req.ID
	}
	if !validOptionalID(c, id, req.FolderID) || !folderFor(c, req.FolderID) || (req.Tie != nil && !h.mayTie(c, req.Tie)) {
		return
	}
	note, err := h.store.CreateNote(c.Request.Context(), scopeOf(c), store.NewNote{
		ID: req.ID, Title: req.Title, FolderID: req.FolderID, Content: req.Content, Tie: req.Tie,
	})
	if err != nil {
		fail(c, err)
		return
	}
	h.toVault(c, map[string]any{"t": "note", "note": note})
	h.record(c, store.NewActivity{Action: "note.create", NoteID: &note.ID, Title: note.Title})
	go h.mentions.saved(scopeOf(c).VaultID, note, "", userOf(c).ID)
	c.JSON(http.StatusCreated, note)
}

// mayTie checks that what a new note is to be the notes of is in the vault and reached by the person: a story or an
// epic on a board they see, an event on a calendar they see, or one of their own.
func (h *handlers) mayTie(c *gin.Context, t *store.NoteTie) bool {
	if t.Kind != "story" && t.Kind != "epic" && t.Kind != "event" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "a note is the notes of a story, an epic or an event"})
		return false
	}
	if !validOptionalID(c, &t.ID) {
		return false
	}
	p, err := h.store.PageOf(c.Request.Context(), scopeOf(c).VaultID, t.Kind, t.ID)
	if err != nil {
		fail(c, err)
		return false
	}
	// Someone else's own board or event is not found, as everywhere
	if !p.Tree && (p.OwnerID == nil || *p.OwnerID != userOf(c).ID) {
		c.JSON(http.StatusNotFound, gin.H{"error": t.Kind + " not found"})
		return false
	}
	return h.mayPage(c, p, false)
}

// updateNote renames, moves or rewrites a note. A rename rewrites the links to it in other notes, while every note
// open for editing is held still (live.Hub.Rename). Text sent here goes through the hub when the note is open, so
// whoever is editing it sees the change.
func (h *handlers) updateNote(c *gin.Context) {
	var req updateNoteRequest
	if !bind(c, &req) || !validOptionalID(c, req.FolderID.Value) {
		return
	}
	ctx, sc, id := c.Request.Context(), scopeOf(c), c.Param("id")
	if _, ok := h.noteFor(c, id, true); !ok {
		return
	}
	if req.FolderID.Set && (!notRoot(c, id) || !folderFor(c, req.FolderID.Value)) {
		return
	}
	old, err := h.store.Note(ctx, sc, id)
	if err != nil {
		fail(c, err)
		return
	}
	patch := store.NotePatch{Title: req.Title, Content: req.Content, Move: req.FolderID.Set, FolderID: req.FolderID.Value}
	savesText := false // the text is saved here, not by the hub
	if patch.Content != nil {
		if h.hub.Replace(sc.VaultID, id, *patch.Content, userOf(c).ID) {
			patch.Content = nil // the hub saves it
		} else {
			savesText = true
		}
	}
	var note store.Note
	var updated []store.Note
	switch {
	case patch.Title != nil:
		err = h.hub.Rename(ctx, sc.VaultID, func() ([]store.Note, error) {
			note, updated, err = h.store.UpdateNote(ctx, sc, id, patch)
			return append(append([]store.Note{}, updated...), note), err
		})
	case patch.Content == nil && !patch.Move:
		note, err = h.store.Note(ctx, sc, id)
		if req.Content != nil {
			note.Content = *req.Content
		}
	default:
		note, updated, err = h.store.UpdateNote(ctx, sc, id, patch)
	}
	if err != nil {
		fail(c, err)
		return
	}
	for _, n := range append([]store.Note{note}, updated...) {
		h.toVault(c, map[string]any{"t": "note", "note": n})
	}
	if savesText {
		go h.noteSaved(sc.VaultID, note, old.Content, userOf(c).ID)
	}
	if note.Title != old.Title {
		h.record(c, store.NewActivity{Action: "note.rename", NoteID: &note.ID, Title: note.Title, Detail: old.Title})
	}
	if req.FolderID.Set && !samePlace(note.FolderID, old.FolderID) {
		h.record(c, store.NewActivity{Action: "note.move", NoteID: &note.ID, Title: note.Title, Detail: h.folderName(c, note.FolderID)})
	}
	// A guest's rename rewrites links in notes they cannot see: they hear only of their own
	c.JSON(http.StatusOK, updateNoteResponse{Note: note, Updated: visible(c, emptyIfNil(updated))})
}

type checkRequest struct {
	// Text and Due name the checkbox: its text (without its dates) and the day it is due
	Text string `json:"text"`
	Due  string `json:"due"`
	Done bool   `json:"done"`
	// Today is the person's own day: the day it was done
	Today string `json:"today"`
}

// checkNote checks or unchecks a dated checkbox of a note ("- [ ] Send the report 📅 2026-12-08"), as Today and the
// calendar show it: through the hub when the note is open, so whoever is editing it sees the box change.
func (h *handlers) checkNote(c *gin.Context) {
	var req checkRequest
	if !bind(c, &req) {
		return
	}
	if _, err := time.Parse(time.DateOnly, req.Today); err != nil || strings.TrimSpace(req.Text) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "send the checkbox's text, the day it is due and today"})
		return
	}
	ctx, sc, id := c.Request.Context(), scopeOf(c), c.Param("id")
	if _, ok := h.noteFor(c, id, true); !ok {
		return
	}
	change := func(text string) (string, bool) {
		return markdown.SetDatedCheck(text, req.Text, req.Due, req.Done, req.Today)
	}
	open, changed := h.hub.Edit(sc.VaultID, id, userOf(c).ID, change)
	gone := gin.H{"error": "that checkbox is no longer in the note, or is already so"}
	if open {
		if !changed {
			c.JSON(http.StatusConflict, gone)
			return
		}
		c.Status(http.StatusNoContent)
		return
	}
	old, err := h.store.Note(ctx, sc, id)
	if err != nil {
		fail(c, err)
		return
	}
	next, ok := change(old.Content)
	if !ok {
		c.JSON(http.StatusConflict, gone)
		return
	}
	note, _, err := h.store.UpdateNote(ctx, sc, id, store.NotePatch{Content: &next})
	if err != nil {
		fail(c, err)
		return
	}
	h.toVault(c, map[string]any{"t": "note", "note": note})
	go h.noteSaved(sc.VaultID, note, old.Content, userOf(c).ID)
	c.Status(http.StatusNoContent)
}

func (h *handlers) deleteNote(c *gin.Context) {
	id := c.Param("id")
	if _, ok := h.noteFor(c, id, true); !ok || !notRoot(c, id) {
		return
	}
	note, err := h.store.Note(c.Request.Context(), scopeOf(c), id)
	if err != nil {
		fail(c, err)
		return
	}
	h.keepBeforeDelete(c, note)
	if err := h.store.DeleteNote(c.Request.Context(), scopeOf(c), id); err != nil {
		fail(c, err)
		return
	}
	h.record(c, store.NewActivity{Action: "note.delete", NoteID: &note.ID, Title: note.Title})
	h.hub.Forget(id)
	h.toVault(c, map[string]any{"t": "note-deleted", "id": id})
	c.Status(http.StatusNoContent)
}

func (h *handlers) createFolder(c *gin.Context) {
	var req createFolderRequest
	if !bind(c, &req) {
		return
	}
	var id *string
	if req.ID != "" {
		id = &req.ID
	}
	if !validOptionalID(c, id, req.ParentID) || !folderFor(c, req.ParentID) {
		return
	}
	folder, err := h.store.CreateFolder(c.Request.Context(), scopeOf(c), store.NewFolder{ID: req.ID, Name: req.Name, ParentID: req.ParentID})
	if err != nil {
		fail(c, err)
		return
	}
	h.toVault(c, map[string]any{"t": "folder", "folder": folder})
	h.record(c, store.NewActivity{Action: "folder.create", FolderID: &folder.ID, Title: folder.Name})
	c.JSON(http.StatusCreated, folder)
}

func (h *handlers) updateFolder(c *gin.Context) {
	var req updateFolderRequest
	id := c.Param("id")
	if !bind(c, &req) || !validOptionalID(c, req.ParentID.Value) || !folderFor(c, &id) || !notRoot(c, id) {
		return
	}
	if req.ParentID.Set && !folderFor(c, req.ParentID.Value) {
		return
	}
	old, err := h.store.Folder(c.Request.Context(), scopeOf(c), id)
	if err != nil {
		fail(c, err)
		return
	}
	folder, err := h.store.UpdateFolder(c.Request.Context(), scopeOf(c), c.Param("id"), store.FolderPatch{
		Name: req.Name, Move: req.ParentID.Set, ParentID: req.ParentID.Value,
	})
	if err != nil {
		fail(c, err)
		return
	}
	h.toVault(c, map[string]any{"t": "folder", "folder": folder})
	if folder.Name != old.Name {
		h.record(c, store.NewActivity{Action: "folder.rename", FolderID: &folder.ID, Title: folder.Name, Detail: old.Name})
	}
	if req.ParentID.Set && !samePlace(folder.ParentID, old.ParentID) {
		h.record(c, store.NewActivity{Action: "folder.move", FolderID: &folder.ID, Title: folder.Name, Detail: h.folderName(c, folder.ParentID)})
	}
	c.JSON(http.StatusOK, folder)
}

// deleteFolder removes a folder and everything in it. The others remove the same from their copy of the tree; the
// notes in it that the hub holds are let go when it next tries to save them.
func (h *handlers) deleteFolder(c *gin.Context) {
	id := c.Param("id")
	if !folderFor(c, &id) || !notRoot(c, id) {
		return
	}
	folder, err := h.store.Folder(c.Request.Context(), scopeOf(c), id)
	if err != nil {
		fail(c, err)
		return
	}
	inside := h.notesUnder(c, id)
	h.keepBeforeDelete(c, inside...)
	if err := h.store.DeleteFolder(c.Request.Context(), scopeOf(c), id); err != nil {
		fail(c, err)
		return
	}
	h.record(c, store.NewActivity{Action: "folder.delete", FolderID: &folder.ID, Title: folder.Name, Detail: strconv.Itoa(len(inside))})
	for _, n := range inside {
		h.hub.Forget(n.ID)
	}
	h.toVault(c, map[string]any{"t": "folder-deleted", "id": id})
	c.Status(http.StatusNoContent)
}

func samePlace(a, b *string) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}

// folderName is a folder's name for the activity, or "" for the root.
func (h *handlers) folderName(c *gin.Context, id *string) string {
	if id == nil {
		return ""
	}
	if f, err := h.store.Folder(c.Request.Context(), scopeOf(c), *id); err == nil {
		return f.Name
	}
	return ""
}

func (h *handlers) pins(c *gin.Context) {
	pins, err := h.store.Pins(c.Request.Context(), scopeOf(c))
	respond(c, http.StatusOK, emptyIfNil(pins), err)
}

// setPins replaces what the person pinned in the vault; their other tabs hear of it.
func (h *handlers) setPins(c *gin.Context) {
	var pins []store.Pin
	if !bind(c, &pins) {
		return
	}
	got, err := h.store.SetPins(c.Request.Context(), scopeOf(c), pins)
	if err == nil {
		h.plannerChanged(c, []string{"pins"})
	}
	respond(c, http.StatusOK, emptyIfNil(got), err)
}
