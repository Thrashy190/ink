// Package store keeps vaults, with their notes, folders, tasks, events and boards, and accounts in Postgres.
package store

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Note struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	FolderID  *string   `json:"folderId"`
	Content   string    `json:"content"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
	// Tie is what the note is the notes of, if anything: a story, an epic, or an event on a day
	Tie *NoteTie `json:"tie,omitempty"`
}

// NoteTie is what a note is tied to: Kind "story", "epic" or "event" and its ID; for an event, the Day.
type NoteTie struct {
	Kind string `json:"kind"`
	ID   string `json:"id"`
	Day  string `json:"day,omitempty"`
}

type Folder struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	ParentID  *string   `json:"parentId"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// Tree is what the web app loads when it opens a vault: its folders and every note.
type Tree struct {
	Folders     []Folder     `json:"folders"`
	Notes       []Note       `json:"notes"`
	Attachments []Attachment `json:"attachments"`
	// Boards, Calendars and Diagrams are the pages of the tree
	Boards    []Board    `json:"boards"`
	Calendars []Calendar `json:"calendars"`
	Diagrams  []Diagram  `json:"diagrams"`
}

var (
	ErrNotFound = errors.New("not found")
	ErrConflict = errors.New("conflict")
	ErrInvalid  = errors.New("invalid")
)

// Error carries a message for the person using the app and one of the Err* kinds above.
type Error struct {
	Kind error
	Msg  string
}

func (e *Error) Error() string { return e.Msg }
func (e *Error) Unwrap() error { return e.Kind }

func notFound(msg string) error { return &Error{ErrNotFound, msg} }
func conflict(msg string) error { return &Error{ErrConflict, msg} }
func invalid(msg string) error  { return &Error{ErrInvalid, msg} }

// mapPgError turns constraint violations on notes and folders into errors the HTTP layer can report.
func mapPgError(err error, uniqueMsg string) error {
	return mapErr(err, uniqueMsg, "the folder doesn't exist")
}

// mapErr turns constraint violations into errors the HTTP layer can report: uniqueMsg for a duplicate,
// missingMsg for a reference to a row that doesn't exist (or, on delete, a row still referenced).
func mapErr(err error, uniqueMsg, missingMsg string) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch {
		case pgErr.Code == "23505" && strings.HasSuffix(pgErr.ConstraintName, "_pkey"):
			return conflict("an item with this id already exists")
		case pgErr.Code == "23505":
			return conflict(uniqueMsg)
		case pgErr.Code == "23503":
			return invalid(missingMsg)
		case pgErr.Code == "23514", pgErr.Code == "22007", pgErr.Code == "22008":
			return invalid("some of the values are not valid")
		}
	}
	return err
}

// isConstraint is whether err is a Postgres error about the constraint or unique index named.
func isConstraint(err error, name string) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.ConstraintName == name
}

func isPgCode(err error, code string) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == code
}

type Store struct {
	pool *pgxpool.Pool
	seed bool
}

// Open connects to Postgres, waiting up to 30 seconds for it to accept connections.
func Open(ctx context.Context, url string) (*Store, error) {
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	deadline := time.Now().Add(30 * time.Second)
	for {
		err = pool.Ping(ctx)
		if err == nil {
			return &Store{pool: pool}, nil
		}
		if time.Now().After(deadline) {
			pool.Close()
			return nil, fmt.Errorf("database unreachable: %w", err)
		}
		slog.Info("waiting for the database", "err", err)
		select {
		case <-ctx.Done():
			pool.Close()
			return nil, ctx.Err()
		case <-time.After(time.Second):
		}
	}
}

func (s *Store) Close() { s.pool.Close() }

func (s *Store) Ping(ctx context.Context) error { return s.pool.Ping(ctx) }

const (
	noteColumns   = `id::text, title, folder_id::text, content, created_at, updated_at, story_id::text, epic_id::text, event_id::text, event_day::text`
	folderColumns = `id::text, name, parent_id::text, created_at, updated_at`
)

func scanNote(row pgx.Row) (Note, error) {
	var n Note
	var story, epic, event, day *string
	err := row.Scan(&n.ID, &n.Title, &n.FolderID, &n.Content, &n.CreatedAt, &n.UpdatedAt, &story, &epic, &event, &day)
	switch {
	case story != nil:
		n.Tie = &NoteTie{Kind: "story", ID: *story}
	case epic != nil:
		n.Tie = &NoteTie{Kind: "epic", ID: *epic}
	case event != nil && day != nil:
		n.Tie = &NoteTie{Kind: "event", ID: *event, Day: *day}
	}
	return n, err
}

func scanFolder(row pgx.Row) (Folder, error) {
	var f Folder
	err := row.Scan(&f.ID, &f.Name, &f.ParentID, &f.CreatedAt, &f.UpdatedAt)
	return f, err
}

func collectNote(row pgx.CollectableRow) (Note, error)     { return scanNote(row) }
func collectFolder(row pgx.CollectableRow) (Folder, error) { return scanFolder(row) }

func (s *Store) Tree(ctx context.Context, sc Scope) (Tree, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+folderColumns+` FROM folders WHERE vault_id = $1 ORDER BY lower(name)`, sc.VaultID)
	if err != nil {
		return Tree{}, err
	}
	folders, err := pgx.CollectRows(rows, collectFolder)
	if err != nil {
		return Tree{}, err
	}
	rows, err = s.pool.Query(ctx, `SELECT `+noteColumns+` FROM notes WHERE vault_id = $1 ORDER BY lower(title)`, sc.VaultID)
	if err != nil {
		return Tree{}, err
	}
	notes, err := pgx.CollectRows(rows, collectNote)
	if err != nil {
		return Tree{}, err
	}
	if folders == nil {
		folders = []Folder{}
	}
	if notes == nil {
		notes = []Note{}
	}
	attachments, err := s.Attachments(ctx, sc)
	if err != nil {
		return Tree{}, err
	}
	if attachments == nil {
		attachments = []Attachment{}
	}
	rows, err = s.pool.Query(ctx, `SELECT `+boardColumns+` FROM boards WHERE vault_id = $1 AND place = 'tree' ORDER BY lower(name)`, sc.VaultID)
	if err != nil {
		return Tree{}, err
	}
	boards, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (Board, error) { return scanBoard(r) })
	if err != nil {
		return Tree{}, err
	}
	calendars, err := s.Calendars(ctx, sc, nil)
	if err != nil {
		return Tree{}, err
	}
	diagrams, err := s.Diagrams(ctx, sc, nil)
	if err != nil {
		return Tree{}, err
	}
	return Tree{Folders: folders, Notes: notes, Attachments: attachments, Boards: emptyIfNil(boards), Calendars: emptyIfNil(calendars),
		Diagrams: emptyIfNil(diagrams)}, nil
}

func emptyIfNil[T any](list []T) []T {
	if list == nil {
		return []T{}
	}
	return list
}
