package store

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Thrashy190/ink/internal/markdown"
)

type NewNote struct {
	// ID is optional: the web app sends its own so it can show the note before the reply arrives.
	ID       string
	Title    string
	FolderID *string
	Content  string
	// Tie makes it the notes of a story, an epic or an event's day, which the caller found in the vault
	Tie *NoteTie
}

// NotePatch lists the changes to make to a note. Nil fields are left alone.
type NotePatch struct {
	Title   *string
	Content *string
	// Move applies FolderID, where nil means the root of the vault.
	Move     bool
	FolderID *string
}

// Note is one note of the vault.
func (s *Store) Note(ctx context.Context, sc Scope, id string) (Note, error) {
	n, err := scanNote(s.pool.QueryRow(ctx, `SELECT `+noteColumns+` FROM notes WHERE id = $1 AND vault_id = $2`, id, sc.VaultID))
	return n, orNotFound(err, "note")
}

func titleTaken(title string) string { return fmt.Sprintf("a note named %q already exists", title) }

func (s *Store) CreateNote(ctx context.Context, sc Scope, in NewNote) (Note, error) {
	title := markdown.CleanTitle(in.Title)
	if title == "" {
		return Note{}, invalid("the title can't be empty")
	}
	id := in.ID
	if id == "" {
		id = uuid.NewString()
	}
	var story, epic, event, day *string
	if t := in.Tie; t != nil {
		switch t.Kind {
		case "story":
			story = &t.ID
		case "epic":
			epic = &t.ID
		case "event":
			if err := validDay(t.Day); err != nil {
				return Note{}, err
			}
			event, day = &t.ID, &t.Day
		default:
			return Note{}, invalid("a note is the notes of a story, an epic or an event")
		}
	}
	n, err := scanNote(s.pool.QueryRow(ctx,
		`INSERT INTO notes (id, vault_id, title, folder_id, content, story_id, epic_id, event_id, event_day)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date) RETURNING `+noteColumns,
		id, sc.VaultID, title, in.FolderID, in.Content, story, epic, event, day))
	if isConstraint(err, "notes_story_key") || isConstraint(err, "notes_epic_key") || isConstraint(err, "notes_event_key") {
		return Note{}, conflict("it has its notes already")
	}
	if err != nil {
		return Note{}, mapPgError(err, titleTaken(title))
	}
	return n, nil
}

// UpdateNote applies patch in one transaction. Renaming a note also rewrites the [[links]] that point
// to it; the notes changed that way are returned alongside the updated note.
func (s *Store) UpdateNote(ctx context.Context, sc Scope, id string, patch NotePatch) (Note, []Note, error) {
	// Autosave sends only the content: one statement is enough.
	if patch.Title == nil && !patch.Move && patch.Content != nil {
		n, err := scanNote(s.pool.QueryRow(ctx,
			`UPDATE notes SET content = $3, updated_at = now() WHERE id = $1 AND vault_id = $2 RETURNING `+noteColumns, id, sc.VaultID, *patch.Content))
		if errors.Is(err, pgx.ErrNoRows) {
			return Note{}, nil, notFound("note not found")
		}
		return n, nil, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Note{}, nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit

	current, err := scanNote(tx.QueryRow(ctx, `SELECT `+noteColumns+` FROM notes WHERE id = $1 AND vault_id = $2 FOR UPDATE`, id, sc.VaultID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Note{}, nil, notFound("note not found")
	}
	if err != nil {
		return Note{}, nil, err
	}

	// The row is locked and known to be in the vault: from here on the id is enough
	if patch.Content != nil {
		if _, err := tx.Exec(ctx, `UPDATE notes SET content = $2, updated_at = now() WHERE id = $1`, id, *patch.Content); err != nil {
			return Note{}, nil, err
		}
	}
	if patch.Move {
		if _, err := tx.Exec(ctx, `UPDATE notes SET folder_id = $2, updated_at = now() WHERE id = $1`, id, patch.FolderID); err != nil {
			return Note{}, nil, mapPgError(err, "")
		}
	}

	var changed []Note
	if patch.Title != nil {
		title := markdown.CleanTitle(*patch.Title)
		if title == "" {
			return Note{}, nil, invalid("the title can't be empty")
		}
		if title != current.Title {
			if _, err := tx.Exec(ctx, `UPDATE notes SET title = $2, updated_at = now() WHERE id = $1`, id, title); err != nil {
				return Note{}, nil, mapPgError(err, titleTaken(title))
			}
			if changed, err = rewriteLinks(ctx, tx, sc, id, current.Title, title); err != nil {
				return Note{}, nil, err
			}
		}
	}

	note, err := scanNote(tx.QueryRow(ctx, `SELECT `+noteColumns+` FROM notes WHERE id = $1`, id))
	if err != nil {
		return Note{}, nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Note{}, nil, err
	}
	return note, changed, nil
}

// rewriteLinks points [[oldTitle]] links at newTitle in every note of the vault and returns the other notes it changed.
func rewriteLinks(ctx context.Context, tx pgx.Tx, sc Scope, renamedID, oldTitle, newTitle string) ([]Note, error) {
	return rewriteNotes(ctx, tx, sc, oldTitle, renamedID, func(content string) string { return markdown.RenameLinks(content, oldTitle, newTitle) })
}

func (s *Store) DeleteNote(ctx context.Context, sc Scope, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM notes WHERE id = $1 AND vault_id = $2`, id, sc.VaultID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound("note not found")
	}
	return nil
}
