package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/Thrashy190/ink/internal/auth"
	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/live"
	"github.com/Thrashy190/ink/internal/store"
)

// Settings kept in the database when the setup screen chose them, rather than the environment. `ink auth` changes
// them from the server's command line.
const (
	SettingMode      = "auth.mode"
	SettingOIDC      = "auth.oidc"
	SettingPublicURL = "auth.public_url"
)

const (
	// sessionIdle ends a session nobody has used for this long, before its full length.
	sessionIdle = 14 * 24 * time.Hour
	// sessionTouch is how often a session in use has its end moved forward: not on every request.
	sessionTouch = time.Hour
	// passwordLinkLife is how long a link to set a password works.
	passwordLinkLife = 72 * time.Hour
	// flowLife is how long someone has to sign in at the provider and come back.
	flowLife = 10 * time.Minute
	// maxFlows caps the sign-ins under way at once, kept in memory.
	maxFlows = 10000
)

// AuthSettings is how people sign in, and where the setting came from: "env" (locked, the screens only show it) or
// "setup" (chosen on the setup screen and kept in the database).
type AuthSettings struct {
	Mode      string
	Source    string
	PublicURL string
	OIDC      config.OIDC
}

// Auth holds everything signing in needs between requests.
type Auth struct {
	store       Store
	cfg         config.Config
	proxies     []netip.Prefix
	sessionLife time.Duration

	setupMu   sync.Mutex // one setup at a time: two at once could each create an admin
	mu        sync.RWMutex
	settings  AuthSettings
	oidc      *auth.OIDC
	setupCode string

	users *auth.Limiter // failed sign-ins per username
	ips   *auth.Limiter // failed sign-ins, setup codes and links per address
	setup *auth.Limiter // wrong setup codes, for everyone together

	flowsMu sync.Mutex
	flows   map[string]pendingFlow

	// hub disconnects an account disabled or deleted (set by NewRouter)
	hub *live.Hub
}

type pendingFlow struct {
	flow    auth.Flow
	next    string
	created time.Time
}

// NewAuth reads how people sign in (the environment wins over what the setup screen saved), creates the first admin
// from the environment if asked to, and prints a setup code when Ink still needs setting up.
func NewAuth(ctx context.Context, st Store, cfg config.Config) (*Auth, error) {
	a := &Auth{
		store:       st,
		cfg:         cfg,
		sessionLife: time.Duration(cfg.SessionDays) * 24 * time.Hour,
		// The 5th wrong password for a username, or the 20th from an address, makes the next try wait (docs/authentication.md)
		users: auth.NewLimiter(4, 30*time.Second, 15*time.Minute),
		ips:   auth.NewLimiter(19, 30*time.Second, 15*time.Minute),
		setup: auth.NewLimiter(10, time.Minute, time.Hour),
		flows: map[string]pendingFlow{},
	}
	for _, p := range cfg.TrustedProxies {
		prefix, err := netip.ParsePrefix(p)
		if err != nil {
			addr, err := netip.ParseAddr(p)
			if err != nil {
				return nil, fmt.Errorf("INK_TRUSTED_PROXIES: %w", err)
			}
			prefix = netip.PrefixFrom(addr, addr.BitLen())
		}
		a.proxies = append(a.proxies, prefix)
	}
	if err := a.load(ctx); err != nil {
		return nil, err
	}

	s := a.Settings()
	if s.Mode == "local" && cfg.Auth.AdminUsername != "" {
		n, err := st.CountUsers(ctx)
		if err != nil {
			return nil, err
		}
		if n == 0 {
			if err := a.createAdminFromEnv(ctx); err != nil {
				return nil, fmt.Errorf("INK_ADMIN_USERNAME: %w", err)
			}
		}
	}

	step, err := a.SetupStep(ctx)
	if err != nil {
		return nil, err
	}
	if step != "" {
		a.mu.Lock()
		a.setupCode = auth.NewSetupCode()
		code := a.setupCode
		a.mu.Unlock()
		slog.Warn("Ink is not set up yet: open it in a browser and enter this setup code", "code", code)
	}
	return a, nil
}

// load reads the settings from the environment or, failing that, from the database.
func (a *Auth) load(ctx context.Context) error {
	s := AuthSettings{Mode: a.cfg.Auth.Mode, Source: "env", PublicURL: a.cfg.PublicURL, OIDC: a.cfg.Auth.OIDC}
	if s.Mode == "" {
		s.Source = "setup"
		mode, _, err := a.store.Setting(ctx, SettingMode)
		if err != nil {
			return err
		}
		s.Mode = mode
		if s.PublicURL == "" {
			if s.PublicURL, _, err = a.store.Setting(ctx, SettingPublicURL); err != nil {
				return err
			}
		}
		if mode == "oidc" {
			raw, _, err := a.store.Setting(ctx, SettingOIDC)
			if err != nil {
				return err
			}
			if err := json.Unmarshal([]byte(raw), &s.OIDC); err != nil {
				return fmt.Errorf("the SSO settings saved by the setup screen can't be read (ink auth reset starts over): %w", err)
			}
		}
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	a.settings = s
	a.oidc = nil
	if s.Mode == "oidc" {
		a.oidc = auth.NewOIDC(s.OIDC, s.PublicURL+"/auth/oidc/callback")
	}
	return nil
}

func (a *Auth) Settings() AuthSettings {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.settings
}

func (a *Auth) OIDC() *auth.OIDC {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.oidc
}

// SetupStep is what the setup screen still has to do: "choose" how people sign in, create the first "admin", or
// nothing ("").
func (a *Auth) SetupStep(ctx context.Context) (string, error) {
	switch a.Settings().Mode {
	case "":
		return "choose", nil
	case "local":
		n, err := a.store.CountUsers(ctx)
		if err != nil {
			return "", err
		}
		if n == 0 {
			return "admin", nil
		}
	}
	return "", nil
}

func (a *Auth) createAdminFromEnv(ctx context.Context) error {
	name := strings.ToLower(a.cfg.Auth.AdminUsername)
	if err := auth.CheckPasswordRules(a.cfg.Auth.AdminPassword, name); err != nil {
		return fmt.Errorf("INK_ADMIN_PASSWORD: %w", err)
	}
	hash, err := auth.HashPassword(a.cfg.Auth.AdminPassword)
	if err != nil {
		return err
	}
	u, err := a.store.CreateUser(ctx, store.NewUser{ID: uuid.NewString(), Username: name, DisplayName: name, PasswordHash: &hash, IsAdmin: true})
	if err != nil {
		return err
	}
	slog.Info("created the first admin from the environment", "username", u.Username)
	return nil
}

// Run removes expired sessions, links and abandoned sign-ins every hour until ctx ends.
func (a *Auth) Run(ctx context.Context) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		if err := a.store.DeleteExpired(ctx); err != nil && ctx.Err() == nil {
			slog.Error("remove expired sessions", "err", err)
		}
		a.flowsMu.Lock()
		for state, f := range a.flows {
			if time.Since(f.created) > flowLife {
				delete(a.flows, state)
			}
		}
		a.flowsMu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// ---- Sessions and cookies ----

const (
	cookiePlain  = "ink_session"
	cookieSecure = "__Host-ink_session" // __Host- makes the browser refuse it without Secure, or for another domain
	cookieFlow   = "ink_sso_state"
	ctxUser      = "ink.user"
	ctxSession   = "ink.session"
)

// secureRequest says whether the browser reached Ink over https: the public address says so, the connection is TLS,
// or a trusted proxy says it was.
func (a *Auth) secureRequest(c *gin.Context) bool {
	if strings.HasPrefix(a.Settings().PublicURL, "https://") || c.Request.TLS != nil {
		return true
	}
	return a.fromTrustedProxy(c) && c.GetHeader("X-Forwarded-Proto") == "https"
}

// fromTrustedProxy says whether the connection comes from one of INK_TRUSTED_PROXIES.
func (a *Auth) fromTrustedProxy(c *gin.Context) bool {
	ip, err := netip.ParseAddr(c.RemoteIP())
	if err != nil {
		return false
	}
	for _, p := range a.proxies {
		if p.Contains(ip.Unmap()) {
			return true
		}
	}
	return false
}

func (a *Auth) sessionToken(c *gin.Context) string {
	for _, name := range []string{cookieSecure, cookiePlain} {
		if v, err := c.Cookie(name); err == nil && v != "" {
			return v
		}
	}
	return ""
}

func (a *Auth) setCookie(c *gin.Context, name, value, path string, maxAge int) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name: name, Value: value, Path: path, MaxAge: maxAge,
		HttpOnly: true, Secure: a.secureRequest(c), SameSite: http.SameSiteLaxMode,
	})
}

// startSession signs user in on this browser.
func (a *Auth) startSession(c *gin.Context, user store.User, idToken string) error {
	token, hash := auth.NewToken()
	life := min(sessionIdle, a.sessionLife)
	if err := a.store.CreateSession(c.Request.Context(), hash, user.ID, time.Now().Add(life), c.ClientIP(), c.Request.UserAgent(), idToken); err != nil {
		return err
	}
	name := cookiePlain
	if a.secureRequest(c) {
		name = cookieSecure
	}
	// The cookie lasts as long as a session can; the server ends it sooner when it goes unused
	a.setCookie(c, name, token, "/", int(a.sessionLife.Seconds()))
	return nil
}

func (a *Auth) clearSession(c *gin.Context) {
	for _, name := range []string{cookieSecure, cookiePlain} {
		if _, err := c.Cookie(name); err == nil {
			http.SetCookie(c.Writer, &http.Cookie{Name: name, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: name == cookieSecure, SameSite: http.SameSiteLaxMode})
		}
	}
}

// currentUser finds who is signed in on this request, moving the session's end forward now and then.
func (a *Auth) currentUser(c *gin.Context) (*store.User, []byte) {
	token := a.sessionToken(c)
	if token == "" {
		return nil, nil
	}
	hash := auth.HashToken(token)
	user, sess, err := a.store.SessionUser(c.Request.Context(), hash)
	if err != nil {
		if !errors.Is(err, store.ErrNotFound) {
			slog.Error("look up a session", "err", err)
		}
		return nil, nil
	}
	if time.Since(sess.LastSeenAt) > sessionTouch {
		end := time.Now().Add(sessionIdle)
		if limit := sess.CreatedAt.Add(a.sessionLife); limit.Before(end) {
			end = limit
		}
		if err := a.store.ExtendSession(c.Request.Context(), hash, end); err != nil {
			slog.Error("extend a session", "err", err)
		}
	}
	return &user, hash
}

// requireUser lets a request through only when someone is signed in.
func (a *Auth) requireUser(c *gin.Context) {
	user, hash := a.currentUser(c)
	if user == nil {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "sign in to continue"})
		return
	}
	c.Set(ctxUser, user)
	c.Set(ctxSession, hash)
	c.Next()
}

func requireAdmin(c *gin.Context) {
	if !userOf(c).IsAdmin {
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "only an admin can do that"})
		return
	}
	c.Next()
}

func userOf(c *gin.Context) *store.User {
	u, _ := c.Get(ctxUser)
	return u.(*store.User)
}

func sessionOf(c *gin.Context) []byte {
	h, _ := c.Get(ctxSession)
	return h.([]byte)
}

// ---- What the web app asks first ----

type sessionInfo struct {
	// State is "setup", "signedOut" or "signedIn".
	State     string      `json:"state"`
	SetupStep string      `json:"setupStep,omitempty"`
	Mode      string      `json:"mode"`
	User      *store.User `json:"user"`
	SSOLabel  string      `json:"ssoLabel,omitempty"`
}

func (a *Auth) info(c *gin.Context, user *store.User) (sessionInfo, error) {
	s := a.Settings()
	info := sessionInfo{Mode: s.Mode, User: user}
	if s.Mode == "oidc" {
		info.SSOLabel = s.OIDC.Label
	}
	step, err := a.SetupStep(c.Request.Context())
	if err != nil {
		return info, err
	}
	switch {
	case step != "":
		info.State, info.SetupStep, info.User = "setup", step, nil
	case user != nil:
		info.State = "signedIn"
	default:
		info.State = "signedOut"
	}
	return info, nil
}

func (a *Auth) session(c *gin.Context) {
	user, _ := a.currentUser(c)
	info, err := a.info(c, user)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, info)
}

// limited answers 429 when key has to wait, and says for how long.
func limited(c *gin.Context, wait time.Duration) bool {
	if wait <= 0 {
		return false
	}
	secs := int(wait.Round(time.Second).Seconds())
	c.Header("Retry-After", strconv.Itoa(max(secs, 1)))
	c.JSON(http.StatusTooManyRequests, gin.H{"error": fmt.Sprintf("Too many attempts. Try again in %s.", wait.Round(time.Second))})
	return true
}

// ---- Setup ----

// checkSetupCode answers for itself and returns false when the code is wrong or no setup is pending.
func (a *Auth) checkSetupCode(c *gin.Context, code string) bool {
	ipKey := "setup:" + c.ClientIP()
	if limited(c, max(a.ips.Wait(ipKey), a.setup.Wait("all"))) {
		return false
	}
	a.mu.RLock()
	want := a.setupCode
	a.mu.RUnlock()
	if want == "" {
		c.JSON(http.StatusConflict, gin.H{"error": "Ink is already set up"})
		return false
	}
	if auth.NormalizeSetupCode(code) != want {
		a.ips.Fail(ipKey)
		a.setup.Fail("all")
		slog.Warn("wrong setup code", "ip", c.ClientIP())
		c.JSON(http.StatusForbidden, gin.H{"error": "That isn't the setup code. Ink prints it in its log when it starts."})
		return false
	}
	return true
}

func (a *Auth) setupCheck(c *gin.Context) {
	var req struct {
		Code string `json:"code"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if a.checkSetupCode(c, req.Code) {
		c.Status(http.StatusNoContent)
	}
}

type oidcForm struct {
	Issuer       string `json:"issuer"`
	ClientID     string `json:"clientId"`
	ClientSecret string `json:"clientSecret"`
	Scopes       string `json:"scopes"`
	GroupsClaim  string `json:"groupsClaim"`
	AccessGroup  string `json:"accessGroup"`
	AdminGroup   string `json:"adminGroup"`
	Label        string `json:"label"`
}

func (f oidcForm) config() config.OIDC {
	o := config.OIDC{
		Issuer:       strings.TrimSpace(f.Issuer), // exactly as the provider names itself: Authentik's ends in a slash
		ClientID:     strings.TrimSpace(f.ClientID),
		ClientSecret: strings.TrimSpace(f.ClientSecret),
		Scopes:       strings.FieldsFunc(f.Scopes, func(r rune) bool { return r == ',' || unicode.IsSpace(r) }),
		GroupsClaim:  strings.TrimSpace(f.GroupsClaim),
		AccessGroup:  strings.TrimSpace(f.AccessGroup),
		AdminGroup:   strings.TrimSpace(f.AdminGroup),
		Label:        strings.TrimSpace(f.Label),
	}
	if len(o.Scopes) == 0 {
		o.Scopes = []string{"profile", "email"}
	}
	if o.GroupsClaim == "" {
		o.GroupsClaim = "groups"
	}
	if o.Label == "" {
		o.Label = "SSO"
	}
	return o
}

// setupTestOIDC checks that the provider answers at the issuer address, before the setup screen saves it.
func (a *Auth) setupTestOIDC(c *gin.Context) {
	var req struct {
		Code   string `json:"code"`
		Issuer string `json:"issuer"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if !a.checkSetupCode(c, req.Code) {
		return
	}
	issuer := oidcForm{Issuer: req.Issuer}.config().Issuer
	if !validHTTPURL(issuer) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "the issuer must be an http or https address"})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 15*time.Second)
	defer cancel()
	if _, err := auth.NewOIDC(config.OIDC{Issuer: issuer}, "").Discover(ctx); err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

type adminForm struct {
	Username    string `json:"username"`
	DisplayName string `json:"displayName"`
	Password    string `json:"password"`
}

// setup finishes the setup screen: it creates the first admin for local sign-in, or saves the SSO provider.
func (a *Auth) setupFinish(c *gin.Context) {
	var req struct {
		Code      string     `json:"code"`
		Mode      string     `json:"mode"`
		Admin     *adminForm `json:"admin"`
		OIDC      *oidcForm  `json:"oidc"`
		PublicURL string     `json:"publicUrl"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	a.setupMu.Lock()
	defer a.setupMu.Unlock()
	if !a.checkSetupCode(c, req.Code) {
		return
	}
	ctx := c.Request.Context()
	step, err := a.SetupStep(ctx)
	if err != nil {
		fail(c, err)
		return
	}
	mode := req.Mode
	if step == "admin" {
		mode = "local" // set by the environment; only the first admin is missing
	}

	switch mode {
	case "local":
		if req.Admin == nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "the first admin is missing"})
			return
		}
		user, err := a.createLocalUser(ctx, req.Admin.Username, req.Admin.DisplayName, req.Admin.Password, true)
		if err != nil {
			fail(c, err)
			return
		}
		if step == "choose" {
			if err := a.store.SetSettings(ctx, map[string]string{SettingMode: "local"}); err != nil {
				fail(c, err)
				return
			}
		}
		if err := a.finishSetup(ctx); err != nil {
			fail(c, err)
			return
		}
		slog.Info("set up with local sign-in", "admin", user.Username)
		if err := a.store.TouchLogin(ctx, user.ID); err != nil {
			fail(c, err)
			return
		}
		if err := a.startSession(c, user, ""); err != nil {
			fail(c, err)
			return
		}
		info, err := a.info(c, &user)
		if err != nil {
			fail(c, err)
			return
		}
		c.JSON(http.StatusOK, info)

	case "oidc":
		if step != "choose" || req.OIDC == nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "the SSO settings are missing"})
			return
		}
		o := req.OIDC.config()
		if !validHTTPURL(o.Issuer) || o.ClientID == "" || o.ClientSecret == "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "the issuer, client ID and client secret are all needed"})
			return
		}
		publicURL := a.cfg.PublicURL
		if publicURL == "" {
			publicURL = strings.TrimRight(strings.TrimSpace(req.PublicURL), "/")
			if !validHTTPURL(publicURL) || strings.Count(publicURL, "/") > 2 {
				c.JSON(http.StatusBadRequest, gin.H{"error": "Ink's address must be like https://ink.example.com, with no path"})
				return
			}
		}
		dctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		if _, err := auth.NewOIDC(o, "").Discover(dctx); err != nil {
			c.JSON(http.StatusBadGateway, gin.H{"error": err.Error()})
			return
		}
		raw, _ := json.Marshal(o)
		values := map[string]string{SettingMode: "oidc", SettingOIDC: string(raw)}
		if a.cfg.PublicURL == "" {
			values[SettingPublicURL] = publicURL
		}
		if err := a.store.SetSettings(ctx, values); err != nil {
			fail(c, err)
			return
		}
		if err := a.finishSetup(ctx); err != nil {
			fail(c, err)
			return
		}
		slog.Info("set up with SSO", "issuer", o.Issuer)
		c.JSON(http.StatusOK, gin.H{"state": "signedOut", "mode": "oidc", "loginUrl": "/auth/oidc/login"})

	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "choose local or oidc"})
	}
}

// finishSetup reloads the settings and retires the setup code.
func (a *Auth) finishSetup(ctx context.Context) error {
	if err := a.load(ctx); err != nil {
		return err
	}
	a.mu.Lock()
	a.setupCode = ""
	a.mu.Unlock()
	return nil
}

func validHTTPURL(s string) bool {
	u, err := url.Parse(s)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" && u.RawQuery == "" && u.Fragment == ""
}

// createLocalUser checks and creates an account with a password ("" for none yet).
func (a *Auth) createLocalUser(ctx context.Context, username, displayName, password string, admin bool) (store.User, error) {
	username = strings.ToLower(strings.TrimSpace(username))
	displayName = strings.TrimSpace(displayName)
	if displayName == "" {
		displayName = username
	}
	in := store.NewUser{ID: uuid.NewString(), Username: username, DisplayName: displayName, IsAdmin: admin}
	if password != "" {
		if err := auth.CheckPasswordRules(password, username); err != nil {
			return store.User{}, &store.Error{Kind: store.ErrInvalid, Msg: "Password: " + err.Error()}
		}
		hash, err := auth.HashPassword(password)
		if err != nil {
			return store.User{}, err
		}
		in.PasswordHash = &hash
	}
	return a.store.CreateUser(ctx, in)
}

// ---- Local sign-in ----

func (a *Auth) login(c *gin.Context) {
	if a.Settings().Mode != "local" {
		c.JSON(http.StatusConflict, gin.H{"error": "Ink signs people in with SSO"})
		return
	}
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	username := strings.ToLower(strings.TrimSpace(req.Username))
	userKey, ipKey := "user:"+username, "login:"+c.ClientIP()
	if limited(c, max(a.users.Wait(userKey), a.ips.Wait(ipKey))) {
		return
	}

	ctx := c.Request.Context()
	user, hash, err := a.store.UserCredentials(ctx, username)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		fail(c, err)
		return
	}
	ok := false
	if hash == "" {
		auth.CheckNoPassword(req.Password)
	} else {
		ok = auth.CheckPassword(hash, req.Password)
	}
	if !ok {
		a.users.Fail(userKey)
		a.ips.Fail(ipKey)
		slog.Warn("sign-in failed", "username", username, "ip", c.ClientIP())
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Wrong username or password"})
		return
	}
	a.users.Succeed(userKey)
	if user.Disabled {
		c.JSON(http.StatusForbidden, gin.H{"error": "This account is disabled. Ask an admin."})
		return
	}
	if err := a.store.TouchLogin(ctx, user.ID); err != nil {
		fail(c, err)
		return
	}
	if err := a.startSession(c, user, ""); err != nil {
		fail(c, err)
		return
	}
	slog.Info("signed in", "username", user.Username, "ip", c.ClientIP())
	info, err := a.info(c, &user)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, info)
}

func (a *Auth) logout(c *gin.Context) {
	var idToken string
	if token := a.sessionToken(c); token != "" {
		var err error
		if idToken, err = a.store.DeleteSession(c.Request.Context(), auth.HashToken(token)); err != nil {
			fail(c, err)
			return
		}
	}
	a.clearSession(c)
	res := gin.H{}
	if o := a.OIDC(); o != nil {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 5*time.Second)
		defer cancel()
		if u := o.LogoutURL(ctx, idToken, a.Settings().PublicURL+"/signed-out"); u != "" {
			res["redirect"] = u
		}
	}
	c.JSON(http.StatusOK, res)
}

// ---- Links to set a password ----

func (a *Auth) passwordLink(c *gin.Context) {
	var req struct {
		Token string `json:"token"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Token == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	ipKey := "link:" + c.ClientIP()
	if limited(c, a.ips.Wait(ipKey)) {
		return
	}
	user, err := a.store.PasswordLinkUser(c.Request.Context(), auth.HashToken(req.Token))
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			a.ips.Fail(ipKey)
			c.JSON(http.StatusNotFound, gin.H{"error": "This link has expired or was already used. Ask an admin for a new one."})
			return
		}
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"username": user.Username, "displayName": user.DisplayName})
}

func (a *Auth) usePasswordLink(c *gin.Context) {
	var req struct {
		Token    string `json:"token"`
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Token == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	ipKey := "link:" + c.ClientIP()
	if limited(c, a.ips.Wait(ipKey)) {
		return
	}
	ctx := c.Request.Context()
	hash := auth.HashToken(req.Token)
	target, err := a.store.PasswordLinkUser(ctx, hash)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			a.ips.Fail(ipKey)
			c.JSON(http.StatusNotFound, gin.H{"error": "This link has expired or was already used. Ask an admin for a new one."})
			return
		}
		fail(c, err)
		return
	}
	if err := auth.CheckPasswordRules(req.Password, target.Username); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Password: " + err.Error()})
		return
	}
	pw, err := auth.HashPassword(req.Password)
	if err != nil {
		fail(c, err)
		return
	}
	user, err := a.store.UsePasswordLink(ctx, hash, pw)
	if err != nil {
		fail(c, err)
		return
	}
	if err := a.store.TouchLogin(ctx, user.ID); err != nil {
		fail(c, err)
		return
	}
	if err := a.startSession(c, user, ""); err != nil {
		fail(c, err)
		return
	}
	info, err := a.info(c, &user)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, info)
}

// newPasswordLink makes a link for user to set their password, at Ink's public address or the one this request
// came to. The token is in the fragment (#), which browsers never send to a server, so it stays out of logs.
func (a *Auth) newPasswordLink(c *gin.Context, user store.User) (string, error) {
	token, hash := auth.NewToken()
	if err := a.store.CreatePasswordLink(c.Request.Context(), user.ID, hash, time.Now().Add(passwordLinkLife)); err != nil {
		return "", err
	}
	return a.origin(c) + "/welcome#" + token, nil
}

// origin is the scheme and host people reach Ink at.
func (a *Auth) origin(c *gin.Context) string {
	if u := a.Settings().PublicURL; u != "" {
		return u
	}
	scheme := "http"
	if a.secureRequest(c) {
		scheme = "https"
	}
	return scheme + "://" + c.Request.Host
}

// ---- Your own account ----

func (a *Auth) me(c *gin.Context) { c.JSON(http.StatusOK, userOf(c)) }

func (a *Auth) updateMe(c *gin.Context) {
	var req struct {
		DisplayName *string `json:"displayName"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if req.DisplayName != nil {
		name := strings.TrimSpace(*req.DisplayName)
		if name == "" || len(name) > 100 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "a name has 1 to 100 characters"})
			return
		}
		req.DisplayName = &name
	}
	u, err := a.store.UpdateUser(c.Request.Context(), userOf(c).ID, store.UserPatch{DisplayName: req.DisplayName})
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, u)
}

func (a *Auth) changePassword(c *gin.Context) {
	var req struct {
		Current  string `json:"current"`
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	me := userOf(c)
	if a.Settings().Mode != "local" {
		c.JSON(http.StatusConflict, gin.H{"error": "your password is managed by your SSO provider"})
		return
	}
	userKey := "user:" + me.Username
	if limited(c, a.users.Wait(userKey)) {
		return
	}
	ctx := c.Request.Context()
	_, hash, err := a.store.UserCredentials(ctx, me.Username)
	if err != nil {
		fail(c, err)
		return
	}
	if hash == "" || !auth.CheckPassword(hash, req.Current) {
		a.users.Fail(userKey)
		c.JSON(http.StatusForbidden, gin.H{"error": "Your current password is wrong"})
		return
	}
	if err := auth.CheckPasswordRules(req.Password, me.Username); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "New password: " + err.Error()})
		return
	}
	pw, err := auth.HashPassword(req.Password)
	if err != nil {
		fail(c, err)
		return
	}
	// This browser stays signed in; every other one is signed out
	if err := a.store.SetPassword(ctx, me.ID, pw, sessionOf(c)); err != nil {
		fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func (a *Auth) signOutOthers(c *gin.Context) {
	if err := a.store.DeleteSessions(c.Request.Context(), userOf(c).ID, sessionOf(c)); err != nil {
		fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// ---- Admin: people ----

func (a *Auth) listUsers(c *gin.Context) {
	users, err := a.store.Users(c.Request.Context())
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, users)
}

func (a *Auth) createUser(c *gin.Context) {
	if a.Settings().Mode != "local" {
		c.JSON(http.StatusConflict, gin.H{"error": "With SSO, people get an account by signing in through the provider"})
		return
	}
	var req struct {
		Username    string `json:"username"`
		DisplayName string `json:"displayName"`
		IsAdmin     bool   `json:"isAdmin"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	user, err := a.createLocalUser(c.Request.Context(), req.Username, req.DisplayName, "", req.IsAdmin)
	if err != nil {
		fail(c, err)
		return
	}
	link, err := a.newPasswordLink(c, user)
	if err != nil {
		fail(c, err)
		return
	}
	slog.Info("account created", "username", user.Username, "by", userOf(c).Username)
	c.JSON(http.StatusCreated, gin.H{"user": user, "link": link, "expiresInHours": int(passwordLinkLife.Hours())})
}

func (a *Auth) updateUser(c *gin.Context) {
	var req struct {
		IsAdmin  *bool `json:"isAdmin"`
		Disabled *bool `json:"disabled"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	id := c.Param("id")
	if id == userOf(c).ID && (req.IsAdmin != nil || req.Disabled != nil) {
		c.JSON(http.StatusConflict, gin.H{"error": "You can't change your own admin rights or disable yourself. Ask another admin."})
		return
	}
	if s := a.Settings(); req.IsAdmin != nil && s.Mode == "oidc" && s.OIDC.AdminGroup != "" {
		c.JSON(http.StatusConflict, gin.H{"error": "Admin rights come from the " + s.OIDC.AdminGroup + " group at your SSO provider"})
		return
	}
	u, err := a.store.UpdateUser(c.Request.Context(), id, store.UserPatch{IsAdmin: req.IsAdmin, Disabled: req.Disabled})
	if err != nil {
		fail(c, err)
		return
	}
	slog.Info("account changed", "username", u.Username, "admin", u.IsAdmin, "disabled", u.Disabled, "by", userOf(c).Username)
	if u.Disabled {
		a.hub.Kick("", u.ID)
	}
	c.JSON(http.StatusOK, u)
}

func (a *Auth) resetLink(c *gin.Context) {
	if a.Settings().Mode != "local" {
		c.JSON(http.StatusConflict, gin.H{"error": "Passwords are managed by your SSO provider"})
		return
	}
	user, err := a.store.User(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	link, err := a.newPasswordLink(c, user)
	if err != nil {
		fail(c, err)
		return
	}
	slog.Info("password link created", "username", user.Username, "by", userOf(c).Username)
	c.JSON(http.StatusOK, gin.H{"link": link, "expiresInHours": int(passwordLinkLife.Hours())})
}

func (a *Auth) deleteUser(c *gin.Context) {
	id := c.Param("id")
	if id == userOf(c).ID {
		c.JSON(http.StatusConflict, gin.H{"error": "You can't delete your own account. Ask another admin."})
		return
	}
	if err := a.store.DeleteUser(c.Request.Context(), id); err != nil {
		fail(c, err)
		return
	}
	slog.Info("account deleted", "id", id, "by", userOf(c).Username)
	a.hub.Kick("", id)
	c.Status(http.StatusNoContent)
}

// authInfo shows the admin how sign-in is set up. The client secret never leaves the server.
func (a *Auth) authInfo(c *gin.Context) {
	s := a.Settings()
	res := gin.H{"mode": s.Mode, "source": s.Source, "publicUrl": s.PublicURL}
	if s.Mode == "oidc" {
		res["oidc"] = gin.H{
			"issuer": s.OIDC.Issuer, "clientId": s.OIDC.ClientID, "scopes": s.OIDC.Scopes, "groupsClaim": s.OIDC.GroupsClaim,
			"accessGroup": s.OIDC.AccessGroup, "adminGroup": s.OIDC.AdminGroup, "label": s.OIDC.Label,
			"redirectUrl": s.PublicURL + "/auth/oidc/callback",
		}
	}
	c.JSON(http.StatusOK, res)
}

// ---- SSO ----

// safeNext keeps a redirect after sign-in inside Ink.
func safeNext(next string) string {
	if !strings.HasPrefix(next, "/") || strings.HasPrefix(next, "//") || strings.HasPrefix(next, "/\\") || strings.ContainsAny(next, "\r\n") {
		return "/"
	}
	return next
}

func signedOut(reason string) string { return "/signed-out?reason=" + url.QueryEscape(reason) }

// ssoLogin sends the browser to the provider.
func (a *Auth) ssoLogin(c *gin.Context) {
	o := a.OIDC()
	if o == nil {
		c.Redirect(http.StatusFound, "/")
		return
	}
	if limited(c, a.ips.Wait("sso:"+c.ClientIP())) {
		return
	}
	flow := auth.NewFlow()
	ctx, cancel := context.WithTimeout(c.Request.Context(), 15*time.Second)
	defer cancel()
	target, err := o.AuthURL(ctx, flow)
	if err != nil {
		slog.Error("SSO sign-in", "err", err)
		c.Redirect(http.StatusFound, signedOut("unavailable"))
		return
	}
	a.flowsMu.Lock()
	if len(a.flows) >= maxFlows {
		for state, f := range a.flows {
			if time.Since(f.created) > flowLife {
				delete(a.flows, state)
			}
		}
	}
	full := len(a.flows) >= maxFlows
	if !full {
		a.flows[flow.State] = pendingFlow{flow: flow, next: safeNext(c.Query("next")), created: time.Now()}
	}
	a.flowsMu.Unlock()
	if full {
		// Someone is opening sign-ins without finishing them; the ones under way are kept
		slog.Warn("too many SSO sign-ins under way", "ip", c.ClientIP())
		c.Redirect(http.StatusFound, signedOut("unavailable"))
		return
	}
	// Ties the sign-in to this browser: a callback link sent to someone else does not sign them in
	a.setCookie(c, cookieFlow, flow.State, "/auth/oidc", int(flowLife.Seconds()))
	c.Header("Cache-Control", "no-store")
	c.Redirect(http.StatusFound, target)
}

// ssoCallback is where the provider sends the browser back.
func (a *Auth) ssoCallback(c *gin.Context) {
	o := a.OIDC()
	if o == nil {
		c.Redirect(http.StatusFound, "/")
		return
	}
	http.SetCookie(c.Writer, &http.Cookie{Name: cookieFlow, Value: "", Path: "/auth/oidc", MaxAge: -1, HttpOnly: true, Secure: a.secureRequest(c), SameSite: http.SameSiteLaxMode})

	if e := c.Query("error"); e != "" {
		slog.Warn("the SSO provider refused the sign-in", "error", e, "description", c.Query("error_description"))
		c.Redirect(http.StatusFound, signedOut("denied"))
		return
	}
	state := c.Query("state")
	cookie, _ := c.Cookie(cookieFlow)
	a.flowsMu.Lock()
	pending, found := a.flows[state]
	delete(a.flows, state)
	a.flowsMu.Unlock()
	if state == "" || cookie != state || !found || time.Since(pending.created) > flowLife {
		a.ips.Fail("sso:" + c.ClientIP())
		c.Redirect(http.StatusFound, signedOut("expired"))
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 20*time.Second)
	defer cancel()
	id, idToken, err := o.Exchange(ctx, pending.flow, c.Query("code"))
	if errors.Is(err, auth.ErrNotAllowed) {
		slog.Warn("SSO sign-in outside the access group", "username", id.Username, "subject", id.Subject)
		c.Redirect(http.StatusFound, signedOut("denied"))
		return
	}
	if err != nil {
		slog.Error("SSO sign-in", "err", err)
		c.Redirect(http.StatusFound, signedOut("failed"))
		return
	}

	user, err := a.ssoUser(ctx, o, id)
	if err != nil {
		slog.Error("SSO sign-in", "err", err)
		c.Redirect(http.StatusFound, signedOut("failed"))
		return
	}
	if user.Disabled {
		c.Redirect(http.StatusFound, signedOut("disabled"))
		return
	}
	if err := a.startSession(c, user, idToken); err != nil {
		slog.Error("SSO sign-in", "err", err)
		c.Redirect(http.StatusFound, signedOut("failed"))
		return
	}
	slog.Info("signed in with SSO", "username", user.Username, "ip", c.ClientIP())
	c.Redirect(http.StatusFound, pending.next)
}

// ssoUser finds the account for an identity, or creates it the first time. Admin rights follow the provider's admin
// group; without one, the first person to sign in becomes the admin.
func (a *Auth) ssoUser(ctx context.Context, o *auth.OIDC, id auth.Identity) (store.User, error) {
	var isAdmin *bool
	if admin, ok := o.IsAdmin(id); ok {
		isAdmin = &admin
	}
	user, err := a.store.UserByOIDC(ctx, id.Issuer, id.Subject)
	if err == nil {
		return a.store.SyncSSOUser(ctx, user.ID, id.Name, id.Email, isAdmin)
	}
	if !errors.Is(err, store.ErrNotFound) {
		return store.User{}, err
	}

	admin := false
	if isAdmin != nil {
		admin = *isAdmin
	} else {
		n, err := a.store.CountUsers(ctx)
		if err != nil {
			return store.User{}, err
		}
		admin = n == 0
	}
	username, err := a.store.FreeUsername(ctx, usernameFrom(id))
	if err != nil {
		return store.User{}, err
	}
	name := id.Name
	if name == "" {
		name = username
	}
	issuer, subject := id.Issuer, id.Subject
	user, err = a.store.CreateUser(ctx, store.NewUser{
		ID: uuid.NewString(), Username: username, DisplayName: truncateRunes(name, 100), Email: truncateRunes(id.Email, 320),
		OIDCIssuer: &issuer, OIDCSubject: &subject, IsAdmin: admin,
	})
	if err != nil {
		return store.User{}, err
	}
	slog.Info("account created by SSO", "username", user.Username, "admin", user.IsAdmin)
	return a.store.SyncSSOUser(ctx, user.ID, "", "", nil)
}

// usernameFrom makes a valid username out of what the provider calls someone.
func usernameFrom(id auth.Identity) string {
	for _, candidate := range []string{id.Username, strings.Split(id.Email, "@")[0], id.Name} {
		var b strings.Builder
		for _, r := range strings.ToLower(candidate) {
			switch {
			case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '.', r == '_', r == '-':
				b.WriteRune(r)
			case unicode.IsSpace(r):
				b.WriteRune('-')
			}
		}
		name := strings.Trim(b.String(), "._-")
		if len(name) > 34 { // room for a -2 suffix
			name = strings.Trim(name[:34], "._-")
		}
		if name != "" {
			return name
		}
	}
	return "user"
}

func truncateRunes(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}
