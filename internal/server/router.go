// Package server is Ink's web server:
//
//	/api/*        the JSON API over the store: notes and folders, areas, tasks, events and boards; accounts
//	/auth/oidc/*  signing in with an OpenID Connect provider
//	/             the web app, embedded in the binary (web.Static)
package server

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/Thrashy190/ink/internal/store"
)

// Store is what the handlers need from the database layer.
type Store interface {
	Ping(ctx context.Context) error
	Vault(ctx context.Context) (store.Vault, error)
	CreateNote(ctx context.Context, in store.NewNote) (store.Note, error)
	UpdateNote(ctx context.Context, id string, patch store.NotePatch) (store.Note, []store.Note, error)
	DeleteNote(ctx context.Context, id string) error
	CreateFolder(ctx context.Context, in store.NewFolder) (store.Folder, error)
	UpdateFolder(ctx context.Context, id string, patch store.FolderPatch) (store.Folder, error)
	DeleteFolder(ctx context.Context, id string) error
	Search(ctx context.Context, query string, limit int) ([]store.SearchHit, error)

	Areas(ctx context.Context) ([]store.Area, error)
	CreateArea(ctx context.Context, in store.NewArea) (store.Area, error)
	UpdateArea(ctx context.Context, id string, patch store.AreaPatch) (store.Area, error)
	DeleteArea(ctx context.Context, id string) error

	Tasks(ctx context.Context, from, to string) ([]store.Task, error)
	CreateTask(ctx context.Context, in store.NewTask) (store.Task, error)
	UpdateTask(ctx context.Context, id string, patch store.TaskPatch) (store.Task, error)
	SetTaskDone(ctx context.Context, id, day string, done bool) (store.Task, error)
	DeleteTask(ctx context.Context, id string) error

	Events(ctx context.Context, from, to string) ([]store.Event, error)
	CreateEvent(ctx context.Context, in store.NewEvent) (store.Event, error)
	UpdateEvent(ctx context.Context, id string, patch store.EventPatch) (store.Event, error)
	DeleteEvent(ctx context.Context, id string) error

	Boards(ctx context.Context) ([]store.Board, error)
	Board(ctx context.Context, id string) (store.BoardDetail, error)
	CreateBoard(ctx context.Context, in store.NewBoard) (store.Board, error)
	UpdateBoard(ctx context.Context, id string, patch store.BoardPatch) (store.Board, error)
	DeleteBoard(ctx context.Context, id string) error
	CreateColumn(ctx context.Context, boardID, id, name string) (store.Column, error)
	UpdateColumn(ctx context.Context, id string, name *string, position *float64) (store.Column, error)
	DeleteColumn(ctx context.Context, id string) error
	CreateEpic(ctx context.Context, boardID string, in store.NewEpic) (store.Epic, error)
	UpdateEpic(ctx context.Context, id string, patch store.EpicPatch) (store.Epic, error)
	DeleteEpic(ctx context.Context, id string) error
	CreateStory(ctx context.Context, boardID string, in store.NewStory) (store.Story, error)
	UpdateStory(ctx context.Context, id string, patch store.StoryPatch) (store.Story, error)
	DeleteStory(ctx context.Context, id string) error
	DueStories(ctx context.Context, from, to string) ([]store.DueStory, error)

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
// needs a session.
func NewRouter(st Store, a *Auth, web fs.FS) http.Handler {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	// Gin believes every X-Forwarded-For by default; only the proxies named in INK_TRUSTED_PROXIES are believed here
	if err := r.SetTrustedProxies(a.cfg.TrustedProxies); err != nil {
		panic(err) // config.Load already checked them
	}
	r.Use(gin.Recovery(), secure())

	h := &handlers{store: st}
	open := r.Group("/api", logRequests(), limitBody(), noStore())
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

	api := r.Group("/api", logRequests(), limitBody(), noStore(), a.requireUser)
	api.GET("/me", a.me)
	api.PATCH("/me", a.updateMe)
	api.POST("/me/password", a.changePassword)
	api.POST("/me/sign-out-others", a.signOutOthers)

	admin := api.Group("/admin", requireAdmin)
	admin.GET("/auth", a.authInfo)
	admin.GET("/users", a.listUsers)
	admin.POST("/users", a.createUser)
	admin.PATCH("/users/:id", validID, a.updateUser)
	admin.POST("/users/:id/password-link", validID, a.resetLink)
	admin.DELETE("/users/:id", validID, a.deleteUser)

	api.GET("/vault", h.vault)
	api.GET("/search", h.search)

	api.POST("/notes", h.createNote)
	api.PATCH("/notes/:id", validID, h.updateNote)
	api.DELETE("/notes/:id", validID, h.deleteNote)

	api.POST("/folders", h.createFolder)
	api.PATCH("/folders/:id", validID, h.updateFolder)
	api.DELETE("/folders/:id", validID, h.deleteFolder)

	h.plannerRoutes(api)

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

func limitBody() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBodyBytes)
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
