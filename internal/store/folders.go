package store

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Thrashy190/ink/internal/markdown"
)

type NewFolder struct {
	ID       string
	Name     string
	ParentID *string
}

// FolderPatch lists the changes to make to a folder. Nil fields are left alone.
type FolderPatch struct {
	Name *string
	// Move applies ParentID, where nil means the root of the vault.
	Move     bool
	ParentID *string
}

// Folder is one folder of the vault.
func (s *Store) Folder(ctx context.Context, sc Scope, id string) (Folder, error) {
	f, err := scanFolder(s.pool.QueryRow(ctx, `SELECT `+folderColumns+` FROM folders WHERE id = $1 AND vault_id = $2`, id, sc.VaultID))
	return f, orNotFound(err, "folder")
}

func folderTaken(name string) string {
	return fmt.Sprintf("a folder named %q already exists there", name)
}

func (s *Store) CreateFolder(ctx context.Context, sc Scope, in NewFolder) (Folder, error) {
	name := markdown.CleanFolderName(in.Name)
	if name == "" {
		return Folder{}, invalid("the folder name can't be empty")
	}
	id := in.ID
	if id == "" {
		id = uuid.NewString()
	}
	f, err := scanFolder(s.pool.QueryRow(ctx,
		`INSERT INTO folders (id, vault_id, name, parent_id) VALUES ($1, $2, $3, $4) RETURNING `+folderColumns, id, sc.VaultID, name, in.ParentID))
	if err != nil {
		return Folder{}, mapPgError(err, folderTaken(name))
	}
	return f, nil
}

func (s *Store) UpdateFolder(ctx context.Context, sc Scope, id string, patch FolderPatch) (Folder, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Folder{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit

	current, err := scanFolder(tx.QueryRow(ctx, `SELECT `+folderColumns+` FROM folders WHERE id = $1 AND vault_id = $2 FOR UPDATE`, id, sc.VaultID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Folder{}, notFound("folder not found")
	}
	if err != nil {
		return Folder{}, err
	}

	// The row is locked and known to be in the vault: from here on the id is enough. A new parent must be in the same
	// vault too, which the folders_parent_fkey key checks.
	if patch.Move {
		if patch.ParentID != nil {
			inside, err := isWithin(ctx, tx, *patch.ParentID, id)
			if err != nil {
				return Folder{}, err
			}
			if inside {
				return Folder{}, invalid("a folder can't be moved inside itself")
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE folders SET parent_id = $2, updated_at = now() WHERE id = $1`, id, patch.ParentID); err != nil {
			return Folder{}, mapPgError(err, folderTaken(current.Name))
		}
	}
	if patch.Name != nil {
		name := markdown.CleanFolderName(*patch.Name)
		if name == "" {
			return Folder{}, invalid("the folder name can't be empty")
		}
		if _, err := tx.Exec(ctx, `UPDATE folders SET name = $2, updated_at = now() WHERE id = $1`, id, name); err != nil {
			return Folder{}, mapPgError(err, folderTaken(name))
		}
	}

	f, err := scanFolder(tx.QueryRow(ctx, `SELECT `+folderColumns+` FROM folders WHERE id = $1`, id))
	if err != nil {
		return Folder{}, err
	}
	return f, tx.Commit(ctx)
}

// isWithin reports whether folder is ancestor itself or one of its ancestors.
func isWithin(ctx context.Context, tx pgx.Tx, folder, ancestor string) (bool, error) {
	var inside bool
	err := tx.QueryRow(ctx, `
		WITH RECURSIVE chain AS (
			SELECT id, parent_id FROM folders WHERE id = $1
			UNION ALL
			SELECT f.id, f.parent_id FROM folders f JOIN chain c ON f.id = c.parent_id
		)
		SELECT EXISTS (SELECT 1 FROM chain WHERE id = $2)`, folder, ancestor).Scan(&inside)
	return inside, err
}

// DeleteFolder removes a folder with everything inside it.
func (s *Store) DeleteFolder(ctx context.Context, sc Scope, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM folders WHERE id = $1 AND vault_id = $2`, id, sc.VaultID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound("folder not found")
	}
	return nil
}
