package store

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// Diagram is a diagram page of a vault's tree, for whoever reaches its folder. Version counts the saves of its drawing.
type Diagram struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	FolderID  *string   `json:"folderId"`
	Version   int       `json:"version"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// DiagramDoc is a diagram with its drawing, kept as the web app writes it.
type DiagramDoc struct {
	Diagram
	Doc json.RawMessage `json:"doc"`
}

type NewDiagram struct {
	ID       string
	Name     string
	FolderID *string
	// Doc is the drawing it starts with: none, an empty one
	Doc json.RawMessage
}

type DiagramPatch struct {
	Name *string
	// Move puts it in FolderID (nil: the root)
	Move     bool
	FolderID *string
}

// MaxDiagram is the most a diagram's drawing may weigh: shapes and lines are small, and icons are named, not drawn.
const MaxDiagram = 4 << 20

const diagramColumns = `id::text, name, folder_id::text, version, created_at, updated_at`

func scanDiagram(row pgx.Row) (Diagram, error) {
	var d Diagram
	err := row.Scan(&d.ID, &d.Name, &d.FolderID, &d.Version, &d.CreatedAt, &d.UpdatedAt)
	return d, err
}

func diagramTaken(name string) string {
	return fmt.Sprintf("a diagram named %q already exists", name)
}

// cleanDoc checks a drawing: a JSON object, not too big. None is an empty one.
func cleanDoc(doc json.RawMessage) (json.RawMessage, error) {
	doc = bytes.TrimSpace(doc)
	if len(doc) == 0 {
		return json.RawMessage(`{}`), nil
	}
	if len(doc) > MaxDiagram {
		return nil, invalid(fmt.Sprintf("the diagram is over %d MB", MaxDiagram>>20))
	}
	if doc[0] != '{' || !json.Valid(doc) {
		return nil, invalid("the diagram is not a drawing Ink can read")
	}
	return doc, nil
}

// Diagrams lists the vault's diagrams, without their drawings: all, or (folders not nil, for a guest) those in the
// folders given.
func (s *Store) Diagrams(ctx context.Context, sc Scope, folders *[]string) ([]Diagram, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+diagramColumns+` FROM diagrams WHERE vault_id = $1
		AND ($2::uuid[] IS NULL OR folder_id = ANY($2::uuid[])) ORDER BY lower(name)`, sc.VaultID, folders)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Diagram, error) { return scanDiagram(r) })
}

// DiagramDoc is a diagram with its drawing.
func (s *Store) DiagramDoc(ctx context.Context, sc Scope, id string) (DiagramDoc, error) {
	var d DiagramDoc
	err := s.pool.QueryRow(ctx, `SELECT `+diagramColumns+`, doc FROM diagrams WHERE id = $1 AND vault_id = $2`, id, sc.VaultID).
		Scan(&d.ID, &d.Name, &d.FolderID, &d.Version, &d.CreatedAt, &d.UpdatedAt, &d.Doc)
	return d, orNotFound(err, "diagram")
}

func (s *Store) CreateDiagram(ctx context.Context, sc Scope, in NewDiagram) (Diagram, error) {
	name, err := requireText(in.Name, 80, "the name")
	if err != nil {
		return Diagram{}, err
	}
	doc, err := cleanDoc(in.Doc)
	if err != nil {
		return Diagram{}, err
	}
	d, err := scanDiagram(s.pool.QueryRow(ctx, `INSERT INTO diagrams (id, vault_id, folder_id, name, doc, created_by, updated_by)
		VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING `+diagramColumns, newID(in.ID), sc.VaultID, in.FolderID, name, doc, sc.UserID))
	return d, mapErr(err, diagramTaken(name), "the folder doesn't exist")
}

// UpdateDiagram renames or moves a diagram. Renaming points the links and embeds that name it at the new name, in the
// same transaction, and returns the notes it changed.
func (s *Store) UpdateDiagram(ctx context.Context, sc Scope, id string, p DiagramPatch) (Diagram, []Note, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Diagram{}, nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit
	old, err := scanDiagram(tx.QueryRow(ctx, `SELECT `+diagramColumns+` FROM diagrams WHERE id = $1 AND vault_id = $2 FOR UPDATE`, id, sc.VaultID))
	if err != nil {
		return old, nil, orNotFound(err, "diagram")
	}
	name, folder := old.Name, old.FolderID
	if p.Name != nil {
		if name, err = requireText(*p.Name, 80, "the name"); err != nil {
			return old, nil, err
		}
	}
	if p.Move {
		folder = p.FolderID
	}
	d, err := scanDiagram(tx.QueryRow(ctx, `UPDATE diagrams SET name = $3, folder_id = $4, updated_at = now()
		WHERE id = $1 AND vault_id = $2 RETURNING `+diagramColumns, id, sc.VaultID, name, folder))
	if err != nil {
		return d, nil, mapErr(orNotFound(err, "diagram"), diagramTaken(name), "the folder doesn't exist")
	}
	var changed []Note
	if d.Name != old.Name {
		if changed, err = renamePageLinks(ctx, tx, sc, id, old.Name, d.Name); err != nil {
			return d, nil, err
		}
	}
	return d, changed, tx.Commit(ctx)
}

// SaveDiagram replaces a diagram's drawing, if it is still the version the change was made from (base); if someone
// saved it meanwhile, it is a conflict and nothing changes.
func (s *Store) SaveDiagram(ctx context.Context, sc Scope, id string, base int, doc json.RawMessage) (Diagram, error) {
	doc, err := cleanDoc(doc)
	if err != nil {
		return Diagram{}, err
	}
	d, err := scanDiagram(s.pool.QueryRow(ctx, `UPDATE diagrams SET doc = $3, version = version + 1, updated_by = $4, updated_at = now()
		WHERE id = $1 AND vault_id = $2 AND version = $5 RETURNING `+diagramColumns, id, sc.VaultID, doc, sc.UserID, base))
	if err == nil || !errors.Is(err, pgx.ErrNoRows) {
		return d, err
	}
	if _, err := s.DiagramDoc(ctx, sc, id); err != nil {
		return Diagram{}, err
	}
	return Diagram{}, conflict("someone else saved the diagram meanwhile")
}

func (s *Store) DeleteDiagram(ctx context.Context, sc Scope, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM diagrams WHERE id = $1 AND vault_id = $2`, id, sc.VaultID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound("diagram not found")
	}
	return nil
}
