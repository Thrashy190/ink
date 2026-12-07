package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// User is someone who can sign in. The password hash never leaves the store in a User.
type User struct {
	ID          string     `json:"id"`
	Username    string     `json:"username"`
	DisplayName string     `json:"displayName"`
	Email       string     `json:"email"`
	IsAdmin     bool       `json:"isAdmin"`
	Disabled    bool       `json:"disabled"`
	SSO         bool       `json:"sso"`
	HasPassword bool       `json:"hasPassword"`
	CreatedAt   time.Time  `json:"createdAt"`
	LastLoginAt *time.Time `json:"lastLoginAt"`
}

type NewUser struct {
	ID           string
	Username     string
	DisplayName  string
	Email        string
	PasswordHash *string
	OIDCIssuer   *string
	OIDCSubject  *string
	IsAdmin      bool
}

type UserPatch struct {
	DisplayName *string
	IsAdmin     *bool
	Disabled    *bool
}

// Session is a signed-in browser.
type Session struct {
	UserID     string
	CreatedAt  time.Time
	LastSeenAt time.Time
	ExpiresAt  time.Time
	IDToken    string
}

// userColumnsOf lists what scanUser reads, from the table or alias t ("u." or "").
func userColumnsOf(t string) string {
	return fmt.Sprintf(`%[1]sid::text, %[1]susername, %[1]sdisplay_name, %[1]semail, %[1]sis_admin, %[1]sdisabled,
		%[1]soidc_subject IS NOT NULL, %[1]spassword_hash IS NOT NULL, %[1]screated_at, %[1]slast_login_at`, t)
}

var userColumns = userColumnsOf("")

func scanUser(row pgx.Row, extra ...any) (User, error) {
	var u User
	err := row.Scan(append([]any{&u.ID, &u.Username, &u.DisplayName, &u.Email, &u.IsAdmin, &u.Disabled, &u.SSO, &u.HasPassword, &u.CreatedAt, &u.LastLoginAt}, extra...)...)
	return u, err
}

func (s *Store) CountUsers(ctx context.Context) (int, error) {
	var n int
	err := s.pool.QueryRow(ctx, `SELECT count(*) FROM users`).Scan(&n)
	return n, err
}

func (s *Store) Users(ctx context.Context) ([]User, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+userColumns+` FROM users ORDER BY username`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (User, error) { return scanUser(r) })
}

func (s *Store) User(ctx context.Context, id string) (User, error) {
	u, err := scanUser(s.pool.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE id = $1`, id))
	return u, orNotFound(err, "user")
}

// CreateUser makes an account, with a vault of its own (startVaults).
func (s *Store) CreateUser(ctx context.Context, in NewUser) (User, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return User{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	u, err := scanUser(tx.QueryRow(ctx, `
		INSERT INTO users (id, username, display_name, email, password_hash, oidc_issuer, oidc_subject, is_admin)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		RETURNING `+userColumns,
		in.ID, in.Username, in.DisplayName, in.Email, in.PasswordHash, in.OIDCIssuer, in.OIDCSubject, in.IsAdmin))
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.ConstraintName == "users_username_check" {
			return User{}, invalid(UsernameRule)
		}
		return User{}, mapErr(err, "that username is taken", "")
	}
	if err := startVaults(ctx, tx, u.ID, s.seed); err != nil {
		return User{}, err
	}
	return u, tx.Commit(ctx)
}

// UserCredentials finds a user by username for signing in, with their password hash ("" when they have none).
func (s *Store) UserCredentials(ctx context.Context, username string) (User, string, error) {
	var hash *string
	u, err := scanUser(s.pool.QueryRow(ctx, `SELECT `+userColumns+`, password_hash FROM users WHERE username = $1`, username), &hash)
	if err != nil {
		return User{}, "", orNotFound(err, "user")
	}
	if hash == nil {
		return u, "", nil
	}
	return u, *hash, nil
}

func (s *Store) UserByOIDC(ctx context.Context, issuer, subject string) (User, error) {
	u, err := scanUser(s.pool.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE oidc_issuer = $1 AND oidc_subject = $2`, issuer, subject))
	return u, orNotFound(err, "user")
}

// FreeUsername returns base, or base-2, base-3… when it is taken.
func (s *Store) FreeUsername(ctx context.Context, base string) (string, error) {
	for i := 1; i < 1000; i++ {
		name := base
		if i > 1 {
			suffix := fmt.Sprintf("-%d", i)
			name = base[:min(len(base), 40-len(suffix))] + suffix
		}
		var taken bool
		if err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM users WHERE username = $1)`, name).Scan(&taken); err != nil {
			return "", err
		}
		if !taken {
			return name, nil
		}
	}
	return "", conflict("no free username like " + base)
}

// UsernameRule says what a username may be, as the users table checks it.
const UsernameRule = "a username has 1 to 40 lower-case letters, digits, dots, dashes or underscores, and starts and ends with a letter or digit"

// errLastAdmin keeps someone from locking everyone out of the admin screens.
var errLastAdmin = conflict("Ink needs at least one admin who can sign in")

// checkAdmins fails when no admin who can sign in is left. Run inside the transaction that made the change.
func checkAdmins(ctx context.Context, tx pgx.Tx) error {
	var n int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM users WHERE is_admin AND NOT disabled`).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return errLastAdmin
	}
	return nil
}

// UpdateUser changes a user by hand, from the admin screen or the account dialog. It refuses to leave Ink without an
// admin. Disabling someone signs them out everywhere.
func (s *Store) UpdateUser(ctx context.Context, id string, p UserPatch) (User, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return User{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	u, err := scanUser(tx.QueryRow(ctx, `
		UPDATE users SET
			display_name = COALESCE($2, display_name),
			is_admin     = COALESCE($3, is_admin),
			disabled     = COALESCE($4, disabled),
			updated_at   = now()
		WHERE id = $1
		RETURNING `+userColumns, id, p.DisplayName, p.IsAdmin, p.Disabled))
	if err != nil {
		return User{}, mapErr(orNotFound(err, "user"), "", "")
	}
	if p.IsAdmin != nil || p.Disabled != nil {
		if err := checkAdmins(ctx, tx); err != nil {
			return User{}, err
		}
	}
	if u.Disabled {
		if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, id); err != nil {
			return User{}, err
		}
	}
	return u, tx.Commit(ctx)
}

// SyncSSOUser updates what the sign-in provider says about someone each time they sign in. Admin rights follow the
// provider's admin group (isAdmin nil when there is none), even when that leaves Ink without an admin: the provider
// decides.
func (s *Store) SyncSSOUser(ctx context.Context, id, displayName, email string, isAdmin *bool) (User, error) {
	u, err := scanUser(s.pool.QueryRow(ctx, `
		UPDATE users SET
			display_name  = CASE WHEN $2 = '' THEN display_name ELSE $2 END,
			email         = CASE WHEN $3 = '' THEN email ELSE $3 END,
			is_admin      = COALESCE($4, is_admin),
			last_login_at = now(),
			updated_at    = now()
		WHERE id = $1
		RETURNING `+userColumns, id, displayName, email, isAdmin))
	return u, orNotFound(err, "user")
}

func (s *Store) TouchLogin(ctx context.Context, id string) error {
	_, err := s.pool.Exec(ctx, `UPDATE users SET last_login_at = now() WHERE id = $1`, id)
	return err
}

// SetPassword sets a user's password and signs them out everywhere except the session keep (nil for none). Any link
// to set a password stops working.
func (s *Store) SetPassword(ctx context.Context, id, hash string, keep []byte) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	tag, err := tx.Exec(ctx, `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, id, hash)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound("user not found")
	}
	if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1 AND token_hash IS DISTINCT FROM $2`, id, keep); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM password_links WHERE user_id = $1`, id); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// DeleteUser removes a user and signs them out. It refuses to remove the last admin. Their vaults are handed on
// (leaveVaults); their own areas, tasks, events and boards go with them.
func (s *Store) DeleteUser(ctx context.Context, id string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if err := leaveVaults(ctx, tx, id); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `DELETE FROM users WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound("user not found")
	}
	if err := checkAdmins(ctx, tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ---- Sessions ----

func (s *Store) CreateSession(ctx context.Context, hash []byte, userID string, expires time.Time, ip, userAgent, idToken string) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent, id_token) VALUES ($1, $2, $3, $4, $5, $6)`,
		hash, userID, expires, ip, truncate(userAgent, 300), idToken)
	return err
}

// SessionUser finds the user signed in with a session, if the session has not expired and the user is not disabled.
func (s *Store) SessionUser(ctx context.Context, hash []byte) (User, Session, error) {
	var sess Session
	u, err := scanUser(s.pool.QueryRow(ctx, `
		SELECT `+userColumnsOf("u.")+`, s.created_at, s.last_seen_at, s.expires_at, s.id_token
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now() AND NOT u.disabled`, hash),
		&sess.CreatedAt, &sess.LastSeenAt, &sess.ExpiresAt, &sess.IDToken)
	if err != nil {
		return User{}, Session{}, orNotFound(err, "session")
	}
	sess.UserID = u.ID
	return u, sess, nil
}

// ExtendSession records that a session was used and moves its end to expires.
func (s *Store) ExtendSession(ctx context.Context, hash []byte, expires time.Time) error {
	_, err := s.pool.Exec(ctx, `UPDATE sessions SET last_seen_at = now(), expires_at = $2 WHERE token_hash = $1`, hash, expires)
	return err
}

// DeleteSession signs a browser out, and returns the session's SSO ID token, if any.
func (s *Store) DeleteSession(ctx context.Context, hash []byte) (string, error) {
	var idToken string
	err := s.pool.QueryRow(ctx, `DELETE FROM sessions WHERE token_hash = $1 RETURNING id_token`, hash).Scan(&idToken)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return idToken, err
}

// DeleteSessions signs a user out everywhere except the session keep (nil for none).
func (s *Store) DeleteSessions(ctx context.Context, userID string, keep []byte) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1 AND token_hash IS DISTINCT FROM $2`, userID, keep)
	return err
}

// DeleteExpired removes sessions and password links that have run out.
func (s *Store) DeleteExpired(ctx context.Context) error {
	if _, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE expires_at <= now()`); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM password_links WHERE expires_at <= now()`)
	return err
}

// ---- Links to set a password ----

// CreatePasswordLink stores a link for userID to set their password; an earlier one stops working.
func (s *Store) CreatePasswordLink(ctx context.Context, userID string, hash []byte, expires time.Time) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO password_links (token_hash, user_id, expires_at) VALUES ($1, $2, $3)
		ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, created_at = now(), expires_at = EXCLUDED.expires_at`,
		hash, userID, expires)
	return mapErr(err, "", "user not found")
}

// PasswordLinkUser finds whom a link is for, if it still works.
func (s *Store) PasswordLinkUser(ctx context.Context, hash []byte) (User, error) {
	u, err := scanUser(s.pool.QueryRow(ctx, `
		SELECT `+userColumnsOf("u.")+`
		FROM password_links l JOIN users u ON u.id = l.user_id
		WHERE l.token_hash = $1 AND l.expires_at > now() AND NOT u.disabled`, hash))
	return u, orNotFound(err, "link")
}

// UsePasswordLink sets the password of the link's user and uses the link up. It also signs them out everywhere.
func (s *Store) UsePasswordLink(ctx context.Context, hash []byte, passwordHash string) (User, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return User{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var userID string
	err = tx.QueryRow(ctx, `
		DELETE FROM password_links l USING users u
		WHERE l.token_hash = $1 AND l.expires_at > now() AND u.id = l.user_id AND NOT u.disabled
		RETURNING l.user_id::text`, hash).Scan(&userID)
	if err != nil {
		return User{}, orNotFound(err, "link")
	}
	u, err := scanUser(tx.QueryRow(ctx, `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1 RETURNING `+userColumns, userID, passwordHash))
	if err != nil {
		return User{}, err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, userID); err != nil {
		return User{}, err
	}
	return u, tx.Commit(ctx)
}

// ---- Settings kept in the database ----

// Setting reads a value saved with SetSettings; ok is false when there is none.
func (s *Store) Setting(ctx context.Context, key string) (value string, ok bool, err error) {
	err = s.pool.QueryRow(ctx, `SELECT value FROM app_meta WHERE key = $1`, key).Scan(&value)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	return value, err == nil, err
}

// SetSettings saves several values at once; an empty value removes its key.
func (s *Store) SetSettings(ctx context.Context, values map[string]string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	for k, v := range values {
		if v == "" {
			_, err = tx.Exec(ctx, `DELETE FROM app_meta WHERE key = $1`, k)
		} else {
			_, err = tx.Exec(ctx, `INSERT INTO app_meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, k, v)
		}
		if err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// truncate keeps at most n bytes of s without cutting a character in half.
func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}

// UserSettings are what each person chooses for themselves, in every vault.
type UserSettings struct {
	// StoriesInToday shows, in Today, the stories in progress or due on the person's boards
	StoriesInToday bool `json:"storiesInToday"`
	// WeekStart is the ISO weekday weeks start on: 1 (Monday), 6 (Saturday) or 7 (Sunday)
	WeekStart int `json:"weekStart"`
	// Clock is how times read: "24h" (14:30) or "12h" (2:30 PM)
	Clock string `json:"clock"`
	// Start is what Ink opens on: "left" (where the person left off), "today", "note" (the last note open) or
	// "calendar"
	Start string `json:"start"`
	// Theme is "dark", "light" or "system" (whichever the device uses)
	Theme string `json:"theme"`
	// Accent is the colour of what is active or can be acted on: "aqua", "blue", "violet", "rose", "amber" or "green"
	Accent string `json:"accent"`
	// TextSize, NoteWidth and NoteFont are how notes read: "small", "medium" or "large" text; a "narrow", "medium",
	// "wide" or "full" column; in "sans", "serif" or "mono"
	TextSize  string `json:"textSize"`
	NoteWidth string `json:"noteWidth"`
	NoteFont  string `json:"noteFont"`
	// EditorMode is "preview" (notes format themselves as they are typed) or "plain" (Markdown as it is written)
	EditorMode string `json:"editorMode"`
	// Sidebar is the order of the sidebar's sections above the notes, each of "pinned", "boards" and "diagrams" once,
	// separated by commas; SidebarHidden, those of them hidden
	Sidebar       string `json:"sidebar"`
	SidebarHidden string `json:"sidebarHidden"`
	// Shortcuts are the person's own keys for Ink's commands, as "action=combo" pairs separated by commas
	// ("today=Alt+Digit1"): a combo is Ctrl, Alt and Shift and a key's code; the commands left out keep Ink's keys
	Shortcuts string `json:"shortcuts"`
}

// Commands whose keys can be changed, as web/src/lib/shortcuts.ts names them.
var shortcutCommands = []string{"switcher", "search", "graph", "sidebar", "newNote", "today", "calendar", "back", "forward", "settings", "guide"}

// A combo: Ctrl and Alt (one at least, but for F1 to F12), maybe Shift, and the code of a key.
var shortcutCombo = regexp.MustCompile(`^(Ctrl\+)?(Alt\+)?(Shift\+)?(Key[A-Z]|Digit[0-9]|Arrow(Left|Right|Up|Down)|Backslash|Slash|Comma|Period|Semicolon|Quote|BracketLeft|BracketRight|Minus|Equal|F[1-9]|F1[0-2])$`)

func validShortcuts(list string) error {
	if list == "" {
		return nil
	}
	seen := map[string]bool{}
	combos := map[string]bool{}
	for _, pair := range strings.Split(list, ",") {
		command, combo, ok := strings.Cut(pair, "=")
		if !ok || !slices.Contains(shortcutCommands, command) || seen[command] {
			return invalid(fmt.Sprintf("%q is not a command whose keys can be changed, once", command))
		}
		m := shortcutCombo.FindStringSubmatch(combo)
		if m == nil || (m[1] == "" && m[2] == "" && !strings.HasPrefix(m[4], "F")) {
			return invalid(fmt.Sprintf("%q is not keys a command can take: Ctrl or Alt, and a key", combo))
		}
		if combos[combo] {
			return invalid(fmt.Sprintf("%q is the keys of two commands", combo))
		}
		seen[command], combos[combo] = true, true
	}
	return nil
}

// DefaultUserSettings are what someone who chose nothing gets.
var DefaultUserSettings = UserSettings{WeekStart: 1, Clock: "24h", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview",
	Sidebar: "pinned,boards,diagrams"}

// withDefaults fills in what was never chosen, or was saved by an older Ink.
func (u UserSettings) withDefaults() UserSettings {
	if u.WeekStart == 0 {
		u.WeekStart = DefaultUserSettings.WeekStart
	}
	if u.Clock == "" {
		u.Clock = DefaultUserSettings.Clock
	}
	if u.Start == "" {
		u.Start = DefaultUserSettings.Start
	}
	if u.Theme == "" {
		u.Theme = DefaultUserSettings.Theme
	}
	if u.Accent == "" {
		u.Accent = DefaultUserSettings.Accent
	}
	if u.TextSize == "" {
		u.TextSize = DefaultUserSettings.TextSize
	}
	if u.NoteWidth == "" {
		u.NoteWidth = DefaultUserSettings.NoteWidth
	}
	if u.NoteFont == "" {
		u.NoteFont = DefaultUserSettings.NoteFont
	}
	if u.EditorMode == "" {
		u.EditorMode = DefaultUserSettings.EditorMode
	}
	if u.Sidebar == "" {
		u.Sidebar = DefaultUserSettings.Sidebar
	}
	return u
}

func (u UserSettings) validate() error {
	switch u.WeekStart {
	case 1, 6, 7:
	default:
		return invalid("weeks start on Monday (1), Saturday (6) or Sunday (7)")
	}
	if u.Clock != "24h" && u.Clock != "12h" {
		return invalid(`the clock is "24h" or "12h"`)
	}
	switch u.Start {
	case "left", "today", "note", "calendar":
	default:
		return invalid(`Ink starts on "left", "today", "note" or "calendar"`)
	}
	switch u.Theme {
	case "dark", "light", "system":
	default:
		return invalid(`the theme is "dark", "light" or "system"`)
	}
	switch u.Accent {
	case "aqua", "blue", "violet", "rose", "amber", "green":
	default:
		return invalid(`the accent is "aqua", "blue", "violet", "rose", "amber" or "green"`)
	}
	switch {
	case u.TextSize != "small" && u.TextSize != "medium" && u.TextSize != "large":
		return invalid(`the text size is "small", "medium" or "large"`)
	case u.NoteWidth != "narrow" && u.NoteWidth != "medium" && u.NoteWidth != "wide" && u.NoteWidth != "full":
		return invalid(`a note's width is "narrow", "medium", "wide" or "full"`)
	case u.NoteFont != "sans" && u.NoteFont != "serif" && u.NoteFont != "mono":
		return invalid(`a note's font is "sans", "serif" or "mono"`)
	case u.EditorMode != "preview" && u.EditorMode != "plain":
		return invalid(`the editor shows notes in "preview" or "plain"`)
	}
	sections := strings.Split(u.Sidebar, ",")
	slices.Sort(sections)
	if strings.Join(sections, ",") != "boards,diagrams,pinned" {
		return invalid(`the sidebar's sections are "pinned", "boards" and "diagrams", each once`)
	}
	if err := validShortcuts(u.Shortcuts); err != nil {
		return err
	}
	if u.SidebarHidden != "" {
		for _, s := range strings.Split(u.SidebarHidden, ",") {
			if !slices.Contains(sections, s) {
				return invalid(`the sidebar hides some of "pinned", "boards" and "diagrams"`)
			}
		}
	}
	return nil
}

func (s *Store) UserSettings(ctx context.Context, userID string) (UserSettings, error) {
	var raw []byte
	if err := s.pool.QueryRow(ctx, `SELECT settings FROM users WHERE id = $1`, userID).Scan(&raw); err != nil {
		return UserSettings{}, orNotFound(err, "user")
	}
	var out UserSettings
	_ = json.Unmarshal(raw, &out)
	return out.withDefaults(), nil
}

func (s *Store) SetUserSettings(ctx context.Context, userID string, v UserSettings) (UserSettings, error) {
	v = v.withDefaults()
	if err := v.validate(); err != nil {
		return UserSettings{}, err
	}
	raw, _ := json.Marshal(v)
	tag, err := s.pool.Exec(ctx, `UPDATE users SET settings = $2, updated_at = now() WHERE id = $1`, userID, raw)
	if err == nil && tag.RowsAffected() == 0 {
		err = notFound("user not found")
	}
	return v, err
}
