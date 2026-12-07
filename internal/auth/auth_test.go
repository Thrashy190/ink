package auth

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/Thrashy190/ink/internal/auth/authtest"
	"github.com/Thrashy190/ink/internal/config"
)

func TestPasswordHash(t *testing.T) {
	hash, err := HashPassword("correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(hash, "$argon2id$v=19$m=19456,t=2,p=1$") {
		t.Errorf("hash %q is not Argon2id in PHC format with Ink's parameters", hash)
	}
	if !CheckPassword(hash, "correct horse battery") {
		t.Error("the right password did not match")
	}
	if CheckPassword(hash, "correct horse batterY") {
		t.Error("a wrong password matched")
	}
	other, _ := HashPassword("correct horse battery")
	if other == hash {
		t.Error("two hashes of one password are equal: the salt is not random")
	}
	for _, bad := range []string{"", "plain", "$argon2id$v=19$m=19456,t=2,p=1$$", "$argon2id$v=19$m=99999999,t=2,p=1$c2FsdA$aGFzaA", "$bcrypt$v=19$m=1,t=1,p=1$c2FsdA$aGFzaA"} {
		if CheckPassword(bad, "x") {
			t.Errorf("malformed hash %q matched", bad)
		}
	}
	if CheckNoPassword("anything") {
		t.Error("CheckNoPassword matched")
	}
}

func TestPasswordRules(t *testing.T) {
	if CheckPasswordRules("short", "ada") == nil {
		t.Error("a 5-character password was accepted")
	}
	if CheckPasswordRules("ada-lovelace", "ADA-LOVELACE") == nil {
		t.Error("a password equal to the username was accepted")
	}
	if err := CheckPasswordRules("ñandú contraseña", "ada"); err != nil {
		t.Errorf("a 16-character password with accents was refused: %v", err)
	}
}

func TestSetupCode(t *testing.T) {
	code := NewSetupCode()
	if len(code) != 14 || code[4] != '-' || code[9] != '-' {
		t.Fatalf("setup code %q is not XXXX-XXXX-XXXX", code)
	}
	if got := NormalizeSetupCode(" " + strings.ToLower(strings.ReplaceAll(code, "-", " ")) + " "); got != code {
		t.Errorf("typed in lower case with spaces: %q, want %q", got, code)
	}
	if NewSetupCode() == code {
		t.Error("two setup codes are equal")
	}
}

func TestTokens(t *testing.T) {
	tok, hash := NewToken()
	if len(tok) < 40 || string(HashToken(tok)) != string(hash) {
		t.Errorf("token %q: hash does not match HashToken", tok)
	}
	if other, _ := NewToken(); other == tok {
		t.Error("two tokens are equal")
	}
}

func TestLimiter(t *testing.T) {
	now := time.Date(2026, 12, 6, 9, 0, 0, 0, time.UTC)
	l := NewLimiter(3, time.Second, 4*time.Second)
	l.now = func() time.Time { return now }

	for range 3 {
		if l.Wait("ada") != 0 {
			t.Fatal("locked before using the free attempts")
		}
		l.Fail("ada")
	}
	if l.Wait("ada") != 0 {
		t.Error("three free failures locked the key")
	}
	l.Fail("ada")
	if l.Wait("ada") != time.Second {
		t.Errorf("after the 4th failure: wait %v, want 1s", l.Wait("ada"))
	}
	l.Fail("ada")
	l.Fail("ada")
	l.Fail("ada")
	if l.Wait("ada") != 4*time.Second {
		t.Errorf("after many failures: wait %v, want the 4s cap", l.Wait("ada"))
	}
	if l.Wait("grace") != 0 {
		t.Error("another key was locked")
	}
	now = now.Add(5 * time.Second)
	if l.Wait("ada") != 0 {
		t.Error("still locked after the wait")
	}
	l.Succeed("ada")
	l.Fail("ada")
	if l.Wait("ada") != 0 {
		t.Error("a success did not clear the failures")
	}
}

// signIn runs a whole sign-in against the fake provider, as a browser would: Ink's authorize URL, the provider's
// redirect back, then the exchange.
func signIn(t *testing.T, o *OIDC) (Identity, error) {
	t.Helper()
	ctx := context.Background()
	flow := NewFlow()
	u, err := o.AuthURL(ctx, flow)
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Get(u)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	back, err := url.Parse(res.Header.Get("Location"))
	if err != nil || back.Query().Get("state") != flow.State {
		t.Fatalf("the provider sent back %q, want the flow's state", res.Header.Get("Location"))
	}
	id, _, err := o.Exchange(ctx, flow, back.Query().Get("code"))
	return id, err
}

func oidcFor(idp *authtest.IdP, access, admin string) *OIDC {
	return NewOIDC(config.OIDC{
		Issuer: idp.Issuer, ClientID: authtest.ClientID, ClientSecret: authtest.ClientSecret,
		Scopes: []string{"profile", "email"}, GroupsClaim: "groups", AccessGroup: access, AdminGroup: admin,
	}, "http://ink.test/auth/oidc/callback")
}

func TestOIDCSignIn(t *testing.T) {
	idp := authtest.New(t)
	idp.User = authtest.User{Subject: "u-1", Username: "ada", Name: "Ada Lovelace", Email: "ada@example.com", Groups: []string{"ink", "ink-admins"}}
	o := oidcFor(idp, "ink", "ink-admins")

	id, err := signIn(t, o)
	if err != nil {
		t.Fatal(err)
	}
	if id.Issuer != idp.Issuer || id.Subject != "u-1" || id.Username != "ada" || id.Name != "Ada Lovelace" || id.Email != "ada@example.com" {
		t.Errorf("identity %+v", id)
	}
	if admin, ok := o.IsAdmin(id); !admin || !ok {
		t.Error("a member of the admin group is not an admin")
	}

	idp.User = authtest.User{Subject: "u-2", Username: "grace", Groups: []string{"ink"}}
	id, err = signIn(t, o)
	if err != nil {
		t.Fatal(err)
	}
	if admin, _ := o.IsAdmin(id); admin {
		t.Error("someone outside the admin group is an admin")
	}
}

func TestOIDCAccessGroup(t *testing.T) {
	idp := authtest.New(t)
	idp.User = authtest.User{Subject: "u-3", Username: "mallory", Groups: []string{"staff"}}
	if _, err := signIn(t, oidcFor(idp, "ink", "")); !errors.Is(err, ErrNotAllowed) {
		t.Errorf("someone outside the access group: err %v, want ErrNotAllowed", err)
	}
	// Without an access group, whoever the provider lets through gets in
	if _, err := signIn(t, oidcFor(idp, "", "")); err != nil {
		t.Errorf("no access group: %v", err)
	}
}

// Some providers send the groups only from userinfo, not in the ID token.
func TestOIDCGroupsFromUserinfo(t *testing.T) {
	idp := authtest.New(t)
	idp.GroupsInUserinfoOnly = true
	idp.User = authtest.User{Subject: "u-4", Username: "ada", Groups: []string{"ink"}}
	id, err := signIn(t, oidcFor(idp, "ink", ""))
	if err != nil {
		t.Fatalf("groups only in userinfo: %v", err)
	}
	if len(id.Groups) != 1 || id.Groups[0] != "ink" {
		t.Errorf("groups %v", id.Groups)
	}
}

func TestOIDCRejectsWrongNonce(t *testing.T) {
	idp := authtest.New(t)
	idp.WrongNonce = true
	if _, err := signIn(t, oidcFor(idp, "", "")); err == nil || !strings.Contains(err.Error(), "nonce") {
		t.Errorf("an ID token with another nonce: err %v", err)
	}
}

func TestOIDCLogoutURL(t *testing.T) {
	idp := authtest.New(t)
	o := oidcFor(idp, "", "")
	u, err := url.Parse(o.LogoutURL(context.Background(), "the-id-token", "http://ink.test/signed-out"))
	if err != nil || u.Path != "/logout" {
		t.Fatalf("logout URL %v (%v)", u, err)
	}
	q := u.Query()
	if q.Get("id_token_hint") != "the-id-token" || q.Get("client_id") != authtest.ClientID || q.Get("post_logout_redirect_uri") != "http://ink.test/signed-out" {
		t.Errorf("logout query %v", q)
	}
}

// Authentik's issuers end in a slash, and the provider must be named exactly as it names itself: trimming the slash
// made every sign-in fail with an issuer mismatch.
func TestOIDCIssuerIsKeptExactly(t *testing.T) {
	idp := authtest.New(t)
	idp.User = authtest.User{Subject: "u-5", Username: "ada"}
	if _, err := signIn(t, oidcFor(idp, "", "")); err != nil {
		t.Fatalf("issuer with its trailing slash: %v", err)
	}
	o := NewOIDC(config.OIDC{Issuer: strings.TrimSuffix(idp.Issuer, "/"), ClientID: authtest.ClientID, ClientSecret: authtest.ClientSecret}, "http://ink.test/cb")
	if _, err := o.AuthURL(context.Background(), NewFlow()); err == nil || !strings.Contains(err.Error(), "trailing slash included") {
		t.Errorf("issuer without its slash: err %v, want one saying how to write it", err)
	}
}

func TestOIDCProviderDown(t *testing.T) {
	o := NewOIDC(config.OIDC{Issuer: "http://127.0.0.1:1", ClientID: "x", ClientSecret: "y"}, "http://ink.test/cb")
	if _, err := o.AuthURL(context.Background(), NewFlow()); err == nil || !strings.Contains(err.Error(), "can't reach the sign-in provider") {
		t.Errorf("provider down: err %v", err)
	}
	if o.LogoutURL(context.Background(), "", "http://ink.test/") != "" {
		t.Error("a logout URL for a provider that can't be reached")
	}
}
