package store

import (
	"context"
	"embed"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

//go:embed seed/*.md
var seedFiles embed.FS

// seedNotes are the welcome notes. Folder is a path such as "Projects/Atlas"; empty means the root.
var seedNotes = []struct {
	folder, title, file string
}{
	{"", "Welcome to Ink", "welcome.md"},
	{"Guides", "Writing in Ink", "writing.md"},
	{"Guides", "Linking notes", "linking.md"},
	{"Projects", "Project Atlas", "project-atlas.md"},
	{"Projects/Atlas", "Atlas kickoff", "atlas-kickoff.md"},
	{"Ideas", "Ideas inbox", "ideas-inbox.md"},
}

// SeedNewAccounts says whether each new account's first vault starts with the welcome notes (INK_SEED).
func (s *Store) SeedNewAccounts(on bool) { s.seed = on }

// seedVault adds the welcome notes to a new vault.
func seedVault(ctx context.Context, tx pgx.Tx, vaultID string) error {
	folders := map[string]string{}
	var folderFor func(path string) (*string, error)
	folderFor = func(path string) (*string, error) {
		if path == "" {
			return nil, nil
		}
		if id, ok := folders[path]; ok {
			return &id, nil
		}
		parentPath, name := "", path
		if i := strings.LastIndexByte(path, '/'); i >= 0 {
			parentPath, name = path[:i], path[i+1:]
		}
		parent, err := folderFor(parentPath)
		if err != nil {
			return nil, err
		}
		id := uuid.NewString()
		if _, err := tx.Exec(ctx, `INSERT INTO folders (id, vault_id, name, parent_id) VALUES ($1, $2, $3, $4)`, id, vaultID, name, parent); err != nil {
			return nil, err
		}
		folders[path] = id
		return &id, nil
	}
	for _, n := range seedNotes {
		folder, err := folderFor(n.folder)
		if err != nil {
			return err
		}
		content, err := seedFiles.ReadFile("seed/" + n.file)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO notes (id, vault_id, title, folder_id, content) VALUES ($1, $2, $3, $4, $5)`,
			uuid.NewString(), vaultID, n.title, folder, string(content)); err != nil {
			return err
		}
	}
	return nil
}
