package server

import (
	"log/slog"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/Thrashy190/ink/internal/store"
)

const (
	ctxScope  = "ink.scope"
	ctxVault  = "ink.vault"
	ctxAccess = "ink.access"
)

// inVault lets the request through only when the signed-in user is a member of the vault in the path, and keeps the
// vault and the user as the scope every store call below uses. Membership is checked on every request, so taking
// someone out of a vault takes effect at once.
func (h *handlers) inVault(c *gin.Context) {
	id := c.Param("vault")
	if uuid.Validate(id) != nil {
		c.AbortWithStatusJSON(http.StatusNotFound, gin.H{"error": "vault not found"})
		return
	}
	sc := store.Scope{VaultID: id, UserID: userOf(c).ID}
	v, err := h.store.VaultOf(c.Request.Context(), sc)
	if err != nil {
		fail(c, err)
		c.Abort()
		return
	}
	if v.Role == store.RoleGuest {
		a, err := h.store.GuestAccess(c.Request.Context(), sc)
		if err != nil {
			fail(c, err)
			c.Abort()
			return
		}
		c.Set(ctxAccess, &a)
	}
	c.Set(ctxScope, sc)
	c.Set(ctxVault, v)
	c.Next()
}

// guestAccess is what a guest reaches in the vault, or nil for a member.
func guestAccess(c *gin.Context) *store.Access {
	a, _ := c.Get(ctxAccess)
	access, _ := a.(*store.Access)
	return access
}

func scopeOf(c *gin.Context) store.Scope {
	sc, _ := c.Get(ctxScope)
	return sc.(store.Scope)
}

func vaultOf(c *gin.Context) store.Vault {
	v, _ := c.Get(ctxVault)
	return v.(store.Vault)
}

// requireRole lets through members with at least role: an owner for RoleOwner, an owner or editor for RoleEditor.
// Guests go on to RoleEditor's routes, whose handlers check each folder and note shared with them.
func requireRole(role store.Role) gin.HandlerFunc {
	return func(c *gin.Context) {
		mine := vaultOf(c).Role
		ok := mine == store.RoleOwner || (role == store.RoleEditor && (mine.CanWrite() || mine == store.RoleGuest)) || role == store.RoleReader
		if !ok {
			msg := "only the vault's owners can do this"
			if role == store.RoleEditor {
				msg = "you can read this vault, not change it"
			}
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": msg})
			return
		}
		c.Next()
	}
}

type vaultRequest struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type memberRequest struct {
	Role store.Role `json:"role"`
}

func (h *handlers) people(c *gin.Context) {
	people, err := h.store.People(c.Request.Context())
	respond(c, http.StatusOK, emptyIfNil(people), err)
}

// vaults lists the user's vaults. Someone left with none, taken out of the last one they were in, gets a new one of
// their own.
func (h *handlers) vaults(c *gin.Context) {
	ctx := c.Request.Context()
	vaults, err := h.store.Vaults(ctx, userOf(c).ID)
	if err == nil && len(vaults) == 0 {
		var v store.Vault
		if v, err = h.store.CreateVault(ctx, userOf(c).ID, "", store.PersonalVault); err == nil {
			vaults = []store.Vault{v}
		}
	}
	respond(c, http.StatusOK, vaults, err)
}

func (h *handlers) createVault(c *gin.Context) {
	var req vaultRequest
	if !bind(c, &req) || !validOptionalID(c, nonEmpty(req.ID)) {
		return
	}
	v, err := h.store.CreateVault(c.Request.Context(), userOf(c).ID, req.ID, req.Name)
	respond(c, http.StatusCreated, v, err)
}

func (h *handlers) vault(c *gin.Context) { c.JSON(http.StatusOK, vaultOf(c)) }

type updateVaultRequest struct {
	Name  *string           `json:"name"`
	Icon  *string           `json:"icon"`
	Color optional[*string] `json:"color"`
}

// renameVault renames the vault, or gives it an icon and a colour (both together), for its owners.
func (h *handlers) renameVault(c *gin.Context) {
	var req updateVaultRequest
	if !bind(c, &req) {
		return
	}
	before := vaultOf(c).Name
	v, err := vaultOf(c), error(nil)
	if req.Icon != nil || req.Color.Set {
		icon := v.Icon
		if req.Icon != nil {
			icon = *req.Icon
		}
		color := v.Color
		if req.Color.Set {
			color = req.Color.Value
		}
		v, err = h.store.SetVaultLook(c.Request.Context(), scopeOf(c), icon, color)
	}
	if err == nil && req.Name != nil {
		v, err = h.store.RenameVault(c.Request.Context(), scopeOf(c), *req.Name)
	}
	if err == nil && v.Name != before {
		h.record(c, store.NewActivity{Action: "vault.rename", Title: v.Name, Detail: before})
	}
	if err == nil {
		h.hub.ToVault(v.ID, "", map[string]any{"t": "vaults"})
	}
	respond(c, http.StatusOK, v, err)
}

func (h *handlers) deleteVault(c *gin.Context) {
	err := h.store.DeleteVault(c.Request.Context(), scopeOf(c))
	if err == nil {
		slog.Info("vault deleted", "vault", scopeOf(c).VaultID, "by", userOf(c).Username)
		h.hub.CloseVault(scopeOf(c).VaultID)
	}
	deleted(c, err)
}

func (h *handlers) members(c *gin.Context) {
	if guestAccess(c) != nil {
		c.JSON(http.StatusForbidden, gin.H{"error": "only the vault's members can see who is in it"})
		return
	}
	members, err := h.store.Members(c.Request.Context(), scopeOf(c).VaultID)
	respond(c, http.StatusOK, emptyIfNil(members), err)
}

func (h *handlers) setMember(c *gin.Context) {
	var req memberRequest
	userID := c.Param("user")
	if !bind(c, &req) || !validOptionalID(c, &userID) {
		return
	}
	m, before, err := h.store.SetMember(c.Request.Context(), scopeOf(c).VaultID, userID, req.Role)
	if err == nil {
		slog.Info("vault member set", "vault", scopeOf(c).VaultID, "member", m.Username, "role", m.Role, "by", userOf(c).Username)
		// Their open tabs learn their new role; everyone's list of vaults shows the new count
		h.hub.SetRole(scopeOf(c).VaultID, userID, m.Role)
		if before != m.Role {
			h.record(c, store.NewActivity{Action: map[bool]string{true: "member.add", false: "member.role"}[before == ""], Title: personName(m.Username, m.DisplayName), Detail: string(m.Role)})
		}
		if kind := map[bool]string{true: "member", false: "role"}[before == ""]; userID != userOf(c).ID && before != m.Role {
			h.notify(c.Request.Context(), store.NewNotification{UserID: userID, Kind: kind, VaultID: scopeOf(c).VaultID, ActorID: userOf(c).ID, Title: vaultOf(c).Name, Detail: string(m.Role)})
		}
		h.hub.ToUser("", userID, "", map[string]any{"t": "vaults"})
		h.hub.ToVault(scopeOf(c).VaultID, "", map[string]any{"t": "vaults"})
	}
	respond(c, http.StatusOK, m, err)
}

// removeMember takes someone out of the vault: an owner removing anyone, or anyone leaving.
func (h *handlers) removeMember(c *gin.Context) {
	userID := c.Param("user")
	if !validOptionalID(c, &userID) {
		return
	}
	if userID != userOf(c).ID && vaultOf(c).Role != store.RoleOwner {
		c.JSON(http.StatusForbidden, gin.H{"error": "only the vault's owners can do this"})
		return
	}
	gone, _ := h.store.User(c.Request.Context(), userID)
	err := h.store.RemoveMember(c.Request.Context(), scopeOf(c).VaultID, userID)
	if err == nil {
		h.record(c, store.NewActivity{Action: "member.remove", Title: personName(gone.Username, gone.DisplayName), Detail: map[bool]string{true: "left", false: ""}[userID == userOf(c).ID]})
		slog.Info("vault member removed", "vault", scopeOf(c).VaultID, "member", userID, "by", userOf(c).Username)
		h.hub.Kick(scopeOf(c).VaultID, userID)
		h.hub.ToVault(scopeOf(c).VaultID, "", map[string]any{"t": "vaults"})
	}
	deleted(c, err)
}

// personName is how someone is named in the activity.
func personName(username, displayName string) string {
	if displayName != "" {
		return displayName
	}
	return "@" + username
}
