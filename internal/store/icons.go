package store

import (
	"context"
	"errors"
	"path"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Thrashy190/ink/internal/markdown"
)

// DiagramIcon is an image someone in the vault uploaded to draw with in its diagrams. Its file is on disk
// (internal/files), next to attachments'.
type DiagramIcon struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Mime      string    `json:"mime"`
	Size      int64     `json:"size"`
	CreatedBy *string   `json:"createdBy"`
	CreatedAt time.Time `json:"createdAt"`
}

// MaxDiagramIcons is how many icons a vault keeps, so uploads can't fill the disk unseen.
const MaxDiagramIcons = 2000

const iconColumns = `id::text, name, mime, size, created_by::text, created_at`

func scanIcon(row pgx.Row) (DiagramIcon, error) {
	var i DiagramIcon
	err := row.Scan(&i.ID, &i.Name, &i.Mime, &i.Size, &i.CreatedBy, &i.CreatedAt)
	return i, err
}

// CleanIconName names an icon after its file, without the extension: "Arch_Amazon-EC2_64.png" is "Arch_Amazon-EC2_64".
func CleanIconName(file string) string {
	base := path.Base(strings.ReplaceAll(file, "\\", "/"))
	base = markdown.CleanTitle(strings.TrimSuffix(base, path.Ext(base)))
	if r := []rune(base); len(r) > 120 {
		base = string(r[:120])
	}
	if strings.TrimSpace(base) == "" || base == "." {
		return "icon"
	}
	return base
}

func (s *Store) DiagramIcons(ctx context.Context, sc Scope) ([]DiagramIcon, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+iconColumns+` FROM diagram_icons WHERE vault_id = $1 ORDER BY lower(name), created_at`, sc.VaultID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (DiagramIcon, error) { return scanIcon(r) })
}

func (s *Store) DiagramIcon(ctx context.Context, sc Scope, id string) (DiagramIcon, error) {
	i, err := scanIcon(s.pool.QueryRow(ctx, `SELECT `+iconColumns+` FROM diagram_icons WHERE id = $1 AND vault_id = $2`, id, sc.VaultID))
	return i, orNotFound(err, "icon")
}

// CreateDiagramIcon records an icon whose file is saved, as the person's in the scope. A vault with MaxDiagramIcons
// takes no more.
func (s *Store) CreateDiagramIcon(ctx context.Context, sc Scope, id, name, mime string, size int64) (DiagramIcon, error) {
	i, err := scanIcon(s.pool.QueryRow(ctx, `INSERT INTO diagram_icons (id, vault_id, name, mime, size, created_by)
		SELECT $1, $2, $3, $4, $5, $6 WHERE (SELECT count(*) FROM diagram_icons WHERE vault_id = $2) < $7
		RETURNING `+iconColumns, id, sc.VaultID, CleanIconName(name), mime, size, sc.UserID, MaxDiagramIcons))
	if errors.Is(err, pgx.ErrNoRows) {
		return DiagramIcon{}, conflict("this vault has as many icons as it can keep; delete some first")
	}
	return i, mapErr(err, "", "")
}

// DeleteDiagramIcon deletes an icon. Diagrams that use it draw a plain square in its place. Who may delete it (whoever
// uploaded it, and the vault's owners) is the handler's to check.
func (s *Store) DeleteDiagramIcon(ctx context.Context, sc Scope, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM diagram_icons WHERE id = $1 AND vault_id = $2`, id, sc.VaultID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound("icon not found")
	}
	return nil
}
