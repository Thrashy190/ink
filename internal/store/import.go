package store

import (
	"context"
	"errors"
	"fmt"
	"path"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Thrashy190/ink/internal/markdown"
)

// Importing another app's notes, such as an Obsidian vault: its folders, notes and attachments go into a new folder at
// the root, named after what was imported. Titles in Ink are unique in the vault, and in Obsidian only in a folder: a
// title already taken gets " (2)", and the links in what was imported follow it, as links by path ([[Projects/Plan]])
// and to attachments do.

// ImportNote is a note to import: its path in what was imported ("Projects/Plan.md") and its text.
type ImportNote struct {
	Path    string
	Content string
}

// ImportFile is an attachment to import, whose file the caller saved already under ID; Ext is its type's ("jpg").
type ImportFile struct {
	Path string
	ID   string
	Mime string
	Ext  string
	Size int64
}

// Renamed is a title or a name an import had to change: taken already in the vault, or by another imported note.
type Renamed struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type ImportResult struct {
	Folder      Folder    `json:"folder"`
	Notes       int       `json:"notes"`
	Attachments int       `json:"attachments"`
	Renamed     []Renamed `json:"renamed"`
}

// Import puts notes and attachments into a new folder at the vault's root named name, in one transaction.
func (s *Store) Import(ctx context.Context, sc Scope, name string, notes []ImportNote, files []ImportFile) (ImportResult, error) {
	res := ImportResult{Renamed: []Renamed{}}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return res, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit

	// The folder it all goes in: a name no other folder at the root has
	base := markdown.CleanFolderName(name)
	if base == "" {
		base = "Imported"
	}
	taken, err := names(ctx, tx, `SELECT lower(name) FROM folders WHERE vault_id = $1 AND parent_id IS NULL`, sc.VaultID)
	if err != nil {
		return res, err
	}
	root := free(base, taken, func(b string, n int) string { return fmt.Sprintf("%s %d", b, n) })
	if res.Folder, err = scanFolder(tx.QueryRow(ctx, `INSERT INTO folders (id, vault_id, name, parent_id) VALUES ($1, $2, $3, NULL) RETURNING `+folderColumns,
		uuid.NewString(), sc.VaultID, root)); err != nil {
		return res, mapPgError(err, folderTaken(root))
	}

	// Its folders, as the paths of what is imported name them
	folderIDs := map[string]string{"": res.Folder.ID}
	var folderOf func(dir string) (string, error)
	folderOf = func(dir string) (string, error) {
		key := strings.ToLower(dir)
		if id, ok := folderIDs[key]; ok {
			return id, nil
		}
		parent, err := folderOf(parentDir(dir))
		if err != nil {
			return "", err
		}
		name := markdown.CleanFolderName(path.Base(dir))
		if name == "" {
			name = "Folder"
		}
		var id string
		// Two folders that differ only in case are one here
		err = tx.QueryRow(ctx, `INSERT INTO folders (id, vault_id, name, parent_id) VALUES ($1, $2, $3, $4)
			ON CONFLICT DO NOTHING RETURNING id::text`, uuid.NewString(), sc.VaultID, name, parent).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			err = tx.QueryRow(ctx, `SELECT id::text FROM folders WHERE vault_id = $1 AND parent_id = $2 AND lower(name) = lower($3)`, sc.VaultID, parent, name).Scan(&id)
		}
		if err != nil {
			return "", err
		}
		folderIDs[key] = id
		return id, nil
	}

	// Titles and names: free ones, and what each link in the imported notes now names
	titles, err := names(ctx, tx, `SELECT lower(title) FROM notes WHERE vault_id = $1`, sc.VaultID)
	if err != nil {
		return res, err
	}
	fileNames, err := names(ctx, tx, `SELECT lower(name) FROM attachments WHERE vault_id = $1`, sc.VaultID)
	if err != nil {
		return res, err
	}
	byTitle := map[string]string{} // the title a note had, in lower case → its title here (the first, when several had it)
	byPath := map[string]string{}  // its path without .md, in lower case → its title here
	finalTitles := make([]string, len(notes))
	for i, n := range notes {
		title := markdown.CleanTitle(strings.TrimSuffix(path.Base(n.Path), path.Ext(n.Path)))
		if title == "" {
			title = "Untitled"
		}
		final := free(title, titles, func(b string, n int) string { return fmt.Sprintf("%s (%d)", b, n) })
		if final != title {
			res.Renamed = append(res.Renamed, Renamed{From: n.Path, To: final})
		}
		finalTitles[i] = final
		if _, ok := byTitle[markdown.TitleKey(title)]; !ok {
			byTitle[markdown.TitleKey(title)] = final
		}
		byPath[strings.ToLower(strings.TrimSuffix(n.Path, path.Ext(n.Path)))] = final
	}
	fileByName, fileByPath := map[string]string{}, map[string]string{}
	finalNames := make([]string, len(files))
	for i, f := range files {
		name := CleanFileName(path.Base(f.Path), f.Ext)
		final := free(name, fileNames, func(b string, n int) string {
			e := path.Ext(b)
			return fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(b, e), n, e)
		})
		if final != name {
			res.Renamed = append(res.Renamed, Renamed{From: f.Path, To: final})
		}
		finalNames[i] = final
		if _, ok := fileByName[strings.ToLower(path.Base(f.Path))]; !ok {
			fileByName[strings.ToLower(path.Base(f.Path))] = final
		}
		fileByPath[strings.ToLower(f.Path)] = final
	}
	relink := func(target string) (string, bool) {
		t := strings.ToLower(strings.TrimSpace(target))
		if to, ok := fileByPath[t]; ok {
			return to, true
		}
		if to, ok := fileByName[t]; ok && !strings.Contains(t, "/") {
			return to, to != target
		}
		t = strings.TrimSuffix(t, ".md")
		if strings.Contains(t, "/") {
			if to, ok := byPath[strings.TrimPrefix(t, "/")]; ok {
				return to, true
			}
			for p, to := range byPath {
				if strings.HasSuffix(p, "/"+t) {
					return to, true
				}
			}
			return "", false
		}
		if to, ok := byTitle[t]; ok {
			return to, to != target
		}
		return "", false
	}

	for i, f := range files {
		folder, err := folderOf(parentDir(f.Path))
		if err != nil {
			return res, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO attachments (id, vault_id, folder_id, name, mime, size, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
			f.ID, sc.VaultID, folder, finalNames[i], f.Mime, f.Size, sc.UserID); err != nil {
			return res, err
		}
		res.Attachments++
	}
	for i, n := range notes {
		folder, err := folderOf(parentDir(n.Path))
		if err != nil {
			return res, err
		}
		content := markdown.RewriteLinks(n.Content, relink)
		if _, err := tx.Exec(ctx, `INSERT INTO notes (id, vault_id, title, folder_id, content) VALUES ($1, $2, $3, $4, $5)`,
			uuid.NewString(), sc.VaultID, finalTitles[i], folder, content); err != nil {
			return res, mapPgError(err, titleTaken(finalTitles[i]))
		}
		res.Notes++
	}
	return res, tx.Commit(ctx)
}

func parentDir(p string) string {
	d := path.Dir(p)
	if d == "." || d == "/" {
		return ""
	}
	return d
}

// names collects the lower-cased names a query returns, as a set.
func names(ctx context.Context, tx pgx.Tx, q string, args ...any) (map[string]bool, error) {
	rows, err := tx.Query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, pgx.RowTo[string])
	set := make(map[string]bool, len(list))
	for _, n := range list {
		set[n] = true
	}
	return set, err
}

// free is name, or the first of next(name, 2), next(name, 3)… that is not taken; it takes it.
func free(name string, taken map[string]bool, next func(string, int) string) string {
	try := name
	for n := 2; taken[strings.ToLower(try)]; n++ {
		try = next(name, n)
	}
	taken[strings.ToLower(try)] = true
	return try
}
