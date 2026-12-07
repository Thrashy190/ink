// Package server is Ink's web server:
//
//	/api/*        the JSON API over the store: accounts, vaults, and in each vault notes and folders, areas, tasks,
//	              events and boards
//	/auth/oidc/*  signing in with an OpenID Connect provider
//	/             the web app, embedded in the binary (web.Static)
package server

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/Thrashy190/ink/internal/files"
	"github.com/Thrashy190/ink/internal/live"
	"github.com/Thrashy190/ink/internal/store"
)

// Store is what the handlers need from the database layer. Everything in a vault takes a store.Scope, which the
// inVault middleware makes after checking that the user is a member.
type Store interface {
	Ping(ctx context.Context) error

	Vaults(ctx context.Context, userID string) ([]store.Vault, error)
	VaultOf(ctx context.Context, sc store.Scope) (store.Vault, error)
	CreateVault(ctx context.Context, userID, id, name string) (store.Vault, error)
	RenameVault(ctx context.Context, sc store.Scope, name string) (store.Vault, error)
	SetVaultLook(ctx context.Context, sc store.Scope, icon string, color *string) (store.Vault, error)
	DeleteVault(ctx context.Context, sc store.Scope) error
	Members(ctx context.Context, vaultID string) ([]store.Member, error)
	SetMember(ctx context.Context, vaultID, userID string, role store.Role) (store.Member, store.Role, error)
	RemoveMember(ctx context.Context, vaultID, userID string) error
	People(ctx context.Context) ([]store.Person, error)
	UserByUsername(ctx context.Context, username string) (store.User, error)
	Notify(ctx context.Context, in store.NewNotification) (store.Notification, error)
	Notifications(ctx context.Context, userID string, limit int) ([]store.Notification, int, error)
	ReadNotifications(ctx context.Context, userID string, ids []string) error
	Record(ctx context.Context, vaultID string, a store.NewActivity) error
	ActivityOf(ctx context.Context, vaultID string, before int64, limit int) ([]store.Activity, error)
	KeepVersion(ctx context.Context, vaultID string, before store.Note, after, userID string, force bool) error
	Versions(ctx context.Context, vaultID, noteID string) ([]store.Version, error)
	Version(ctx context.Context, vaultID, noteID string, id int64) (store.Version, error)
	Undelete(ctx context.Context, sc store.Scope, noteID string) (store.Note, error)
	Shares(ctx context.Context, vaultID string, folderID, noteID *string) ([]store.Share, error)
	SetShare(ctx context.Context, sc store.Scope, in store.NewShare) (store.Share, error)
	DeleteShare(ctx context.Context, vaultID, id string) (store.Share, error)
	SharedItems(ctx context.Context, vaultID string) ([]string, error)
	GuestAccess(ctx context.Context, sc store.Scope) (store.Access, error)

	Tree(ctx context.Context, sc store.Scope) (store.Tree, error)
	Note(ctx context.Context, sc store.Scope, id string) (store.Note, error)
	Attachment(ctx context.Context, sc store.Scope, id string) (store.Attachment, error)
	CreateAttachment(ctx context.Context, sc store.Scope, in store.NewAttachment) (store.Attachment, error)
	DiagramIcons(ctx context.Context, sc store.Scope) ([]store.DiagramIcon, error)
	DiagramIcon(ctx context.Context, sc store.Scope, id string) (store.DiagramIcon, error)
	CreateDiagramIcon(ctx context.Context, sc store.Scope, id, name, mime string, size int64) (store.DiagramIcon, error)
	DeleteDiagramIcon(ctx context.Context, sc store.Scope, id string) error
	UpdateAttachment(ctx context.Context, sc store.Scope, id string, p store.AttachmentPatch) (store.Attachment, []store.Note, error)
	DeleteAttachment(ctx context.Context, sc store.Scope, id string) error
	VaultSettings(ctx context.Context, sc store.Scope) (store.VaultSettings, error)
	SetVaultSettings(ctx context.Context, sc store.Scope, v store.VaultSettings) (store.VaultSettings, error)
	Folder(ctx context.Context, sc store.Scope, id string) (store.Folder, error)
	CreateNote(ctx context.Context, sc store.Scope, in store.NewNote) (store.Note, error)
	UpdateNote(ctx context.Context, sc store.Scope, id string, patch store.NotePatch) (store.Note, []store.Note, error)
	DeleteNote(ctx context.Context, sc store.Scope, id string) error
	CreateFolder(ctx context.Context, sc store.Scope, in store.NewFolder) (store.Folder, error)
	UpdateFolder(ctx context.Context, sc store.Scope, id string, patch store.FolderPatch) (store.Folder, error)
	DeleteFolder(ctx context.Context, sc store.Scope, id string) error
	Search(ctx context.Context, sc store.Scope, query string, limit int) ([]store.SearchHit, error)

	Areas(ctx context.Context, sc store.Scope) ([]store.Area, error)
	CreateArea(ctx context.Context, sc store.Scope, in store.NewArea) (store.Area, error)
	UpdateArea(ctx context.Context, sc store.Scope, id string, patch store.AreaPatch) (store.Area, error)
	DeleteArea(ctx context.Context, sc store.Scope, id string) error

	Tasks(ctx context.Context, sc store.Scope, from, to string) ([]store.Task, error)
	CreateTask(ctx context.Context, sc store.Scope, in store.NewTask) (store.Task, error)
	UpdateTask(ctx context.Context, sc store.Scope, id string, patch store.TaskPatch) (store.Task, error)
	SetTaskDone(ctx context.Context, sc store.Scope, id, day string, done bool) (store.Task, error)
	DeleteTask(ctx context.Context, sc store.Scope, id string) error

	Events(ctx context.Context, sc store.Scope, from, to string, folders *[]string) ([]store.Event, error)
	CreateEvent(ctx context.Context, sc store.Scope, in store.NewEvent) (store.Event, error)
	UpdateEvent(ctx context.Context, sc store.Scope, id string, patch store.EventPatch) (store.Event, error)
	UpdateEventLinks(ctx context.Context, sc store.Scope, id string, patch store.EventPatch) (store.Event, []store.Note, error)
	Linkables(ctx context.Context, sc store.Scope, folders *[]string) (store.Linkables, error)
	Import(ctx context.Context, sc store.Scope, name string, notes []store.ImportNote, files []store.ImportFile) (store.ImportResult, error)
	DeleteEvent(ctx context.Context, sc store.Scope, id string) error
	SetEventDone(ctx context.Context, sc store.Scope, id, day string, done bool) (store.Event, error)
	ChangeRoutine(ctx context.Context, sc store.Scope, id, day string, scope store.RoutineScope, patch store.EventPatch) (store.Event, error)
	DeleteRoutineDays(ctx context.Context, sc store.Scope, id, day string, scope store.RoutineScope) error

	Boards(ctx context.Context, sc store.Scope, folders *[]string) ([]store.Board, error)
	Board(ctx context.Context, sc store.Scope, id string) (store.BoardDetail, error)
	CreateBoard(ctx context.Context, sc store.Scope, in store.NewBoard) (store.Board, error)
	UpdateBoard(ctx context.Context, sc store.Scope, id string, patch store.BoardPatch) (store.Board, []store.Note, error)
	DeleteBoard(ctx context.Context, sc store.Scope, id string) error
	CreateColumn(ctx context.Context, sc store.Scope, boardID, id, name, category string) (store.Column, error)
	UpdateColumn(ctx context.Context, sc store.Scope, id string, name *string, position *float64, category *string, today string) (store.Column, error)
	DeleteColumn(ctx context.Context, sc store.Scope, id string) error
	CreateEpic(ctx context.Context, sc store.Scope, boardID string, in store.NewEpic) (store.Epic, error)
	UpdateEpic(ctx context.Context, sc store.Scope, id string, patch store.EpicPatch) (store.Epic, error)
	DeleteEpic(ctx context.Context, sc store.Scope, id string) error
	CreateStory(ctx context.Context, sc store.Scope, boardID string, in store.NewStory) (store.Story, error)
	UpdateStory(ctx context.Context, sc store.Scope, id string, patch store.StoryPatch) (store.Story, error)
	DeleteStory(ctx context.Context, sc store.Scope, id string) error
	DueStories(ctx context.Context, sc store.Scope, from, to string, folders *[]string) ([]store.DueStory, error)
	Calendars(ctx context.Context, sc store.Scope, folders *[]string) ([]store.Calendar, error)
	CreateCalendar(ctx context.Context, sc store.Scope, in store.NewCalendar) (store.Calendar, error)
	UpdateCalendar(ctx context.Context, sc store.Scope, id string, p store.CalendarPatch) (store.Calendar, []store.Note, error)
	DeleteCalendar(ctx context.Context, sc store.Scope, id string) error
	Diagrams(ctx context.Context, sc store.Scope, folders *[]string) ([]store.Diagram, error)
	DiagramDoc(ctx context.Context, sc store.Scope, id string) (store.DiagramDoc, error)
	CreateDiagram(ctx context.Context, sc store.Scope, in store.NewDiagram) (store.Diagram, error)
	UpdateDiagram(ctx context.Context, sc store.Scope, id string, p store.DiagramPatch) (store.Diagram, []store.Note, error)
	SaveDiagram(ctx context.Context, sc store.Scope, id string, base int, doc json.RawMessage) (store.Diagram, error)
	DeleteDiagram(ctx context.Context, sc store.Scope, id string) error
	Pins(ctx context.Context, sc store.Scope) ([]store.Pin, error)
	SetPins(ctx context.Context, sc store.Scope, pins []store.Pin) ([]store.Pin, error)
	DiagramVersions(ctx context.Context, sc store.Scope, id string) ([]store.DiagramVersion, error)
	DiagramVersionDoc(ctx context.Context, sc store.Scope, id string, version int64) (store.DiagramVersion, error)
	RestoreDiagramVersion(ctx context.Context, sc store.Scope, id string, version int64) (store.Diagram, error)
	PageOf(ctx context.Context, vaultID, kind, id string) (store.Page, error)
	TodayStories(ctx context.Context, sc store.Scope, day string) ([]store.DueStory, error)
	CreateLabel(ctx context.Context, sc store.Scope, boardID, id, name, color string) (store.Label, error)
	UpdateLabel(ctx context.Context, sc store.Scope, id string, name, color *string) (store.Label, error)
	DeleteLabel(ctx context.Context, sc store.Scope, id string) error
	UserSettings(ctx context.Context, userID string) (store.UserSettings, error)
	SetUserSettings(ctx context.Context, userID string, v store.UserSettings) (store.UserSettings, error)
	AddItem(ctx context.Context, sc store.Scope, in store.NewItem) (store.Item, error)
	UpdateItem(ctx context.Context, sc store.Scope, id string, text *string, position *float64) (store.Item, error)
	SetItemDone(ctx context.Context, sc store.Scope, id, day string, done bool) (store.Item, error)
	DeleteItem(ctx context.Context, sc store.Scope, id string) error
	Log(ctx context.Context, sc store.Scope, day string) (store.DayLog, error)

	// Accounts and sessions (users.go)
	CountUsers(ctx context.Context) (int, error)
	Users(ctx context.Context) ([]store.User, error)
	User(ctx context.Context, id string) (store.User, error)
	CreateUser(ctx context.Context, in store.NewUser) (store.User, error)
	UserCredentials(ctx context.Context, username string) (store.User, string, error)
	UserByOIDC(ctx context.Context, issuer, subject string) (store.User, error)
	FreeUsername(ctx context.Context, base string) (string, error)
	UpdateUser(ctx context.Context, id string, p store.UserPatch) (store.User, error)
	SyncSSOUser(ctx context.Context, id, displayName, email string, isAdmin *bool) (store.User, error)
	TouchLogin(ctx context.Context, id string) error
	SetPassword(ctx context.Context, id, hash string, keep []byte) error
	DeleteUser(ctx context.Context, id string) error
	CreateSession(ctx context.Context, hash []byte, userID string, expires time.Time, ip, userAgent, idToken string) error
	SessionUser(ctx context.Context, hash []byte) (store.User, store.Session, error)
	ExtendSession(ctx context.Context, hash []byte, expires time.Time) error
	DeleteSession(ctx context.Context, hash []byte) (string, error)
	DeleteSessions(ctx context.Context, userID string, keep []byte) error
	DeleteExpired(ctx context.Context) error
	CreatePasswordLink(ctx context.Context, userID string, hash []byte, expires time.Time) error
	PasswordLinkUser(ctx context.Context, hash []byte) (store.User, error)
	UsePasswordLink(ctx context.Context, hash []byte, passwordHash string) (store.User, error)
	Setting(ctx context.Context, key string) (string, bool, error)
	SetSettings(ctx context.Context, values map[string]string) error
}

// maxBodyBytes caps request bodies; a note this size is far beyond anything typed by hand.
const maxBodyBytes = 8 << 20

// NewRouter serves the API and, when web is not nil, the web app. Everything but the health check and signing in
// needs a session. hub keeps the browsers with a vault open in step (live.go); fs keeps attachments' files.
func NewRouter(st Store, a *Auth, hub *live.Hub, fs *files.Store, web fs.FS) http.Handler {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	// Gin believes every X-Forwarded-For by default; only the proxies named in INK_TRUSTED_PROXIES are believed here
	if err := r.SetTrustedProxies(a.cfg.TrustedProxies); err != nil {
		panic(err) // config.Load already checked them
	}
	r.Use(gin.Recovery(), secure())

	h := &handlers{store: st, hub: hub, files: fs, uploadMax: a.cfg.UploadMax, publicURL: a.Settings().PublicURL}
	if h.uploadMax == 0 {
		h.uploadMax = 10 << 20
	}
	h.mentions = &mentions{h: h, pending: map[string]*pendingMentions{}}
	hub.OnSave = h.noteSaved
	a.hub = hub
	open := r.Group("/api", logRequests(), limitBody(h.uploadMax), noStore())
	open.GET("/health", h.health)
	open.GET("/session", a.session)
	open.POST("/setup/check", a.setupCheck)
	open.POST("/setup/test-oidc", a.setupTestOIDC)
	open.POST("/setup", a.setupFinish)
	open.POST("/login", a.login)
	open.POST("/logout", a.logout)
	open.POST("/password-link", a.passwordLink)
	open.POST("/password-link/use", a.usePasswordLink)

	sso := r.Group("/auth/oidc", logRequests())
	sso.GET("/login", a.ssoLogin)
	sso.GET("/callback", a.ssoCallback)

	api := r.Group("/api", logRequests(), limitBody(h.uploadMax), noStore(), a.requireUser)
	api.GET("/me", a.me)
	api.PATCH("/me", a.updateMe)
	api.POST("/me/password", a.changePassword)
	api.POST("/me/sign-out-others", a.signOutOthers)
	api.GET("/me/settings", h.mySettings)
	api.PUT("/me/settings", h.setMySettings)

	admin := api.Group("/admin", requireAdmin)
	admin.GET("/auth", a.authInfo)
	admin.GET("/users", a.listUsers)
	admin.POST("/users", a.createUser)
	admin.PATCH("/users/:id", validID, a.updateUser)
	admin.POST("/users/:id/password-link", validID, a.resetLink)
	admin.DELETE("/users/:id", validID, a.deleteUser)

	api.GET("/people", h.people)
	api.GET("/notifications", h.notifications)
	api.POST("/notifications/read", h.readNotifications)
	api.GET("/vaults", h.vaults)
	api.POST("/vaults", h.createVault)

	// Everything in a vault. Someone who is not a member gets a 404, as if the vault did not exist.
	v := api.Group("/vaults/:vault", h.inVault)
	v.GET("", h.vault)
	v.PATCH("", requireRole(store.RoleOwner), h.renameVault)
	v.DELETE("", requireRole(store.RoleOwner), h.deleteVault)
	v.GET("/members", h.members)
	v.PUT("/members/:user", requireRole(store.RoleOwner), h.setMember)
	v.DELETE("/members/:user", h.removeMember)

	v.GET("/shares", requireRole(store.RoleOwner), h.shares)
	v.PUT("/shares", requireRole(store.RoleOwner), h.setShare)
	v.DELETE("/shares/:id", requireRole(store.RoleOwner), validID, h.deleteShare)

	// The vault's history, for its owners
	v.GET("/activity", requireRole(store.RoleOwner), h.activity)
	v.GET("/notes/:id/versions", requireRole(store.RoleOwner), validID, h.versions)
	v.GET("/notes/:id/versions/:version", requireRole(store.RoleOwner), validID, h.version)
	v.POST("/notes/:id/versions/:version/restore", requireRole(store.RoleOwner), validID, h.restoreVersion)
	v.POST("/notes/:id/undelete", requireRole(store.RoleOwner), validID, h.undelete)

	v.GET("/settings", h.vaultSettings)
	v.PUT("/settings", requireRole(store.RoleOwner), h.setVaultSettings)
	v.GET("/attachments/:id/file", validID, h.attachmentFile)
	// Icons for diagrams: anyone with the vault open draws them, guests too (by id, in what was shared with them)
	v.GET("/icons", h.diagramIcons)
	v.GET("/icons/:id/file", validID, h.diagramIconFile)
	v.POST("/icons", requireRole(store.RoleEditor), h.uploadDiagramIcon)
	v.DELETE("/icons/:id", requireRole(store.RoleEditor), validID, h.deleteDiagramIcon)

	v.GET("/tree", h.tree)
	// Notes as Markdown files: what the person sees, out as a zip; an Obsidian vault's zip, in
	v.GET("/export", h.exportNotes)
	v.POST("/import", requireRole(store.RoleEditor), h.importNotes)
	// What each person pinned to the top of their sidebar: their own, whatever their role
	v.GET("/pins", h.pins)
	v.PUT("/pins", h.setPins)
	v.GET("/search", h.search)
	v.GET("/live", h.live)

	// Readers read the notes and folders; owners and editors change them; guests change what was shared with them to
	// edit (shares.go)
	w := v.Group("", requireRole(store.RoleEditor))
	w.POST("/notes", h.createNote)
	w.PATCH("/notes/:id", validID, h.updateNote)
	// A dated checkbox in a note, checked from Today or the calendar
	w.PUT("/notes/:id/check", validID, h.checkNote)
	w.DELETE("/notes/:id", validID, h.deleteNote)
	w.POST("/folders", h.createFolder)
	w.PATCH("/folders/:id", validID, h.updateFolder)
	w.DELETE("/folders/:id", validID, h.deleteFolder)
	w.POST("/attachments", h.uploadAttachment)
	w.PATCH("/attachments/:id", validID, h.updateAttachment)
	w.DELETE("/attachments/:id", validID, h.deleteAttachment)

	// Areas, tasks, events and boards are each member's own, whatever their role
	h.plannerRoutes(v)
	h.diagramRoutes(v)

	r.NoRoute(serveWeb(web, a))

	// Refuses state-changing requests another site makes a browser send (CSRF), from the Sec-Fetch-Site and Origin
	// headers. The session cookie is also SameSite=Lax.
	csrf := http.NewCrossOriginProtection()
	if u := a.Settings().PublicURL; u != "" {
		_ = csrf.AddTrustedOrigin(u)
	}
	return csrf.Handler(r)
}

// serveWeb answers every path outside /api with the web app. A path that is not a file gets index.html, so the app's
// own addresses work when opened directly or reloaded. With SSO, opening Ink without a session goes straight to the
// provider, so a link from the provider's portal lands in Ink signed in.
func serveWeb(web fs.FS, a *Auth) gin.HandlerFunc {
	var index []byte
	if web != nil {
		index, _ = fs.ReadFile(web, "index.html")
	}
	files := http.FileServerFS(web)
	return func(c *gin.Context) {
		path := c.Request.URL.Path
		if strings.HasPrefix(path, "/api/") || path == "/api" {
			c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
			return
		}
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
			c.Status(http.StatusMethodNotAllowed)
			return
		}
		if index == nil {
			c.String(http.StatusServiceUnavailable, "The web app is not built. Run: make web")
			return
		}
		name := strings.TrimPrefix(path, "/")
		if info, err := fs.Stat(web, name); name == "" || err != nil || info.IsDir() {
			if a.OIDC() != nil && path != "/signed-out" {
				if user, _ := a.currentUser(c); user == nil {
					c.Header("Cache-Control", "no-store")
					c.Redirect(http.StatusFound, "/auth/oidc/login?next="+url.QueryEscape(c.Request.URL.RequestURI()))
					return
				}
			}
			c.Header("Cache-Control", "no-cache")
			c.Data(http.StatusOK, "text/html; charset=utf-8", index)
			return
		}
		// Files under /assets have a content hash in their name, so they never change
		if strings.HasPrefix(path, "/assets/") {
			c.Header("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			c.Header("Cache-Control", "no-cache")
		}
		files.ServeHTTP(c.Writer, c.Request)
	}
}

// secure adds headers that keep the app from being framed or from loading scripts from anywhere else.
// Notes may show images from any https address; CodeMirror sets inline styles, hence 'unsafe-inline' for styles.
func secure() gin.HandlerFunc {
	return func(c *gin.Context) {
		h := c.Writer.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		c.Next()
	}
}

// noStore keeps API answers, which hold private notes, out of every cache.
func noStore() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		c.Next()
	}
}

func logRequests() gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()
		slog.Info("request",
			"method", c.Request.Method,
			"path", c.Request.URL.Path,
			"status", c.Writer.Status(),
			"ip", c.ClientIP(),
			"duration", time.Since(start).Round(time.Microsecond))
	}
}

// limitBody caps request bodies at maxBodyBytes, or, for an upload, at the largest attachment (or zip to import)
// accepted and some room for the form around it.
func limitBody(upload int64) gin.HandlerFunc {
	return func(c *gin.Context) {
		max := int64(maxBodyBytes)
		if c.Request.Method == http.MethodPost && (strings.HasSuffix(c.Request.URL.Path, "/attachments") || strings.HasSuffix(c.Request.URL.Path, "/icons")) {
			max = upload + 1<<20
		}
		// A zip of notes to import (transfer.go)
		if c.Request.Method == http.MethodPost && strings.HasSuffix(c.Request.URL.Path, "/import") {
			max = importMax + 1<<20
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, max)
		c.Next()
	}
}

func validID(c *gin.Context) {
	if uuid.Validate(c.Param("id")) != nil {
		c.AbortWithStatusJSON(http.StatusNotFound, gin.H{"error": "not found"})
	}
}

// fail answers with the status that matches err. Unexpected errors are logged and hidden from the client.
func fail(c *gin.Context, err error) {
	status := http.StatusInternalServerError
	switch {
	case errors.Is(err, store.ErrNotFound):
		status = http.StatusNotFound
	case errors.Is(err, store.ErrConflict):
		status = http.StatusConflict
	case errors.Is(err, store.ErrInvalid):
		status = http.StatusBadRequest
	}
	if status == http.StatusInternalServerError {
		slog.Error("request failed", "path", c.Request.URL.Path, "err", err)
		c.JSON(status, gin.H{"error": "something went wrong on the server"})
		return
	}
	c.JSON(status, gin.H{"error": err.Error()})
}
