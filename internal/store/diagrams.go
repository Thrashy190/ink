package store

import (
	"bytes"
	"context"
	"encoding/json"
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
// saved it meanwhile, it is a conflict and nothing changes. The drawing it replaces is kept as a version when the
// last one is older than sessionGap: once each time someone sits down to draw.
func (s *Store) SaveDiagram(ctx context.Context, sc Scope, id string, base int, doc json.RawMessage) (Diagram, error) {
	doc, err := cleanDoc(doc)
	if err != nil {
		return Diagram{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Diagram{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit
	var version int
	if err := tx.QueryRow(ctx, `SELECT version FROM diagrams WHERE id = $1 AND vault_id = $2 FOR UPDATE`, id, sc.VaultID).Scan(&version); err != nil {
		return Diagram{}, orNotFound(err, "diagram")
	}
	if version != base {
		return Diagram{}, conflict("someone else saved the diagram meanwhile")
	}
	if err := keepDiagramVersion(ctx, tx, sc, id, false); err != nil {
		return Diagram{}, err
	}
	d, err := scanDiagram(tx.QueryRow(ctx, `UPDATE diagrams SET doc = $3, version = version + 1, updated_by = $4, updated_at = now()
		WHERE id = $1 AND vault_id = $2 RETURNING `+diagramColumns, id, sc.VaultID, doc, sc.UserID))
	if err != nil {
		return Diagram{}, err
	}
	return d, tx.Commit(ctx)
}

// keepDiagramVersion keeps a diagram's drawing as it is now, as a version, if its last version is older than
// sessionGap (or force). An empty drawing is nothing to go back to.
func keepDiagramVersion(ctx context.Context, tx pgx.Tx, sc Scope, id string, force bool) error {
	_, err := tx.Exec(ctx, `INSERT INTO diagram_versions (vault_id, diagram_id, doc, user_id)
		SELECT vault_id, id, doc, $3 FROM diagrams d WHERE id = $1 AND vault_id = $2 AND doc <> '{}'
		AND ($4 OR NOT EXISTS (SELECT 1 FROM diagram_versions v WHERE v.diagram_id = d.id AND v.created_at > now() - $5 * interval '1 second'))`,
		id, sc.VaultID, sc.UserID, force, int64(sessionGap.Seconds()))
	return err
}

// DiagramVersion is an earlier drawing of a diagram; Doc only when one is asked for.
type DiagramVersion struct {
	ID        int64           `json:"id"`
	Size      int             `json:"size"`
	User      *Person         `json:"user"`
	CreatedAt time.Time       `json:"createdAt"`
	Doc       json.RawMessage `json:"doc,omitempty"`
}

func scanDiagramVersion(row pgx.Row, extra ...any) (DiagramVersion, error) {
	var v DiagramVersion
	var userID, username, displayName *string
	err := row.Scan(append([]any{&v.ID, &v.Size, &userID, &username, &displayName, &v.CreatedAt}, extra...)...)
	if userID != nil {
		v.User = &Person{ID: *userID, Username: *username, DisplayName: *displayName}
	}
	return v, err
}

const diagramVersionColumns = `v.id, octet_length(v.doc::text), u.id::text, u.username, u.display_name, v.created_at`

// DiagramVersions lists a diagram's earlier drawings, newest first.
func (s *Store) DiagramVersions(ctx context.Context, sc Scope, id string) ([]DiagramVersion, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+diagramVersionColumns+` FROM diagram_versions v LEFT JOIN users u ON u.id = v.user_id
		WHERE v.diagram_id = $1 AND v.vault_id = $2 ORDER BY v.id DESC`, id, sc.VaultID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (DiagramVersion, error) { return scanDiagramVersion(r) })
}

// DiagramVersionDoc is one earlier drawing of a diagram, with the drawing.
func (s *Store) DiagramVersionDoc(ctx context.Context, sc Scope, id string, version int64) (DiagramVersion, error) {
	var doc json.RawMessage
	v, err := scanDiagramVersion(s.pool.QueryRow(ctx, `SELECT `+diagramVersionColumns+`, v.doc FROM diagram_versions v LEFT JOIN users u ON u.id = v.user_id
		WHERE v.id = $3 AND v.diagram_id = $1 AND v.vault_id = $2`, id, sc.VaultID, version), &doc)
	v.Doc = doc
	return v, orNotFound(err, "version")
}

// RestoreDiagramVersion puts an earlier drawing back, keeping the one it replaces as a version first.
func (s *Store) RestoreDiagramVersion(ctx context.Context, sc Scope, id string, version int64) (Diagram, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Diagram{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit
	var doc json.RawMessage
	if err := tx.QueryRow(ctx, `SELECT doc FROM diagram_versions WHERE id = $3 AND diagram_id = $1 AND vault_id = $2`, id, sc.VaultID, version).Scan(&doc); err != nil {
		return Diagram{}, orNotFound(err, "version")
	}
	if err := keepDiagramVersion(ctx, tx, sc, id, true); err != nil {
		return Diagram{}, err
	}
	d, err := scanDiagram(tx.QueryRow(ctx, `UPDATE diagrams SET doc = $3, version = version + 1, updated_by = $4, updated_at = now()
		WHERE id = $1 AND vault_id = $2 RETURNING `+diagramColumns, id, sc.VaultID, doc, sc.UserID))
	if err != nil {
		return Diagram{}, orNotFound(err, "diagram")
	}
	return d, tx.Commit(ctx)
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
