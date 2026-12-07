// Package config reads Ink's settings from the environment. docs/configuration.md describes each one.
package config

import (
	"errors"
	"fmt"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	// Addr is where the HTTP server listens, e.g. "127.0.0.1:8080" or ":8080" for every interface.
	Addr string
	// DatabaseURL is a Postgres connection string.
	DatabaseURL string
	// Seed gives each new account's first vault the welcome notes.
	Seed bool
	// HistoryDays is how long vaults' activity and notes' earlier versions are kept; 0 keeps them for ever.
	HistoryDays int
	// DataDir is where attachments are kept, in a folder of their own (attachments/<vault>/<id>).
	DataDir string
	// UploadMax is the largest attachment accepted, in bytes.
	UploadMax int64

	// PublicURL is the address people open Ink at, such as https://ink.example.com, without a path. SSO needs it for
	// its redirect address; with https it also makes the session cookie Secure.
	PublicURL string
	// TrustedProxies are the addresses (IPs or CIDR ranges) of reverse proxies whose X-Forwarded-For and
	// X-Forwarded-Proto headers are believed. Without them Ink uses the address the connection comes from.
	TrustedProxies []string
	// SessionDays is how long a sign-in lasts at most. One unused for 14 days ends sooner.
	SessionDays int

	Auth Auth
}

// Auth is how people sign in when it is set in the environment. An empty Mode leaves the choice to the setup screen.
type Auth struct {
	// Mode is "local" (usernames and passwords kept by Ink) or "oidc" (an OpenID Connect provider), or "".
	Mode string
	// AdminUsername and AdminPassword create the first admin when Mode is "local" and nobody has an account yet.
	AdminUsername string
	AdminPassword string
	OIDC          OIDC
}

// OIDC is the OpenID Connect provider Ink sends people to when Mode is "oidc".
type OIDC struct {
	Issuer       string
	ClientID     string
	ClientSecret string
	// Scopes asked for besides openid.
	Scopes []string
	// GroupsClaim names the claim that lists a person's groups.
	GroupsClaim string
	// AccessGroup, when set, is the group a person must be in to use Ink.
	AccessGroup string
	// AdminGroup, when set, makes its members Ink's admins. When empty, the first person to sign in is the admin.
	AdminGroup string
	// Label names the provider on Ink's screens, as in "Sign in with Authentik".
	Label string
}

// Load reads the environment. It fails on a value that cannot be right, so a mistake shows at start, not at the
// first sign-in.
func Load() (Config, error) {
	cfg := Config{
		Addr:        env("INK_ADDR", "127.0.0.1:8080"),
		DatabaseURL: env("DATABASE_URL", "postgres://ink:ink@localhost:5433/ink?sslmode=disable"),
		Seed:        env("INK_SEED", "true") != "false",
		DataDir:     env("INK_DATA_DIR", "data"),
		PublicURL:   strings.TrimRight(env("INK_PUBLIC_URL", ""), "/"),
		Auth: Auth{
			Mode:          strings.ToLower(env("INK_AUTH", "")),
			AdminUsername: env("INK_ADMIN_USERNAME", ""),
			AdminPassword: env("INK_ADMIN_PASSWORD", ""),
			OIDC: OIDC{
				// Kept exactly as given: the provider's discovery must name the same issuer, trailing slash and all
				Issuer:       env("INK_OIDC_ISSUER", ""),
				ClientID:     env("INK_OIDC_CLIENT_ID", ""),
				ClientSecret: env("INK_OIDC_CLIENT_SECRET", ""),
				Scopes:       list(env("INK_OIDC_SCOPES", "profile email")),
				GroupsClaim:  env("INK_OIDC_GROUPS_CLAIM", "groups"),
				AccessGroup:  env("INK_OIDC_ACCESS_GROUP", ""),
				AdminGroup:   env("INK_OIDC_ADMIN_GROUP", ""),
				Label:        env("INK_OIDC_LABEL", "SSO"),
			},
		},
	}
	// Naming a first admin means local sign-in
	if cfg.Auth.Mode == "" && cfg.Auth.AdminUsername != "" {
		cfg.Auth.Mode = "local"
	}

	var errs []error
	days, err := strconv.Atoi(env("INK_SESSION_DAYS", "30"))
	if err != nil || days < 1 || days > 365 {
		errs = append(errs, errors.New("INK_SESSION_DAYS must be a number of days from 1 to 365"))
	}
	cfg.SessionDays = days
	history, err := strconv.Atoi(env("INK_HISTORY_DAYS", "90"))
	if err != nil || history < 0 {
		errs = append(errs, errors.New("INK_HISTORY_DAYS must be a number of days, or 0 to keep everything"))
	}
	cfg.HistoryDays = history
	upload, err := strconv.Atoi(env("INK_UPLOAD_MAX_MB", "10"))
	if err != nil || upload < 1 || upload > 1024 {
		errs = append(errs, errors.New("INK_UPLOAD_MAX_MB must be a number of megabytes from 1 to 1024"))
	}
	cfg.UploadMax = int64(upload) << 20

	if cfg.PublicURL != "" {
		u, err := url.Parse(cfg.PublicURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || (u.Path != "" && u.Path != "/") || u.RawQuery != "" {
			errs = append(errs, fmt.Errorf("INK_PUBLIC_URL must be like https://ink.example.com, with no path: got %q", cfg.PublicURL))
		}
	}

	for _, p := range list(env("INK_TRUSTED_PROXIES", "")) {
		if _, err := netip.ParsePrefix(p); err != nil {
			if _, err := netip.ParseAddr(p); err != nil {
				errs = append(errs, fmt.Errorf("INK_TRUSTED_PROXIES: %q is not an IP address or a CIDR range", p))
				continue
			}
		}
		cfg.TrustedProxies = append(cfg.TrustedProxies, p)
	}

	switch cfg.Auth.Mode {
	case "", "local":
	case "oidc":
		o := cfg.Auth.OIDC
		if o.Issuer == "" || o.ClientID == "" || o.ClientSecret == "" {
			errs = append(errs, errors.New("INK_AUTH=oidc needs INK_OIDC_ISSUER, INK_OIDC_CLIENT_ID and INK_OIDC_CLIENT_SECRET"))
		}
		if cfg.PublicURL == "" {
			errs = append(errs, errors.New("INK_AUTH=oidc needs INK_PUBLIC_URL, the address people open Ink at: the provider sends them back to it"))
		}
	default:
		errs = append(errs, fmt.Errorf("INK_AUTH must be local or oidc: got %q", cfg.Auth.Mode))
	}
	if (cfg.Auth.AdminUsername == "") != (cfg.Auth.AdminPassword == "") {
		errs = append(errs, errors.New("set INK_ADMIN_USERNAME and INK_ADMIN_PASSWORD together"))
	}
	return cfg, errors.Join(errs...)
}

func env(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return fallback
}

// list splits a value on commas and spaces.
func list(v string) []string {
	return strings.FieldsFunc(v, func(r rune) bool { return r == ',' || r == ' ' })
}
