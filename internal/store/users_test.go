package store

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

func noErr(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func newUser(t *testing.T, st *Store, username string, admin bool) User {
	t.Helper()
	hash := "$argon2id$not-a-real-hash"
	u, err := st.CreateUser(context.Background(), NewUser{ID: uuid.NewString(), Username: username, DisplayName: username, PasswordHash: &hash, IsAdmin: admin})
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func TestUsers(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()

	ada := newUser(t, st, "ada", true)
	if !ada.IsAdmin || ada.SSO || !ada.HasPassword {
		t.Errorf("ada: %+v", ada)
	}
	if _, err := st.CreateUser(ctx, NewUser{ID: uuid.NewString(), Username: "ada"}); !errors.Is(err, ErrConflict) {
		t.Errorf("a second ada: err %v, want a conflict", err)
	}
	for _, bad := range []string{"Ada", "-ada", "ada lovelace", "", "a234567890123456789012345678901234567890x"} {
		if _, err := st.CreateUser(ctx, NewUser{ID: uuid.NewString(), Username: bad}); !errors.Is(err, ErrInvalid) {
			t.Errorf("username %q: err %v, want invalid", bad, err)
		}
	}

	u, hash, err := st.UserCredentials(ctx, "ada")
	if err != nil || u.ID != ada.ID || hash == "" {
		t.Errorf("credentials: %+v %q %v", u, hash, err)
	}
	if _, _, err := st.UserCredentials(ctx, "nobody"); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown username: err %v", err)
	}

	if name, err := st.FreeUsername(ctx, "ada"); err != nil || name != "ada-2" {
		t.Errorf("free username for ada: %q %v", name, err)
	}
}

// Nobody can take the admin rights from the last admin, disable them or delete them: Ink would have no one to manage
// it from the screens.
func TestLastAdminStays(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	ada := newUser(t, st, "ada", true)
	grace := newUser(t, st, "grace", false)
	no, yes := false, true

	if _, err := st.UpdateUser(ctx, ada.ID, UserPatch{IsAdmin: &no}); !errors.Is(err, ErrConflict) {
		t.Errorf("demoting the last admin: err %v", err)
	}
	if _, err := st.UpdateUser(ctx, ada.ID, UserPatch{Disabled: &yes}); !errors.Is(err, ErrConflict) {
		t.Errorf("disabling the last admin: err %v", err)
	}
	if err := st.DeleteUser(ctx, ada.ID); !errors.Is(err, ErrConflict) {
		t.Errorf("deleting the last admin: err %v", err)
	}

	if _, err := st.UpdateUser(ctx, grace.ID, UserPatch{IsAdmin: &yes}); err != nil {
		t.Fatal(err)
	}
	if u, err := st.UpdateUser(ctx, ada.ID, UserPatch{IsAdmin: &no}); err != nil || u.IsAdmin {
		t.Errorf("demoting ada with grace as admin: %+v %v", u, err)
	}
}

func TestSessions(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	ada := newUser(t, st, "ada", true)
	grace := newUser(t, st, "grace", false)

	live, old, other := []byte("live-session-hash"), []byte("old-session-hash"), []byte("grace-session-hash")
	noErr(t, st.CreateSession(ctx, live, ada.ID, time.Now().Add(time.Hour), "192.0.2.1", "Firefox", "id-token"))
	noErr(t, st.CreateSession(ctx, old, ada.ID, time.Now().Add(-time.Minute), "", "", ""))
	noErr(t, st.CreateSession(ctx, other, grace.ID, time.Now().Add(time.Hour), "", "", ""))

	u, sess, err := st.SessionUser(ctx, live)
	if err != nil || u.ID != ada.ID || sess.IDToken != "id-token" {
		t.Errorf("live session: %+v %+v %v", u, sess, err)
	}
	if _, _, err := st.SessionUser(ctx, old); !errors.Is(err, ErrNotFound) {
		t.Errorf("expired session: err %v", err)
	}

	// Disabling someone signs them out
	yes := true
	if _, err := st.UpdateUser(ctx, grace.ID, UserPatch{Disabled: &yes}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := st.SessionUser(ctx, other); !errors.Is(err, ErrNotFound) {
		t.Errorf("session of a disabled user: err %v", err)
	}

	// A new password signs out every other session
	second := []byte("second-session-hash")
	noErr(t, st.CreateSession(ctx, second, ada.ID, time.Now().Add(time.Hour), "", "", ""))
	if err := st.SetPassword(ctx, ada.ID, "$argon2id$new", live); err != nil {
		t.Fatal(err)
	}
	if _, _, err := st.SessionUser(ctx, live); err != nil {
		t.Errorf("the session that changed the password was signed out: %v", err)
	}
	if _, _, err := st.SessionUser(ctx, second); !errors.Is(err, ErrNotFound) {
		t.Errorf("another session survived a new password: err %v", err)
	}

	if idToken, err := st.DeleteSession(ctx, live); err != nil || idToken != "id-token" {
		t.Errorf("sign out: %q %v", idToken, err)
	}
	if err := st.DeleteExpired(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestPasswordLinks(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	newUser(t, st, "ada", true)
	grace, err := st.CreateUser(ctx, NewUser{ID: uuid.NewString(), Username: "grace"})
	if err != nil {
		t.Fatal(err)
	}
	if grace.HasPassword {
		t.Fatal("a user created without a password has one")
	}

	first, link := []byte("first-link"), []byte("second-link")
	noErr(t, st.CreatePasswordLink(ctx, grace.ID, first, time.Now().Add(time.Hour)))
	noErr(t, st.CreatePasswordLink(ctx, grace.ID, link, time.Now().Add(time.Hour)))
	if _, err := st.PasswordLinkUser(ctx, first); !errors.Is(err, ErrNotFound) {
		t.Errorf("an older link still works: err %v", err)
	}
	if u, err := st.PasswordLinkUser(ctx, link); err != nil || u.ID != grace.ID {
		t.Errorf("link: %+v %v", u, err)
	}

	u, err := st.UsePasswordLink(ctx, link, "$argon2id$grace")
	if err != nil || !u.HasPassword {
		t.Fatalf("use link: %+v %v", u, err)
	}
	if _, err := st.UsePasswordLink(ctx, link, "$argon2id$again"); !errors.Is(err, ErrNotFound) {
		t.Errorf("a link used twice: err %v", err)
	}

	expired := []byte("expired-link")
	noErr(t, st.CreatePasswordLink(ctx, grace.ID, expired, time.Now().Add(-time.Second)))
	if _, err := st.UsePasswordLink(ctx, expired, "$argon2id$late"); !errors.Is(err, ErrNotFound) {
		t.Errorf("an expired link: err %v", err)
	}
}

func TestSettings(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	if _, ok, err := st.Setting(ctx, "auth.mode"); ok || err != nil {
		t.Errorf("unset setting: ok %v err %v", ok, err)
	}
	noErr(t, st.SetSettings(ctx, map[string]string{"auth.mode": "oidc", "auth.oidc": "{}"}))
	if v, ok, _ := st.Setting(ctx, "auth.mode"); !ok || v != "oidc" {
		t.Errorf("auth.mode = %q, %v", v, ok)
	}
	noErr(t, st.SetSettings(ctx, map[string]string{"auth.mode": ""}))
	if _, ok, _ := st.Setting(ctx, "auth.mode"); ok {
		t.Error("an empty value did not remove the setting")
	}
}

func TestTruncateKeepsWholeCharacters(t *testing.T) {
	if got := truncate("añb", 2); got != "a" {
		t.Errorf("truncate(añb, 2) = %q, want a", got)
	}
}

// What each person chooses for themselves starts at the defaults, also when an older Ink saved fewer of them, and
// keeps only the values the web app knows how to show.
func TestUserSettings(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	ada := newUser(t, st, "ada", false)
	if got, _ := st.UserSettings(ctx, ada.ID); got != DefaultUserSettings {
		t.Errorf("someone who chose nothing: %+v, want %+v", got, DefaultUserSettings)
	}
	_, err := st.pool.Exec(ctx, `UPDATE users SET settings = '{"storiesInToday": true}' WHERE id = $1`, ada.ID)
	noErr(t, err)
	if got, _ := st.UserSettings(ctx, ada.ID); got != (UserSettings{StoriesInToday: true, WeekStart: 1, Clock: "24h", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview", Sidebar: "pinned,boards,diagrams"}) {
		t.Errorf("settings saved by an older Ink: %+v", got)
	}

	want := UserSettings{WeekStart: 7, Clock: "12h", Start: "calendar", Theme: "system", Accent: "violet", TextSize: "large", NoteWidth: "full", NoteFont: "serif", EditorMode: "plain", Sidebar: "diagrams,pinned,boards", SidebarHidden: "boards", Shortcuts: "today=Alt+Digit9,graph=Ctrl+Shift+KeyG"}
	if got, err := st.SetUserSettings(ctx, ada.ID, want); err != nil || got != want {
		t.Errorf("set %+v: got %+v, %v", want, got, err)
	}
	if got, _ := st.UserSettings(ctx, ada.ID); got != want {
		t.Errorf("read back %+v, want %+v", got, want)
	}
	for _, bad := range []UserSettings{
		{WeekStart: 3, Clock: "24h", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview", Sidebar: "pinned,boards,diagrams"},
		{WeekStart: 1, Clock: "am/pm", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview", Sidebar: "pinned,boards,diagrams"},
		{WeekStart: 1, Clock: "24h", Start: "graph", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview", Sidebar: "pinned,boards,diagrams"},
		{WeekStart: 1, Clock: "24h", Start: "left", Theme: "sepia", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview", Sidebar: "pinned,boards,diagrams"},
		{WeekStart: 1, Clock: "24h", Start: "left", Theme: "dark", Accent: "neon", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview", Sidebar: "pinned,boards,diagrams"},
		{WeekStart: 1, Clock: "24h", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "huge", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview", Sidebar: "pinned,boards,diagrams"},
		{WeekStart: 1, Clock: "24h", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "page", NoteFont: "sans", EditorMode: "preview", Sidebar: "pinned,boards,diagrams"},
		{WeekStart: 1, Clock: "24h", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "comic", EditorMode: "preview", Sidebar: "pinned,boards,diagrams"},
		{WeekStart: 1, Clock: "24h", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "wysiwyg", Sidebar: "pinned,boards,diagrams"},
		{WeekStart: 1, Clock: "24h", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview", Sidebar: "boards,boards,diagrams"},
		{WeekStart: 1, Clock: "24h", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview", Sidebar: "pinned,boards,diagrams", SidebarHidden: "notes"},
		{WeekStart: 1, Clock: "24h", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview", Sidebar: "pinned,boards,diagrams", Shortcuts: "launch=Alt+KeyL"},
		{WeekStart: 1, Clock: "24h", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview", Sidebar: "pinned,boards,diagrams", Shortcuts: "today=KeyT"},
		{WeekStart: 1, Clock: "24h", Start: "left", Theme: "dark", Accent: "aqua", TextSize: "medium", NoteWidth: "medium", NoteFont: "sans", EditorMode: "preview", Sidebar: "pinned,boards,diagrams", Shortcuts: "today=Alt+KeyT,calendar=Alt+KeyT"},
	} {
		if _, err := st.SetUserSettings(ctx, ada.ID, bad); !errors.Is(err, ErrInvalid) {
			t.Errorf("set %+v: err %v, want invalid", bad, err)
		}
	}
}
