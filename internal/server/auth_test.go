package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/google/uuid"

	"github.com/Thrashy190/ink/internal/auth"
	"github.com/Thrashy190/ink/internal/auth/authtest"
	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/live"
	"github.com/Thrashy190/ink/internal/store"
	"github.com/Thrashy190/ink/internal/store/storetest"
)

// ink is a running Ink over a real database, and a browser with its own cookies.
type ink struct {
	t    *testing.T
	srv  *httptest.Server
	st   *store.Store
	auth *Auth
	web  *http.Client
}

func startInk(t *testing.T, cfg config.Config) *ink {
	t.Helper()
	st := storetest.Open(t)
	srv := httptest.NewServer(nil)
	t.Cleanup(srv.Close)
	if cfg.SessionDays == 0 {
		cfg.SessionDays = 30
	}
	if cfg.Auth.Mode == "oidc" && cfg.PublicURL == "" {
		cfg.PublicURL = srv.URL
	}
	a, err := NewAuth(context.Background(), st, cfg)
	if err != nil {
		t.Fatal(err)
	}
	srv.Config.Handler = NewRouter(st, a, live.NewHub(st), testFiles(t), fstest.MapFS{"index.html": {Data: []byte("<title>Ink</title>")}})
	return &ink{t: t, srv: srv, st: st, auth: a, web: newBrowser(t)}
}

// newBrowser is a client with its own cookies that does not follow redirects, so tests can look at each one.
func newBrowser(t *testing.T) *http.Client {
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	return &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

// call sends a JSON request and decodes the answer into out, when given.
func (k *ink) call(c *http.Client, method, path string, body any, out any) int {
	k.t.Helper()
	var r *strings.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = strings.NewReader(string(b))
	} else {
		r = strings.NewReader("")
	}
	req, _ := http.NewRequest(method, k.srv.URL+path, r)
	req.Header.Set("Content-Type", "application/json")
	res, err := c.Do(req)
	if err != nil {
		k.t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil {
		_ = json.NewDecoder(res.Body).Decode(out)
	}
	return res.StatusCode
}

func (k *ink) addUser(username, password string, admin bool) store.User {
	k.t.Helper()
	var hash *string
	if password != "" {
		h, err := auth.HashPassword(password)
		if err != nil {
			k.t.Fatal(err)
		}
		hash = &h
	}
	u, err := k.st.CreateUser(context.Background(), store.NewUser{ID: uuid.NewString(), Username: username, DisplayName: username, PasswordHash: hash, IsAdmin: admin})
	if err != nil {
		k.t.Fatal(err)
	}
	return u
}

func (k *ink) login(c *http.Client, username, password string) int {
	return k.call(c, "POST", "/api/login", map[string]string{"username": username, "password": password}, nil)
}

func TestSetupWithLocalSignIn(t *testing.T) {
	k := startInk(t, config.Config{})
	var info sessionInfo
	k.call(k.web, "GET", "/api/session", nil, &info)
	if info.State != "setup" || info.SetupStep != "choose" {
		t.Fatalf("a new Ink: %+v, want the setup screen", info)
	}
	if code := k.call(k.web, "GET", "/api/vaults", nil, nil); code != http.StatusUnauthorized {
		t.Errorf("notes before setup: status %d, want 401", code)
	}

	admin := map[string]string{"username": "Ada", "displayName": "Ada Lovelace", "password": "analytical engine"}
	if code := k.call(k.web, "POST", "/api/setup", map[string]any{"code": "AAAA-BBBB-CCCC", "mode": "local", "admin": admin}, nil); code != http.StatusForbidden {
		t.Errorf("a wrong setup code: status %d, want 403", code)
	}
	code := strings.ToLower(strings.ReplaceAll(k.auth.setupCode, "-", ""))
	if status := k.call(k.web, "POST", "/api/setup", map[string]any{"code": code, "mode": "local", "admin": admin}, &info); status != http.StatusOK {
		t.Fatalf("setup: status %d", status)
	}
	if info.State != "signedIn" || info.User == nil || info.User.Username != "ada" || !info.User.IsAdmin {
		t.Fatalf("after setup: %+v, want ada signed in as admin", info)
	}
	var vaults []store.Vault
	if status := k.call(k.web, "GET", "/api/vaults", nil, &vaults); status != http.StatusOK || len(vaults) != 1 || vaults[0].Role != store.RoleOwner {
		t.Errorf("vaults after setup: status %d, %+v; want the admin's own vault", status, vaults)
	}
	if status := k.call(newBrowser(t), "POST", "/api/setup", map[string]any{"code": code, "mode": "local", "admin": admin}, nil); status != http.StatusConflict {
		t.Errorf("setting up twice: status %d, want 409", status)
	}
}

func TestFirstAdminFromEnvironment(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local", AdminUsername: "Root", AdminPassword: "a long admin password"}})
	if k.auth.setupCode != "" {
		t.Error("a setup code with the first admin set in the environment")
	}
	if status := k.login(k.web, "root", "a long admin password"); status != http.StatusOK {
		t.Errorf("the admin from the environment can't sign in: status %d", status)
	}
}

func TestSignInAndOut(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}})
	k.addUser("ada", "correct horse battery", true)

	if status := k.login(k.web, "ada", "wrong password!"); status != http.StatusUnauthorized {
		t.Errorf("a wrong password: status %d", status)
	}
	if status := k.login(k.web, "nobody", "correct horse battery"); status != http.StatusUnauthorized {
		t.Errorf("an unknown username: status %d", status)
	}
	if status := k.login(k.web, "ADA", "correct horse battery"); status != http.StatusOK {
		t.Fatalf("the right password, typed username in capitals: status %d", status)
	}
	var me store.User
	if status := k.call(k.web, "GET", "/api/me", nil, &me); status != http.StatusOK || me.Username != "ada" {
		t.Fatalf("me: status %d, %+v", status, me)
	}
	var out map[string]string
	k.call(k.web, "POST", "/api/logout", nil, &out)
	if status := k.call(k.web, "GET", "/api/me", nil, nil); status != http.StatusUnauthorized {
		t.Errorf("after signing out: status %d", status)
	}
}

// After 5 wrong passwords for a username, the next try waits, even with the right password (docs/authentication.md).
func TestGuessingIsSlowedDown(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}})
	k.addUser("ada", "correct horse battery", true)
	for i := range 5 {
		if status := k.login(k.web, "ada", "guess"); status != http.StatusUnauthorized {
			t.Fatalf("guess %d: status %d", i+1, status)
		}
	}
	if status := k.login(k.web, "ada", "correct horse battery"); status != http.StatusTooManyRequests {
		t.Errorf("after 5 wrong guesses: status %d, want 429", status)
	}
}

// Another site cannot make a signed-in browser change anything.
func TestCrossSiteRequestsAreRefused(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}})
	k.addUser("ada", "correct horse battery", true)
	k.login(k.web, "ada", "correct horse battery")

	req, _ := http.NewRequest("POST", k.srv.URL+"/api/vaults", strings.NewReader(`{"name":"forged"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	req.Header.Set("Origin", "https://evil.example")
	res, err := k.web.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusForbidden {
		t.Errorf("a cross-site POST: status %d, want 403", res.StatusCode)
	}
}

func TestAdminManagesPeople(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}})
	ada := k.addUser("ada", "correct horse battery", true)
	k.addUser("grace", "compiler compiler", false)
	k.login(k.web, "ada", "correct horse battery")

	grace := newBrowser(t)
	k.login(grace, "grace", "compiler compiler")
	if status := k.call(grace, "GET", "/api/admin/users", nil, nil); status != http.StatusForbidden {
		t.Errorf("someone who is not an admin listed the accounts: status %d", status)
	}

	var created struct {
		User store.User `json:"user"`
		Link string     `json:"link"`
	}
	if status := k.call(k.web, "POST", "/api/admin/users", map[string]any{"username": "linus", "displayName": "Linus"}, &created); status != http.StatusCreated {
		t.Fatalf("create an account: status %d", status)
	}
	if created.User.HasPassword || !strings.Contains(created.Link, "/welcome#") {
		t.Fatalf("created %+v with link %q", created.User, created.Link)
	}
	token := created.Link[strings.Index(created.Link, "#")+1:]

	linus := newBrowser(t)
	var who map[string]string
	if status := k.call(linus, "POST", "/api/password-link", map[string]string{"token": token}, &who); status != http.StatusOK || who["username"] != "linus" {
		t.Errorf("open the link: status %d, %v", status, who)
	}
	if status := k.call(linus, "POST", "/api/password-link/use", map[string]string{"token": token, "password": "short"}, nil); status != http.StatusBadRequest {
		t.Errorf("a short password through the link: status %d", status)
	}
	if status := k.call(linus, "POST", "/api/password-link/use", map[string]string{"token": token, "password": "a kernel of truth"}, nil); status != http.StatusOK {
		t.Fatalf("set a password through the link: status %d", status)
	}
	if status := k.call(linus, "GET", "/api/me", nil, nil); status != http.StatusOK {
		t.Errorf("signed in after setting the password: status %d", status)
	}
	if status := k.call(newBrowser(t), "POST", "/api/password-link/use", map[string]string{"token": token, "password": "another password"}, nil); status != http.StatusNotFound {
		t.Errorf("a link used twice: status %d", status)
	}

	if status := k.call(k.web, "PATCH", "/api/admin/users/"+ada.ID, map[string]any{"isAdmin": false}, nil); status != http.StatusConflict {
		t.Errorf("an admin removing their own rights: status %d", status)
	}
	if status := k.call(k.web, "PATCH", "/api/admin/users/"+created.User.ID, map[string]any{"disabled": true}, nil); status != http.StatusOK {
		t.Fatalf("disable linus: status %d", status)
	}
	if status := k.call(linus, "GET", "/api/me", nil, nil); status != http.StatusUnauthorized {
		t.Errorf("a disabled account is still signed in: status %d", status)
	}
}

func TestChangePasswordSignsOutOtherBrowsers(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}})
	k.addUser("ada", "correct horse battery", true)
	k.login(k.web, "ada", "correct horse battery")
	phone := newBrowser(t)
	k.login(phone, "ada", "correct horse battery")

	if status := k.call(k.web, "POST", "/api/me/password", map[string]string{"current": "wrong", "password": "a brand new password"}, nil); status != http.StatusForbidden {
		t.Errorf("a wrong current password: status %d", status)
	}
	if status := k.call(k.web, "POST", "/api/me/password", map[string]string{"current": "correct horse battery", "password": "a brand new password"}, nil); status != http.StatusNoContent {
		t.Fatalf("change password: status %d", status)
	}
	if status := k.call(k.web, "GET", "/api/me", nil, nil); status != http.StatusOK {
		t.Errorf("the browser that changed the password was signed out: status %d", status)
	}
	if status := k.call(phone, "GET", "/api/me", nil, nil); status != http.StatusUnauthorized {
		t.Errorf("another browser stayed signed in: status %d", status)
	}
}

// ssoSignIn opens Ink in browser c and follows the redirects through the fake provider, as a browser would. It returns
// where Ink sent the browser in the end.
func (k *ink) ssoSignIn(c *http.Client, path string) string {
	k.t.Helper()
	next := k.srv.URL + path
	for range 6 {
		res, err := c.Get(next)
		if err != nil {
			k.t.Fatal(err)
		}
		res.Body.Close()
		loc := res.Header.Get("Location")
		if loc == "" {
			return next
		}
		u, _ := url.Parse(next)
		target, _ := u.Parse(loc)
		next = target.String()
		if !strings.HasPrefix(next, k.srv.URL+"/auth/") && strings.HasPrefix(next, k.srv.URL) {
			return strings.TrimPrefix(next, k.srv.URL)
		}
	}
	k.t.Fatal("too many redirects")
	return ""
}

func ssoConfig(idp *authtest.IdP) config.Config {
	return config.Config{Auth: config.Auth{Mode: "oidc", OIDC: config.OIDC{
		Issuer: idp.Issuer, ClientID: authtest.ClientID, ClientSecret: authtest.ClientSecret,
		Scopes: []string{"profile", "email"}, GroupsClaim: "groups", AccessGroup: "ink", AdminGroup: "ink-admins", Label: "Test SSO",
	}}}
}

func TestSSO(t *testing.T) {
	idp := authtest.New(t)
	k := startInk(t, ssoConfig(idp))
	if k.auth.setupCode != "" {
		t.Error("a setup code with SSO set in the environment")
	}

	idp.User = authtest.User{Subject: "s-ada", Username: "Ada.L", Name: "Ada Lovelace", Email: "ada@example.com", Groups: []string{"ink", "ink-admins"}}
	if end := k.ssoSignIn(k.web, "/notes?x=1"); end != "/notes?x=1" {
		t.Fatalf("opening Ink sent the browser to %q, want back to /notes?x=1 signed in", end)
	}
	var me store.User
	if status := k.call(k.web, "GET", "/api/me", nil, &me); status != http.StatusOK {
		t.Fatalf("me after SSO: status %d", status)
	}
	if me.Username != "ada.l" || me.DisplayName != "Ada Lovelace" || me.Email != "ada@example.com" || !me.IsAdmin || !me.SSO {
		t.Errorf("account from SSO: %+v", me)
	}

	// Signing in again finds the same account and follows the admin group
	idp.User.Groups = []string{"ink"}
	again := newBrowser(t)
	k.ssoSignIn(again, "/")
	k.call(again, "GET", "/api/me", nil, &me)
	if me.Username != "ada.l" || me.IsAdmin {
		t.Errorf("ada after leaving the admin group: %+v", me)
	}

	// Someone outside the access group is turned away
	idp.User = authtest.User{Subject: "s-eve", Username: "eve", Groups: []string{"staff"}}
	if end := k.ssoSignIn(newBrowser(t), "/"); end != "/signed-out?reason=denied" {
		t.Errorf("someone outside the access group ended at %q", end)
	}

	// Local sign-in is off with SSO
	if status := k.login(newBrowser(t), "ada.l", "anything at all"); status != http.StatusConflict {
		t.Errorf("password sign-in with SSO: status %d", status)
	}

	// Signing out ends the session at the provider too
	var out map[string]string
	k.call(k.web, "POST", "/api/logout", nil, &out)
	if !strings.HasPrefix(out["redirect"], idp.URL+"/logout?") || !strings.Contains(out["redirect"], url.QueryEscape(k.srv.URL+"/signed-out")) {
		t.Errorf("sign-out redirect %q", out["redirect"])
	}
}

// A callback that did not start in this browser signs nobody in.
func TestSSOCallbackNeedsTheSameBrowser(t *testing.T) {
	idp := authtest.New(t)
	k := startInk(t, ssoConfig(idp))
	idp.User = authtest.User{Subject: "s-1", Username: "ada", Groups: []string{"ink"}}

	starter := newBrowser(t)
	res, err := starter.Get(k.srv.URL + "/auth/oidc/login")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	res, err = starter.Get(res.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	callback := res.Header.Get("Location")

	victim := newBrowser(t)
	res, err = victim.Get(callback)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if loc := res.Header.Get("Location"); loc != "/signed-out?reason=expired" {
		t.Errorf("a callback opened in another browser went to %q", loc)
	}
	if status := k.call(victim, "GET", "/api/me", nil, nil); status != http.StatusUnauthorized {
		t.Error("the other browser was signed in")
	}
}

func TestSetupWithSSO(t *testing.T) {
	idp := authtest.New(t)
	k := startInk(t, config.Config{})
	code := k.auth.setupCode
	form := map[string]string{"issuer": idp.Issuer, "clientId": authtest.ClientID, "clientSecret": authtest.ClientSecret, "accessGroup": "ink", "adminGroup": "ink-admins"}

	if status := k.call(k.web, "POST", "/api/setup/test-oidc", map[string]string{"code": code, "issuer": idp.Issuer}, nil); status != http.StatusOK {
		t.Errorf("test the provider: status %d", status)
	}
	if status := k.call(k.web, "POST", "/api/setup", map[string]any{"code": code, "mode": "oidc", "oidc": form, "publicUrl": k.srv.URL + "/"}, nil); status != http.StatusOK {
		t.Fatalf("set up SSO: status %d", status)
	}
	if s := k.auth.Settings(); s.Mode != "oidc" || s.Source != "setup" || s.PublicURL != k.srv.URL || s.OIDC.GroupsClaim != "groups" {
		t.Errorf("settings after setup: %+v", s)
	}
	idp.User = authtest.User{Subject: "s-1", Username: "ada", Groups: []string{"ink", "ink-admins"}}
	if end := k.ssoSignIn(k.web, "/"); end != "/" {
		t.Errorf("first SSO sign-in after setup ended at %q", end)
	}

	// The settings survive a restart: a new Auth reads them back from the database
	again, err := NewAuth(context.Background(), k.st, config.Config{SessionDays: 30})
	if err != nil {
		t.Fatal(err)
	}
	if s := again.Settings(); s.Mode != "oidc" || s.OIDC.ClientSecret != authtest.ClientSecret {
		t.Errorf("settings after a restart: %+v", s)
	}
}

func TestSafeNext(t *testing.T) {
	for in, want := range map[string]string{"/notes": "/notes", "//evil.example": "/", "/\\evil.example": "/", "https://evil.example": "/", "": "/", "/a\r\nSet-Cookie: x": "/"} {
		if got := safeNext(in); got != want {
			t.Errorf("safeNext(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestUsernameFromSSO(t *testing.T) {
	for _, c := range []struct {
		id   auth.Identity
		want string
	}{
		{auth.Identity{Username: "Ada.Lovelace"}, "ada.lovelace"},
		{auth.Identity{Username: "José Pérez"}, "jos-prez"},
		{auth.Identity{Email: "grace@navy.mil"}, "grace"},
		{auth.Identity{Name: "---"}, "user"},
	} {
		if got := usernameFrom(c.id); got != c.want {
			t.Errorf("usernameFrom(%+v) = %q, want %q", c.id, got, c.want)
		}
	}
}
