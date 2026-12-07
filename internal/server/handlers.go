package server

import (
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/Thrashy190/ink/internal/store"
)

type handlers struct {
	store Store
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

func (h *handlers) tree(c *gin.Context) {
	t, err := h.store.Tree(c.Request.Context(), scopeOf(c))
	respond(c, http.StatusOK, t, err)
}

func (h *handlers) search(c *gin.Context) {
	limit, err := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if err != nil || limit < 1 || limit > 200 {
		limit = 50
	}
	hits, err := h.store.Search(c.Request.Context(), scopeOf(c), c.Query("q"), limit)
	if err != nil {
		fail(c, err)
		return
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
	if !validOptionalID(c, id, req.FolderID) {
		return
	}
	note, err := h.store.CreateNote(c.Request.Context(), scopeOf(c), store.NewNote{
		ID: req.ID, Title: req.Title, FolderID: req.FolderID, Content: req.Content,
	})
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, note)
}

func (h *handlers) updateNote(c *gin.Context) {
	var req updateNoteRequest
	if !bind(c, &req) || !validOptionalID(c, req.FolderID.Value) {
		return
	}
	note, updated, err := h.store.UpdateNote(c.Request.Context(), scopeOf(c), c.Param("id"), store.NotePatch{
		Title: req.Title, Content: req.Content, Move: req.FolderID.Set, FolderID: req.FolderID.Value,
	})
	if err != nil {
		fail(c, err)
		return
	}
	if updated == nil {
		updated = []store.Note{}
	}
	c.JSON(http.StatusOK, updateNoteResponse{Note: note, Updated: updated})
}

func (h *handlers) deleteNote(c *gin.Context) {
	if err := h.store.DeleteNote(c.Request.Context(), scopeOf(c), c.Param("id")); err != nil {
		fail(c, err)
		return
	}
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
	if !validOptionalID(c, id, req.ParentID) {
		return
	}
	folder, err := h.store.CreateFolder(c.Request.Context(), scopeOf(c), store.NewFolder{ID: req.ID, Name: req.Name, ParentID: req.ParentID})
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, folder)
}

func (h *handlers) updateFolder(c *gin.Context) {
	var req updateFolderRequest
	if !bind(c, &req) || !validOptionalID(c, req.ParentID.Value) {
		return
	}
	folder, err := h.store.UpdateFolder(c.Request.Context(), scopeOf(c), c.Param("id"), store.FolderPatch{
		Name: req.Name, Move: req.ParentID.Set, ParentID: req.ParentID.Value,
	})
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, folder)
}

func (h *handlers) deleteFolder(c *gin.Context) {
	if err := h.store.DeleteFolder(c.Request.Context(), scopeOf(c), c.Param("id")); err != nil {
		fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}
