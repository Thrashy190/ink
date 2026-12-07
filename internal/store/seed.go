package store

import (
	"context"
	"embed"
	"log/slog"
	"strings"

	"github.com/google/uuid"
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

// SeedIfNeeded adds the welcome notes once, the first time the API starts on an empty database.
// Deleting them later doesn't bring them back.
func (s *Store) SeedIfNeeded(ctx context.Context) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit

	var seeded, hasNotes bool
	if err := tx.QueryRow(ctx, `SELECT
		EXISTS (SELECT 1 FROM app_meta WHERE key = 'seeded'),
		EXISTS (SELECT 1 FROM notes)`).Scan(&seeded, &hasNotes); err != nil {
		return err
	}
	if seeded {
		return nil
	}
	if !hasNotes {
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
			if _, err := tx.Exec(ctx, `INSERT INTO folders (id, name, parent_id) VALUES ($1, $2, $3)`, id, name, parent); err != nil {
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
			if _, err := tx.Exec(ctx, `INSERT INTO notes (id, title, folder_id, content) VALUES ($1, $2, $3, $4)`,
				uuid.NewString(), n.title, folder, string(content)); err != nil {
				return err
			}
		}
		slog.Info("added the welcome notes", "notes", len(seedNotes))
	}
	if _, err := tx.Exec(ctx, `INSERT INTO app_meta (key, value) VALUES ('seeded', now()::text)`); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
