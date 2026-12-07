package server

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/Thrashy190/ink/internal/files"
	"github.com/Thrashy190/ink/internal/store"
)

// Attachments: images and PDFs, uploaded into a folder of the vault (the web app works out which, from the vault's
// settings), kept on disk by internal/files and served only to whoever may read that folder.

// attachmentFor reads an attachment the request may see, or write when write is true; for a guest, its folder must
// be shared with them.
func (h *handlers) attachmentFor(c *gin.Context, id string, write bool) (store.Attachment, bool) {
	a, err := h.store.Attachment(c.Request.Context(), scopeOf(c), id)
	if err != nil {
		fail(c, err)
		return a, false
	}
	if g := guestAccess(c); g != nil {
		switch role := g.FolderRole(a.FolderID); {
		case role == "":
			fail(c, &store.Error{Kind: store.ErrNotFound, Msg: "attachment not found"})
			return a, false
		case write && role != store.RoleEditor:
			c.JSON(http.StatusForbidden, gin.H{"error": "this was shared with you to read, not to change"})
			return a, false
		}
	}
	return a, true
}

// uploadAttachment takes a file (multipart field "file") into a folder (field "folderId", empty for the root).
func (h *handlers) uploadAttachment(c *gin.Context) {
	sc := scopeOf(c)
	var folder *string
	if f := c.PostForm("folderId"); f != "" {
		folder = &f
	}
	if !validOptionalID(c, folder) || !folderFor(c, folder) {
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": fmt.Sprintf("files can be up to %d MB here", h.uploadMax>>20)})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": "send the file in the field \"file\""})
		return
	}
	defer file.Close()

	id := uuid.NewString()
	size, mime, err := h.files.Save(sc.VaultID, id, file, h.uploadMax)
	switch {
	case errors.Is(err, files.ErrType):
		c.JSON(http.StatusUnsupportedMediaType, gin.H{"error": err.Error()})
		return
	case errors.Is(err, files.ErrTooLarge):
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": fmt.Sprintf("files can be up to %d MB here", h.uploadMax>>20)})
		return
	case err != nil:
		fail(c, err)
		return
	}
	a, err := h.store.CreateAttachment(c.Request.Context(), sc, store.NewAttachment{
		ID: id, FolderID: folder, Name: store.CleanFileName(header.Filename, files.Allowed[mime]), Mime: mime, Size: size, CreatedBy: sc.UserID,
	})
	if err != nil {
		_ = h.files.Remove(sc.VaultID, id)
		fail(c, err)
		return
	}
	h.toVault(c, map[string]any{"t": "attachment", "attachment": a})
	h.record(c, store.NewActivity{Action: "attachment.add", FolderID: a.FolderID, Title: a.Name})
	c.JSON(http.StatusCreated, a)
}

// attachmentFile serves an attachment's file. Its id never names another file, so it can be cached as it is; the
// type is the one found when it was uploaded, never guessed again.
func (h *handlers) attachmentFile(c *gin.Context) {
	a, ok := h.attachmentFor(c, c.Param("id"), false)
	if !ok {
		return
	}
	f, err := h.files.File(scopeOf(c).VaultID, a.ID)
	if err != nil {
		slog.Error("opening an attachment", "id", a.ID, "err", err)
		c.JSON(http.StatusNotFound, gin.H{"error": "the file is missing"})
		return
	}
	defer f.Close()
	w := c.Writer.Header()
	w.Set("Content-Type", a.Mime)
	w.Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Set("Content-Disposition", "inline; filename*=UTF-8''"+url.PathEscape(a.Name))
	// An image opened on its own is only an image. (A PDF keeps Ink's policy: browsers do not show one in a sandbox. It
	// was checked to be a PDF, and nosniff keeps any browser from reading it as a page.)
	if a.Mime != "application/pdf" {
		w.Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
	}
	http.ServeContent(c.Writer, c.Request, "", a.CreatedAt, f)
}

type updateAttachmentRequest struct {
	Name     *string           `json:"name"`
	FolderID optional[*string] `json:"folderId"`
}

func (h *handlers) updateAttachment(c *gin.Context) {
	var req updateAttachmentRequest
	if !bind(c, &req) || !validOptionalID(c, req.FolderID.Value) {
		return
	}
	old, ok := h.attachmentFor(c, c.Param("id"), true)
	if !ok || (req.FolderID.Set && !folderFor(c, req.FolderID.Value)) {
		return
	}
	ctx, sc := c.Request.Context(), scopeOf(c)
	var a store.Attachment
	var changed []store.Note
	err := h.hub.Rename(ctx, sc.VaultID, func() ([]store.Note, error) {
		var err error
		a, changed, err = h.store.UpdateAttachment(ctx, sc, old.ID, store.AttachmentPatch{Name: req.Name, Move: req.FolderID.Set, FolderID: req.FolderID.Value})
		return changed, err
	})
	if err != nil {
		fail(c, err)
		return
	}
	h.toVault(c, map[string]any{"t": "attachment", "attachment": a})
	for _, n := range changed {
		h.toVault(c, map[string]any{"t": "note", "note": n})
	}
	if a.Name != old.Name {
		h.record(c, store.NewActivity{Action: "attachment.rename", FolderID: a.FolderID, Title: a.Name, Detail: old.Name})
	}
	c.JSON(http.StatusOK, gin.H{"attachment": a, "updated": visible(c, emptyIfNil(changed))})
}

func (h *handlers) deleteAttachment(c *gin.Context) {
	a, ok := h.attachmentFor(c, c.Param("id"), true)
	if !ok {
		return
	}
	sc := scopeOf(c)
	if err := h.store.DeleteAttachment(c.Request.Context(), sc, a.ID); err != nil {
		fail(c, err)
		return
	}
	if err := h.files.Remove(sc.VaultID, a.ID); err != nil {
		slog.Error("removing an attachment's file", "id", a.ID, "err", err) // the sweeper tries again
	}
	h.toVault(c, map[string]any{"t": "attachment-deleted", "id": a.ID})
	h.record(c, store.NewActivity{Action: "attachment.delete", FolderID: a.FolderID, Title: a.Name})
	c.Status(http.StatusNoContent)
}

// vaultSettings answers with the vault's settings, and the largest attachment this Ink accepts.
func (h *handlers) vaultSettings(c *gin.Context) {
	s, err := h.store.VaultSettings(c.Request.Context(), scopeOf(c))
	// All of them, and the largest attachment the server takes
	respond(c, http.StatusOK, struct {
		store.VaultSettings
		UploadMaxMB int64 `json:"uploadMaxMB"`
	}{s, h.uploadMax >> 20}, err)
}

func (h *handlers) setVaultSettings(c *gin.Context) {
	var req store.VaultSettings
	if !bind(c, &req) {
		return
	}
	for _, r := range req.Attachments.Rules {
		if !validOptionalID(c, &r.FolderID) {
			return
		}
	}
	s, err := h.store.SetVaultSettings(c.Request.Context(), scopeOf(c), req)
	if err == nil {
		h.hub.ToVault(scopeOf(c).VaultID, connOf(c), map[string]any{"t": "settings", "settings": s})
	}
	respond(c, http.StatusOK, s, err)
}
