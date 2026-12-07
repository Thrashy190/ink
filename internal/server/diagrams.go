package server

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/Thrashy190/ink/internal/store"
)

// Diagrams are pages of the tree, like calendars: whoever reaches the folder reads them, whoever may edit it draws.
func (h *handlers) diagramRoutes(api *gin.RouterGroup) {
	// A change to a diagram is on a page of the tree: everyone with the vault open loads it again (guests, as always,
	// hear only that their tree may have changed)
	diagrams := h.notifyPlanner([]string{"diagram"})
	read, write := false, true
	api.GET("/diagrams", h.diagrams)
	api.POST("/diagrams", diagrams, h.createDiagram)
	api.GET("/diagrams/:id", validID, h.page("diagram", read), h.diagram)
	api.PATCH("/diagrams/:id", validID, h.page("diagram", write), diagrams, h.updateDiagram)
	api.PUT("/diagrams/:id/doc", validID, h.page("diagram", write), diagrams, h.saveDiagram)
	api.DELETE("/diagrams/:id", validID, h.page("diagram", write), diagrams, h.deleteDiagram)
	// Earlier drawings, for the vault's owners, as a note's
	owners := requireRole(store.RoleOwner)
	api.GET("/diagrams/:id/versions", owners, validID, h.page("diagram", read), h.diagramVersions)
	api.GET("/diagrams/:id/versions/:version", owners, validID, h.page("diagram", read), h.diagramVersion)
	api.POST("/diagrams/:id/versions/:version/restore", owners, validID, h.page("diagram", write), diagrams, h.restoreDiagramVersion)
}

type diagramRequest struct {
	ID       string            `json:"id"`
	Name     *string           `json:"name"`
	FolderID optional[*string] `json:"folderId"`
	Doc      json.RawMessage   `json:"doc"`
}

func (h *handlers) diagrams(c *gin.Context) {
	list, err := h.store.Diagrams(c.Request.Context(), scopeOf(c), pageFolders(c))
	respond(c, http.StatusOK, emptyIfNil(list), err)
}

func (h *handlers) diagram(c *gin.Context) {
	d, err := h.store.DiagramDoc(c.Request.Context(), scopeOf(c), c.Param("id"))
	respond(c, http.StatusOK, d, err)
}

func (h *handlers) createDiagram(c *gin.Context) {
	var req diagramRequest
	if !bind(c, &req) || !validOptionalID(c, nonEmpty(req.ID), req.FolderID.Value) || !mayEditFolder(c, req.FolderID.Value) {
		return
	}
	d, err := h.store.CreateDiagram(c.Request.Context(), scopeOf(c), store.NewDiagram{ID: req.ID, Name: deref(req.Name), FolderID: req.FolderID.Value, Doc: req.Doc})
	if err == nil {
		h.treeChanged(c)
		h.record(c, store.NewActivity{Action: "diagram.create", FolderID: d.FolderID, Title: d.Name, Detail: h.folderName(c, d.FolderID)})
	}
	respond(c, http.StatusCreated, d, err)
}

func (h *handlers) updateDiagram(c *gin.Context) {
	var req diagramRequest
	if !bind(c, &req) || !validOptionalID(c, req.FolderID.Value) || (req.FolderID.Set && !mayEditFolder(c, req.FolderID.Value)) {
		return
	}
	old := pageOf(c)
	var d store.Diagram
	err := h.renamingPage(c, req.Name != nil, func(ctx context.Context) (changed []store.Note, err error) {
		d, changed, err = h.store.UpdateDiagram(ctx, scopeOf(c), c.Param("id"), store.DiagramPatch{Name: req.Name, Move: req.FolderID.Set, FolderID: req.FolderID.Value})
		return changed, err
	})
	if err == nil {
		h.treeChanged(c)
		if d.Name != old.Name {
			h.record(c, store.NewActivity{Action: "diagram.rename", FolderID: d.FolderID, Title: d.Name, Detail: old.Name})
		}
		if req.FolderID.Set && !samePlace(d.FolderID, old.FolderID) {
			h.record(c, store.NewActivity{Action: "diagram.move", FolderID: d.FolderID, Title: d.Name, Detail: h.folderName(c, d.FolderID)})
		}
	}
	respond(c, http.StatusOK, d, err)
}

type saveDiagramRequest struct {
	// Version is the one the drawing was changed from
	Version int             `json:"version" binding:"required"`
	Doc     json.RawMessage `json:"doc" binding:"required"`
}

// saveDiagram replaces the drawing, unless someone saved it since the version it was changed from: then it answers
// 409, and the web app asks what to do.
func (h *handlers) saveDiagram(c *gin.Context) {
	var req saveDiagramRequest
	if !bind(c, &req) {
		return
	}
	d, err := h.store.SaveDiagram(c.Request.Context(), scopeOf(c), c.Param("id"), req.Version, req.Doc)
	respond(c, http.StatusOK, d, err)
}

func (h *handlers) diagramVersions(c *gin.Context) {
	list, err := h.store.DiagramVersions(c.Request.Context(), scopeOf(c), c.Param("id"))
	respond(c, http.StatusOK, emptyIfNil(list), err)
}

func (h *handlers) diagramVersion(c *gin.Context) {
	id, ok := versionID(c)
	if !ok {
		return
	}
	v, err := h.store.DiagramVersionDoc(c.Request.Context(), scopeOf(c), c.Param("id"), id)
	respond(c, http.StatusOK, v, err)
}

// restoreDiagramVersion puts an earlier drawing back, keeping the one it replaces as a version first.
func (h *handlers) restoreDiagramVersion(c *gin.Context) {
	id, ok := versionID(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	v, err := h.store.DiagramVersionDoc(ctx, scopeOf(c), c.Param("id"), id)
	if err != nil {
		fail(c, err)
		return
	}
	d, err := h.store.RestoreDiagramVersion(ctx, scopeOf(c), c.Param("id"), id)
	if err == nil {
		h.treeChanged(c)
		h.record(c, store.NewActivity{Action: "diagram.restore", FolderID: d.FolderID, Title: d.Name, Detail: v.CreatedAt.UTC().Format(time.RFC3339)})
	}
	respond(c, http.StatusOK, d, err)
}

func (h *handlers) deleteDiagram(c *gin.Context) {
	err := h.store.DeleteDiagram(c.Request.Context(), scopeOf(c), c.Param("id"))
	if err == nil {
		h.treeChanged(c)
		h.record(c, store.NewActivity{Action: "diagram.delete", Title: pageOf(c).Name})
	}
	deleted(c, err)
}
