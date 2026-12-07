package server

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/Thrashy190/ink/internal/store"
)

// Boards and calendars are someone's own, or pages of the vault's tree. The store lets a request scoped to the vault
// at any page; here is who may: everyone who reaches the page's folder reads it (a member, or a guest it is shared
// with), and whoever may edit that folder changes it (an owner or editor, or a guest it is shared with to edit).
// Someone's own board or event stays theirs: the store checks the owner.

const (
	ctxTreePage = "ink.treePage"
	ctxPage     = "ink.page"
)

// page checks the page that the thing in the path (kind: board, column, epic, story, label, item, calendar, event)
// belongs to, before the handler runs.
func (h *handlers) page(kind string, write bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		p, err := h.store.PageOf(c.Request.Context(), scopeOf(c).VaultID, kind, c.Param("id"))
		if err != nil {
			fail(c, err)
			c.Abort()
			return
		}
		if !h.mayPage(c, p, write) {
			c.Abort()
			return
		}
		c.Set(ctxPage, p)
		c.Next()
	}
}

// mayPage answers for itself when the request may not read (or, with write, change) the page.
func (h *handlers) mayPage(c *gin.Context, p store.Page, write bool) bool {
	if !p.Tree {
		// Someone's own: only theirs, which the store makes sure of (another's is not found)
		return true
	}
	c.Set(ctxTreePage, true)
	if g := guestAccess(c); g != nil {
		switch role := g.FolderRole(p.FolderID); {
		case role == "":
			c.JSON(http.StatusNotFound, gin.H{"error": p.Kind + " not found"})
			return false
		case write && role != store.RoleEditor:
			c.JSON(http.StatusForbidden, gin.H{"error": "this was shared with you to read, not to change"})
			return false
		}
		return true
	}
	if write && !vaultOf(c).Role.CanWrite() {
		c.JSON(http.StatusForbidden, gin.H{"error": "you can read this vault, not change it"})
		return false
	}
	return true
}

// pageOf is the page that h.page checked for the request.
func pageOf(c *gin.Context) store.Page {
	p, _ := c.Get(ctxPage)
	page, _ := p.(store.Page)
	return page
}

// mineToTakeOut answers for itself unless the person made what is on the page (a board, an event), so may take it out
// of the tree into their own planner.
func mineToTakeOut(c *gin.Context, what string) bool {
	if p := pageOf(c); p.Tree && (p.OwnerID == nil || *p.OwnerID != userOf(c).ID) {
		c.JSON(http.StatusForbidden, gin.H{"error": "only who made " + what + " can make it their own"})
		return false
	}
	return true
}

// mayEditFolder says whether a page can be put in a folder of the tree (nil: the root), answering for itself when not.
// Whatever the request changes is then on a page: everyone with the vault open hears of it.
func mayEditFolder(c *gin.Context, folder *string) bool {
	c.Set(ctxTreePage, true)
	if guestAccess(c) != nil {
		return folderFor(c, folder)
	}
	if !vaultOf(c).Role.CanWrite() {
		c.JSON(http.StatusForbidden, gin.H{"error": "you can read this vault, not change it"})
		return false
	}
	return true
}

// pageFolders is nil for a member, who reaches every page of the vault, and the folders a guest reaches.
func pageFolders(c *gin.Context) *[]string {
	if g := guestAccess(c); g != nil {
		return g.FolderList()
	}
	return nil
}

// treeChanged tells everyone with the vault open that its pages changed, after a board or a calendar was put in the
// tree, moved, renamed or taken out of it.
func (h *handlers) treeChanged(c *gin.Context) {
	h.hub.ToVault(scopeOf(c).VaultID, connOf(c), map[string]any{"t": "tree"})
}

// renamingPage runs a change to a page; one that may rename it goes through the hub, since renaming rewrites the
// links to the page in notes that may be open (Hub.Rename), and everyone hears of the notes changed. Guests, as for
// any change, hear only that their tree may have changed.
func (h *handlers) renamingPage(c *gin.Context, renaming bool, change func(ctx context.Context) ([]store.Note, error)) error {
	ctx := c.Request.Context()
	if !renaming {
		_, err := change(ctx)
		return err
	}
	var changed []store.Note
	err := h.hub.Rename(ctx, scopeOf(c).VaultID, func() ([]store.Note, error) {
		var err error
		changed, err = change(ctx)
		return changed, err
	})
	// Including the tab that renamed the page: its notes changed too
	for _, n := range changed {
		h.hub.ToVault(scopeOf(c).VaultID, "", map[string]any{"t": "note", "note": n})
	}
	return err
}

// ---- Calendars ----

type calendarRequest struct {
	ID       string            `json:"id"`
	Name     *string           `json:"name"`
	Color    *string           `json:"color"`
	FolderID optional[*string] `json:"folderId"`
}

func (h *handlers) calendars(c *gin.Context) {
	list, err := h.store.Calendars(c.Request.Context(), scopeOf(c), pageFolders(c))
	respond(c, http.StatusOK, emptyIfNil(list), err)
}

func (h *handlers) createCalendar(c *gin.Context) {
	var req calendarRequest
	if !bind(c, &req) || !validOptionalID(c, nonEmpty(req.ID), req.FolderID.Value) || !mayEditFolder(c, req.FolderID.Value) {
		return
	}
	cal, err := h.store.CreateCalendar(c.Request.Context(), scopeOf(c), store.NewCalendar{ID: req.ID, Name: deref(req.Name), Color: deref(req.Color), FolderID: req.FolderID.Value})
	if err == nil {
		h.treeChanged(c)
		h.record(c, store.NewActivity{Action: "calendar.create", FolderID: cal.FolderID, Title: cal.Name, Detail: h.folderName(c, cal.FolderID)})
	}
	respond(c, http.StatusCreated, cal, err)
}

func (h *handlers) updateCalendar(c *gin.Context) {
	var req calendarRequest
	if !bind(c, &req) || !validOptionalID(c, req.FolderID.Value) || (req.FolderID.Set && !mayEditFolder(c, req.FolderID.Value)) {
		return
	}
	old := pageOf(c)
	var cal store.Calendar
	err := h.renamingPage(c, req.Name != nil, func(ctx context.Context) (changed []store.Note, err error) {
		cal, changed, err = h.store.UpdateCalendar(ctx, scopeOf(c), c.Param("id"), store.CalendarPatch{
			Name: req.Name, Color: req.Color, Move: req.FolderID.Set, FolderID: req.FolderID.Value,
		})
		return changed, err
	})
	if err == nil {
		h.treeChanged(c)
		if cal.Name != old.Name {
			h.record(c, store.NewActivity{Action: "calendar.rename", FolderID: cal.FolderID, Title: cal.Name, Detail: old.Name})
		}
		if req.FolderID.Set && !samePlace(cal.FolderID, old.FolderID) {
			h.record(c, store.NewActivity{Action: "calendar.move", FolderID: cal.FolderID, Title: cal.Name, Detail: h.folderName(c, cal.FolderID)})
		}
	}
	respond(c, http.StatusOK, cal, err)
}

func (h *handlers) deleteCalendar(c *gin.Context) {
	err := h.store.DeleteCalendar(c.Request.Context(), scopeOf(c), c.Param("id"))
	if err == nil {
		h.treeChanged(c)
		h.record(c, store.NewActivity{Action: "calendar.delete", Title: pageOf(c).Name})
	}
	deleted(c, err)
}
