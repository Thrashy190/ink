package server

import (
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/Thrashy190/ink/internal/files"
	"github.com/Thrashy190/ink/internal/store"
)

// Icons for diagrams: images people upload (a cloud provider's set they downloaded, a product's logo) and draw with
// in the vault's diagrams, next to Ink's own. Members list them and add their own; a diagram shared with a guest
// shows them too, so their files are served to anyone with the vault open, by id.

// iconMax is the largest icon accepted: icons are small, whatever attachments may be.
const iconMax = 1 << 20

func (h *handlers) diagramIcons(c *gin.Context) {
	if guestAccess(c) != nil {
		c.JSON(http.StatusForbidden, gin.H{"error": "only the vault's members can see its icons"})
		return
	}
	icons, err := h.store.DiagramIcons(c.Request.Context(), scopeOf(c))
	respond(c, http.StatusOK, emptyIfNil(icons), err)
}

// diagramIconFile serves an icon's file. Browsers keep it but ask each time whether it is still there (a 304 when it
// is), so an icon deleted shows as gone in every diagram.
func (h *handlers) diagramIconFile(c *gin.Context) {
	sc := scopeOf(c)
	icon, err := h.store.DiagramIcon(c.Request.Context(), sc, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	f, err := h.files.File(sc.VaultID, icon.ID)
	if err != nil {
		slog.Error("opening an icon", "id", icon.ID, "err", err)
		c.JSON(http.StatusNotFound, gin.H{"error": "the file is missing"})
		return
	}
	defer f.Close()
	w := c.Writer.Header()
	w.Set("Content-Type", icon.Mime)
	w.Set("Cache-Control", "private, no-cache")
	w.Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
	http.ServeContent(c.Writer, c.Request, "", icon.CreatedAt, f)
}

// uploadDiagramIcon takes an image (multipart field "file"): PNG, JPEG, GIF or WebP, found from its bytes. The web app
// turns an SVG into a PNG first: an SVG can carry scripts.
func (h *handlers) uploadDiagramIcon(c *gin.Context) {
	if guestAccess(c) != nil {
		c.JSON(http.StatusForbidden, gin.H{"error": "only the vault's members can add icons"})
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "icons can be up to 1 MB"})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": "send the image in the field \"file\""})
		return
	}
	defer file.Close()

	sc := scopeOf(c)
	id := uuid.NewString()
	size, mime, err := h.files.Save(sc.VaultID, id, file, iconMax)
	if err == nil && !strings.HasPrefix(mime, "image/") {
		_ = h.files.Remove(sc.VaultID, id)
		err = files.ErrType
	}
	switch {
	case errors.Is(err, files.ErrType):
		c.JSON(http.StatusUnsupportedMediaType, gin.H{"error": "icons can be PNG, JPEG, GIF or WebP images, or SVG through the app"})
		return
	case errors.Is(err, files.ErrTooLarge):
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "icons can be up to 1 MB"})
		return
	case err != nil:
		fail(c, err)
		return
	}
	icon, err := h.store.CreateDiagramIcon(c.Request.Context(), sc, id, header.Filename, mime, size)
	if err != nil {
		_ = h.files.Remove(sc.VaultID, id)
		fail(c, err)
		return
	}
	h.toVault(c, map[string]any{"t": "icons"})
	h.record(c, store.NewActivity{Action: "icon.add", Title: icon.Name})
	c.JSON(http.StatusCreated, icon)
}

// deleteDiagramIcon deletes an icon: whoever uploaded it may, and the vault's owners.
func (h *handlers) deleteDiagramIcon(c *gin.Context) {
	if guestAccess(c) != nil {
		c.JSON(http.StatusForbidden, gin.H{"error": "only the vault's members can delete icons"})
		return
	}
	sc := scopeOf(c)
	icon, err := h.store.DiagramIcon(c.Request.Context(), sc, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	if vaultOf(c).Role != store.RoleOwner && (icon.CreatedBy == nil || *icon.CreatedBy != sc.UserID) {
		c.JSON(http.StatusForbidden, gin.H{"error": "only whoever added an icon, or the vault's owners, can delete it"})
		return
	}
	if err := h.store.DeleteDiagramIcon(c.Request.Context(), sc, icon.ID); err != nil {
		fail(c, err)
		return
	}
	if err := h.files.Remove(sc.VaultID, icon.ID); err != nil {
		slog.Error("removing an icon's file", "id", icon.ID, "err", err) // the sweeper tries again
	}
	h.toVault(c, map[string]any{"t": "icons"})
	h.record(c, store.NewActivity{Action: "icon.delete", Title: icon.Name})
	c.Status(http.StatusNoContent)
}
