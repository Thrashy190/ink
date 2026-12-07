package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// Activity is one thing that happened in a vault. Action is "note.create", "note.edit", "note.rename",
// "note.move", "note.delete", "note.restore", "folder.create", "folder.rename", "folder.move", "folder.delete",
// "member.add", "member.role", "member.remove", "share.add", "share.remove" or "vault.rename".
type Activity struct {
	ID        int64     `json:"id"`
	Action    string    `json:"action"`
	User      *Person   `json:"user"`
	NoteID    *string   `json:"noteId"`
	FolderID  *string   `json:"folderId"`
	Title     string    `json:"title"`
	Detail    string    `json:"detail"`
	CreatedAt time.Time `json:"createdAt"`
}

type NewActivity struct {
	Action   string
	UserID   string
	NoteID   *string
	FolderID *string
	Title    string
	Detail   string
}

// editsEvery is how close two edits of a note by one person are to be told apart in the activity: closer, they are
// one.
const editsEvery = 30 * time.Minute

// Record adds to a vault's activity. A person's edits to a note close together count once.
func (s *Store) Record(ctx context.Context, vaultID string, in NewActivity) error {
	var user *string
	if in.UserID != "" {
		user = &in.UserID
	}
	if in.Action == "note.edit" && in.NoteID != nil {
		var recent bool
		if err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM activity WHERE action = 'note.edit' AND note_id = $1
			AND user_id IS NOT DISTINCT FROM $2 AND created_at > now() - $3 * interval '1 second')`, in.NoteID, user, int64(editsEvery.Seconds())).Scan(&recent); err != nil {
			return err
		}
		if recent {
			return nil
		}
	}
	_, err := s.pool.Exec(ctx, `INSERT INTO activity (vault_id, user_id, action, note_id, folder_id, title, detail)
		VALUES ($1, $2, $3, $4, $5, $6, $7)`, vaultID, user, in.Action, in.NoteID, in.FolderID, truncate(in.Title, 200), truncate(in.Detail, 200))
	return err
}

// ActivityOf lists a vault's activity, newest first, before the entry before (0 for the newest).
func (s *Store) ActivityOf(ctx context.Context, vaultID string, before int64, limit int) ([]Activity, error) {
	if before <= 0 {
		before = 1<<63 - 1
	}
	rows, err := s.pool.Query(ctx, `SELECT a.id, a.action, u.id::text, u.username, u.display_name, a.note_id::text, a.folder_id::text,
			a.title, a.detail, a.created_at
		FROM activity a LEFT JOIN users u ON u.id = a.user_id
		WHERE a.vault_id = $1 AND a.id < $2 ORDER BY a.id DESC LIMIT $3`, vaultID, before, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Activity, error) {
		var a Activity
		var userID, username, displayName *string
		err := r.Scan(&a.ID, &a.Action, &userID, &username, &displayName, &a.NoteID, &a.FolderID, &a.Title, &a.Detail, &a.CreatedAt)
		if userID != nil {
			a.User = &Person{ID: *userID, Username: *username, DisplayName: *displayName}
		}
		return a, err
	})
}

// Version is a note's text as it was at a moment.
type Version struct {
	ID        int64     `json:"id"`
	NoteID    string    `json:"noteId"`
	FolderID  *string   `json:"folderId"`
	Title     string    `json:"title"`
	Content   string    `json:"content,omitempty"`
	Length    int       `json:"length"`
	User      *Person   `json:"user"`
	CreatedAt time.Time `json:"createdAt"`
}

// sessionGap is how long a note has to go without a version before the next edit keeps one: the text as it was
// before that edit.
const sessionGap = 10 * time.Minute

// KeepVersion keeps a note's text as it was (before) when the note is about to change, if there is reason to: its
// last version is older than sessionGap, or the change takes away most of a long text. force keeps it anyway (before
// deleting the note, or restoring another version). after is the text it is becoming ("" when unknown).
func (s *Store) KeepVersion(ctx context.Context, vaultID string, before Note, after, userID string, force bool) error {
	if !force {
		var last *time.Time
		if err := s.pool.QueryRow(ctx, `SELECT max(created_at) FROM note_versions WHERE note_id = $1`, before.ID).Scan(&last); err != nil {
			return err
		}
		bigCut := len(before.Content) > 200 && len(after) < len(before.Content)/2
		if last != nil && time.Since(*last) < sessionGap && !bigCut {
			return nil
		}
	}
	var user *string
	if userID != "" {
		user = &userID
	}
	_, err := s.pool.Exec(ctx, `INSERT INTO note_versions (vault_id, note_id, folder_id, title, content, user_id)
		VALUES ($1, $2, $3, $4, $5, $6)`, vaultID, before.ID, before.FolderID, before.Title, before.Content, user)
	return err
}

const versionColumns = `v.id, v.note_id::text, v.folder_id::text, v.title, length(v.content), u.id::text, u.username, u.display_name, v.created_at`

func scanVersion(row pgx.Row, extra ...any) (Version, error) {
	var v Version
	var userID, username, displayName *string
	err := row.Scan(append([]any{&v.ID, &v.NoteID, &v.FolderID, &v.Title, &v.Length, &userID, &username, &displayName, &v.CreatedAt}, extra...)...)
	if userID != nil {
		v.User = &Person{ID: *userID, Username: *username, DisplayName: *displayName}
	}
	return v, err
}

// Versions lists a note's versions, newest first, without their text. The note may have been deleted.
func (s *Store) Versions(ctx context.Context, vaultID, noteID string) ([]Version, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+versionColumns+` FROM note_versions v LEFT JOIN users u ON u.id = v.user_id
		WHERE v.vault_id = $1 AND v.note_id = $2 ORDER BY v.id DESC`, vaultID, noteID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Version, error) { return scanVersion(r) })
}

// Version is one version of a note, with its text.
func (s *Store) Version(ctx context.Context, vaultID, noteID string, id int64) (Version, error) {
	var content string
	v, err := scanVersion(s.pool.QueryRow(ctx, `SELECT `+versionColumns+`, v.content FROM note_versions v LEFT JOIN users u ON u.id = v.user_id
		WHERE v.vault_id = $1 AND v.note_id = $2 AND v.id = $3`, vaultID, noteID, id), &content)
	if errors.Is(err, pgx.ErrNoRows) {
		return v, notFound("version not found")
	}
	v.Content = content
	return v, err
}

// Undelete brings back a deleted note from its last version: in its folder if that still exists, at the root
// otherwise, and with a number after its title if another note has taken it.
func (s *Store) Undelete(ctx context.Context, sc Scope, noteID string) (Note, error) {
	versions, err := s.Versions(ctx, sc.VaultID, noteID)
	if err != nil {
		return Note{}, err
	}
	if len(versions) == 0 {
		return Note{}, notFound("there is nothing kept of that note")
	}
	if _, err := s.Note(ctx, sc, noteID); err == nil {
		return Note{}, conflict("the note is there already")
	}
	last, err := s.Version(ctx, sc.VaultID, noteID, versions[0].ID)
	if err != nil {
		return Note{}, err
	}
	folder := last.FolderID
	if folder != nil {
		if _, err := s.Folder(ctx, sc, *folder); err != nil {
			folder = nil
		}
	}
	for i := 1; i < 100; i++ {
		title := last.Title
		if i > 1 {
			title = fmt.Sprintf("%s %d", last.Title, i)
		}
		n, err := s.CreateNote(ctx, sc, NewNote{ID: noteID, Title: title, FolderID: folder, Content: last.Content})
		if !errors.Is(err, ErrConflict) {
			return n, err
		}
	}
	return Note{}, conflict("no free title for the note")
}

// ForgetHistory deletes activity and versions older than days, keeping each note's and diagram's latest version. 0
// keeps everything.
func (s *Store) ForgetHistory(ctx context.Context, days int) error {
	if days <= 0 {
		return nil
	}
	if _, err := s.pool.Exec(ctx, `DELETE FROM activity WHERE created_at < now() - $1 * interval '1 day'`, days); err != nil {
		return err
	}
	if _, err := s.pool.Exec(ctx, `DELETE FROM note_versions v WHERE created_at < now() - $1 * interval '1 day'
		AND id <> (SELECT max(id) FROM note_versions w WHERE w.note_id = v.note_id)`, days); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM diagram_versions v WHERE created_at < now() - $1 * interval '1 day'
		AND id <> (SELECT max(id) FROM diagram_versions w WHERE w.diagram_id = v.diagram_id)`, days)
	return err
}
