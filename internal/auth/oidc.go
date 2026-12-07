package auth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/Thrashy190/ink/internal/config"
)

// Identity is who an OpenID Connect provider says signed in.
type Identity struct {
	Issuer   string
	Subject  string
	Username string
	Name     string
	Email    string
	Groups   []string
}

// OIDC signs people in with an OpenID Connect provider: Authentik, Keycloak, Authelia, Pocket ID, Google… Any provider
// that publishes /.well-known/openid-configuration works. It finds the provider the first time someone signs in,
// not at start, so Ink starts even while the provider is down, and tries again on the next sign-in.
type OIDC struct {
	cfg         config.OIDC
	redirectURL string
	client      *http.Client

	mu       sync.Mutex
	provider *oidc.Provider
	endpoint string // end_session_endpoint, when the provider has one
}

// NewOIDC prepares a client for cfg. redirectURL is Ink's callback, which the provider must allow.
func NewOIDC(cfg config.OIDC, redirectURL string) *OIDC {
	return &OIDC{cfg: cfg, redirectURL: redirectURL, client: &http.Client{Timeout: 10 * time.Second}}
}

func (o *OIDC) Config() config.OIDC { return o.cfg }

// Discover fetches the provider's configuration, once it has worked.
func (o *OIDC) Discover(ctx context.Context) (*oidc.Provider, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.provider != nil {
		return o.provider, nil
	}
	p, err := oidc.NewProvider(oidc.ClientContext(ctx, o.client), o.cfg.Issuer)
	var mismatch *oidc.IssuerMismatchError
	if errors.As(err, &mismatch) {
		return nil, fmt.Errorf("the provider calls itself %q, not %q: write the issuer exactly like that, trailing slash included", mismatch.Discovered, mismatch.Provided)
	}
	if err != nil {
		return nil, fmt.Errorf("can't reach the sign-in provider at %s: %w", o.cfg.Issuer, err)
	}
	var meta struct {
		EndSession string `json:"end_session_endpoint"`
	}
	_ = p.Claims(&meta)
	o.provider, o.endpoint = p, meta.EndSession
	return p, nil
}

func (o *OIDC) oauth(p *oidc.Provider) *oauth2.Config {
	scopes := []string{oidc.ScopeOpenID}
	for _, s := range o.cfg.Scopes {
		if s != oidc.ScopeOpenID && !slices.Contains(scopes, s) {
			scopes = append(scopes, s)
		}
	}
	return &oauth2.Config{
		ClientID:     o.cfg.ClientID,
		ClientSecret: o.cfg.ClientSecret,
		Endpoint:     p.Endpoint(),
		RedirectURL:  o.redirectURL,
		Scopes:       scopes,
	}
}

// Flow is what one sign-in has to remember between sending someone to the provider and their coming back.
type Flow struct {
	State    string
	Nonce    string
	Verifier string
}

// NewFlow returns a fresh flow: state against forged callbacks, a nonce against replayed ID tokens, and a PKCE
// verifier so an intercepted code is useless.
func NewFlow() Flow {
	return Flow{State: RandomString(24), Nonce: RandomString(24), Verifier: oauth2.GenerateVerifier()}
}

// AuthURL is where to send someone to sign in.
func (o *OIDC) AuthURL(ctx context.Context, f Flow) (string, error) {
	p, err := o.Discover(ctx)
	if err != nil {
		return "", err
	}
	return o.oauth(p).AuthCodeURL(f.State, oidc.Nonce(f.Nonce), oauth2.S256ChallengeOption(f.Verifier)), nil
}

// ErrNotAllowed means the provider signed the person in, but Ink's access group does not include them.
var ErrNotAllowed = errors.New("not in the access group")

// Exchange turns the code the provider sent back into a verified identity, and returns the raw ID token too (to end
// the session at the provider on sign-out).
func (o *OIDC) Exchange(ctx context.Context, f Flow, code string) (Identity, string, error) {
	p, err := o.Discover(ctx)
	if err != nil {
		return Identity{}, "", err
	}
	ctx = oidc.ClientContext(ctx, o.client)
	tok, err := o.oauth(p).Exchange(ctx, code, oauth2.VerifierOption(f.Verifier))
	if err != nil {
		return Identity{}, "", fmt.Errorf("exchange the code: %w", err)
	}
	raw, ok := tok.Extra("id_token").(string)
	if !ok || raw == "" {
		return Identity{}, "", errors.New("the provider sent no ID token")
	}
	idToken, err := p.Verifier(&oidc.Config{ClientID: o.cfg.ClientID}).Verify(ctx, raw)
	if err != nil {
		if strings.Contains(err.Error(), "HS256") {
			return Identity{}, "", fmt.Errorf("verify the ID token: %w (the provider signs with the client secret, HS256; give its application a signing key, a certificate, so it signs with RS256 or ES256)", err)
		}
		return Identity{}, "", fmt.Errorf("verify the ID token: %w", err)
	}
	if idToken.Nonce != f.Nonce {
		return Identity{}, "", errors.New("the ID token's nonce does not match this sign-in")
	}

	var claims map[string]any
	if err := idToken.Claims(&claims); err != nil {
		return Identity{}, "", err
	}
	// Some providers put the groups or the profile only in the userinfo answer
	if _, has := claims[o.cfg.GroupsClaim]; !has || claims["preferred_username"] == nil {
		if info, err := p.UserInfo(ctx, oauth2.StaticTokenSource(tok)); err == nil && info.Subject == idToken.Subject {
			var extra map[string]any
			if info.Claims(&extra) == nil {
				for k, v := range extra {
					if _, has := claims[k]; !has {
						claims[k] = v
					}
				}
			}
		}
	}

	id := Identity{
		Issuer:   idToken.Issuer,
		Subject:  idToken.Subject,
		Username: str(claims["preferred_username"]),
		Name:     str(claims["name"]),
		Email:    str(claims["email"]),
		Groups:   strs(claims[o.cfg.GroupsClaim]),
	}
	if o.cfg.AccessGroup != "" && !slices.Contains(id.Groups, o.cfg.AccessGroup) {
		return id, raw, ErrNotAllowed
	}
	return id, raw, nil
}

// IsAdmin says whether the identity's groups make it an admin. ok is false when no admin group is set.
func (o *OIDC) IsAdmin(id Identity) (admin, ok bool) {
	if o.cfg.AdminGroup == "" {
		return false, false
	}
	return slices.Contains(id.Groups, o.cfg.AdminGroup), true
}

// LogoutURL is where to send someone to end their session at the provider too, or "" when it offers no way to.
func (o *OIDC) LogoutURL(ctx context.Context, idToken, returnTo string) string {
	if _, err := o.Discover(ctx); err != nil {
		return ""
	}
	o.mu.Lock()
	endpoint := o.endpoint
	o.mu.Unlock()
	if endpoint == "" {
		return ""
	}
	u, err := url.Parse(endpoint)
	if err != nil {
		return ""
	}
	q := u.Query()
	if idToken != "" {
		q.Set("id_token_hint", idToken)
	}
	q.Set("client_id", o.cfg.ClientID)
	q.Set("post_logout_redirect_uri", returnTo)
	u.RawQuery = q.Encode()
	return u.String()
}

func str(v any) string {
	s, _ := v.(string)
	return s
}

// strs reads a claim that is a list of strings, or a single string.
func strs(v any) []string {
	switch v := v.(type) {
	case string:
		return []string{v}
	case []any:
		out := make([]string, 0, len(v))
		for _, x := range v {
			if s, ok := x.(string); ok {
				out = append(out, s)
			}
		}
		return out
	}
	return nil
}
