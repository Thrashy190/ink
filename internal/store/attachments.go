package store

import (
	"context"
	"encoding/json"
	"fmt"
	"path"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Thrashy190/ink/internal/markdown"

	"github.com/google/uuid"
)

// Attachment is an image or a PDF in a vault's tree. Its file is on disk (internal/files).
type Attachment struct {
	ID        string    `json:"id"`
	FolderID  *string   `json:"folderId"`
	Name      string    `json:"name"`
	Mime      string    `json:"mime"`
	Size      int64     `json:"size"`
	CreatedAt time.Time `json:"createdAt"`
}

type NewAttachment struct {
	ID        string
	FolderID  *string
	Name      string
	Mime      string
	Size      int64
	CreatedBy string
}

const attachmentColumns = `id::text, folder_id::text, name, mime, size, created_at`

func scanAttachment(row pgx.Row) (Attachment, error) {
	var a Attachment
	err := row.Scan(&a.ID, &a.FolderID, &a.Name, &a.Mime, &a.Size, &a.CreatedAt)
	return a, err
}

// fileExt matches the extensions attachments are known by, so "scan.jpeg" becomes "scan.jpg", not "scan.jpeg.jpg".
var fileExt = regexp.MustCompile(`(?i)\.(png|jpe?g|gif|webp|pdf)$`)

// CleanFileName keeps a file's name as a title is kept, with the extension its type calls for.
func CleanFileName(name, ext string) string {
	base := path.Base(strings.ReplaceAll(name, "\\", "/"))
	base = markdown.CleanTitle(fileExt.ReplaceAllString(base, ""))
	if base == "" || base == "." {
		base = "file"
	}
	if r := []rune(base); len(r) > 150 {
		base = string(r[:150])
	}
	return base + ext
}

func (s *Store) Attachments(ctx context.Context, sc Scope) ([]Attachment, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+attachmentColumns+` FROM attachments WHERE vault_id = $1 ORDER BY lower(name)`, sc.VaultID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Attachment, error) { return scanAttachment(r) })
}

func (s *Store) Attachment(ctx context.Context, sc Scope, id string) (Attachment, error) {
	a, err := scanAttachment(s.pool.QueryRow(ctx, `SELECT `+attachmentColumns+` FROM attachments WHERE id = $1 AND vault_id = $2`, id, sc.VaultID))
	return a, orNotFound(err, "attachment")
}

// CreateAttachment records an attachment whose file is saved. A name taken in the vault gets a number: "photo 2.png".
func (s *Store) CreateAttachment(ctx context.Context, sc Scope, in NewAttachment) (Attachment, error) {
	ext := path.Ext(in.Name)
	base := strings.TrimSuffix(in.Name, ext)
	var by *string
	if in.CreatedBy != "" {
		by = &in.CreatedBy
	}
	for i := 1; i < 1000; i++ {
		name := in.Name
		if i > 1 {
			name = fmt.Sprintf("%s %d%s", base, i, ext)
		}
		a, err := scanAttachment(s.pool.QueryRow(ctx, `INSERT INTO attachments (id, vault_id, folder_id, name, mime, size, created_by)
			VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING `+attachmentColumns, in.ID, sc.VaultID, in.FolderID, name, in.Mime, in.Size, by))
		if err == nil {
			return a, nil
		}
		if !isPgCode(err, "23505") || strings.Contains(err.Error(), "_pkey") {
			return Attachment{}, mapErr(err, "", "the folder doesn't exist")
		}
	}
	return Attachment{}, conflict("no free name for the file")
}

// AttachmentPatch renames or moves an attachment. Move applies FolderID, where nil means the root.
type AttachmentPatch struct {
	Name     *string
	Move     bool
	FolderID *string
}

// UpdateAttachment renames or moves an attachment. Renaming rewrites the links and embeds that name it, in one
// transaction, and returns the notes it changed; the extension stays.
func (s *Store) UpdateAttachment(ctx context.Context, sc Scope, id string, p AttachmentPatch) (Attachment, []Note, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Attachment{}, nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	current, err := scanAttachment(tx.QueryRow(ctx, `SELECT `+attachmentColumns+` FROM attachments WHERE id = $1 AND vault_id = $2 FOR UPDATE`, id, sc.VaultID))
	if err != nil {
		return Attachment{}, nil, orNotFound(err, "attachment")
	}
	if p.Move {
		if _, err := tx.Exec(ctx, `UPDATE attachments SET folder_id = $2 WHERE id = $1`, id, p.FolderID); err != nil {
			return Attachment{}, nil, mapErr(err, "", "the folder doesn't exist")
		}
	}
	var changed []Note
	if p.Name != nil {
		name := CleanFileName(*p.Name, path.Ext(current.Name))
		if name != current.Name {
			if _, err := tx.Exec(ctx, `UPDATE attachments SET name = $2 WHERE id = $1`, id, name); err != nil {
				return Attachment{}, nil, mapErr(err, fmt.Sprintf("a file named %q already exists", name), "")
			}
			if changed, err = rewriteLinks(ctx, tx, sc, "", current.Name, name); err != nil {
				return Attachment{}, nil, err
			}
		}
	}
	a, err := scanAttachment(tx.QueryRow(ctx, `SELECT `+attachmentColumns+` FROM attachments WHERE id = $1`, id))
	if err != nil {
		return Attachment{}, nil, err
	}
	return a, changed, tx.Commit(ctx)
}

func (s *Store) DeleteAttachment(ctx context.Context, sc Scope, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM attachments WHERE id = $1 AND vault_id = $2`, id, sc.VaultID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound("attachment not found")
	}
	return nil
}

// FileExists says whether a file on disk still belongs to an attachment or a diagram's icon in its vault, for sweeping
// the files left behind.
func (s *Store) FileExists(ctx context.Context, vaultID, id string) (bool, error) {
	var ok bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM attachments WHERE id = $1 AND vault_id = $2)
		OR EXISTS (SELECT 1 FROM diagram_icons WHERE id = $1 AND vault_id = $2)`, id, vaultID).Scan(&ok)
	return ok, err
}

// VaultSettings are what a vault's owners choose for it.
type VaultSettings struct {
	Attachments AttachmentPlace `json:"attachments"`
	// Templates are what new notes start with in a folder and the folders inside it; the nearest one wins
	Templates []NoteTemplate `json:"templates"`
	// Daily is where each day's note goes, how it is titled and what it starts with
	Daily DailyNotes `json:"daily"`
	// BoardColumns are the columns new boards start with
	BoardColumns []ColumnTemplate `json:"boardColumns"`
	// Graph is how the vault's graph looks for everyone in it
	Graph GraphLook `json:"graph"`
}

// GraphLook: groups colour the notes that match them (the first one wins), and the forces lay the graph out; 0 is
// Ink's.
type GraphLook struct {
	Groups       []GraphGroup `json:"groups"`
	Repel        int          `json:"repel"`
	LinkDistance int          `json:"linkDistance"`
}

// GraphGroup is a search, "folder:Projects" for what is in a folder or words of a title, and its colour.
type GraphGroup struct {
	Query string `json:"query"`
	Color string `json:"color"`
}

// ColumnTemplate is a column new boards start with: its name, and whether its cards are to do, in progress or done.
type ColumnTemplate struct {
	Name     string `json:"name"`
	Category string `json:"category"`
}

// NoteTemplate is the text new notes in a folder start with. {{title}}, {{date}} (2026-12-07) and {{time}} (14:30)
// become the note's, the browser's, when the note is made.
type NoteTemplate struct {
	FolderID string `json:"folderId"`
	Content  string `json:"content"`
}

// DailyNotes: the path of the folder they go in, how their titles read ("YYYY-MM-DD", "DD-MM-YYYY", "MM-DD-YYYY",
// "D MMMM YYYY" or "MMMM D, YYYY"), and the text each starts with, with the same placeholders as a template.
type DailyNotes struct {
	Folder   string `json:"folder"`
	Format   string `json:"format"`
	Template string `json:"template"`
}

// MaxTemplate is how long a template may be, in characters.
const MaxTemplate = 20000

// AttachmentPlace says where new attachments go: "root"; "same" (the note's folder); "subfolder" (a folder named
// Subfolder inside the note's folder); or "folder" (the folder at path Folder, such as "Attachments" or
// "Assets/Images"). Rules give some folders a place of their own: the one nearest the note wins.
type AttachmentPlace struct {
	Where     string       `json:"where"`
	Subfolder string       `json:"subfolder,omitempty"`
	Folder    string       `json:"folder,omitempty"`
	Rules     []FolderRule `json:"rules,omitempty"`
}

type FolderRule struct {
	FolderID  string `json:"folderId"`
	Where     string `json:"where"`
	Subfolder string `json:"subfolder,omitempty"`
	Folder    string `json:"folder,omitempty"`
}

// DefaultSettings are a vault's settings until its owners change them: attachments in a folder called Attachments.
var DefaultSettings = VaultSettings{
	Attachments:  AttachmentPlace{Where: "folder", Folder: "Attachments", Subfolder: "attachments"},
	Templates:    []NoteTemplate{},
	Daily:        DailyNotes{Folder: "Daily notes", Format: "YYYY-MM-DD"},
	BoardColumns: []ColumnTemplate{{"To do", "todo"}, {"In progress", "doing"}, {"Done", "done"}},
}

func validPlace(where, subfolder, folder string) error {
	switch where {
	case "root", "same":
	case "subfolder":
		if strings.TrimSpace(subfolder) == "" {
			return invalid("name the subfolder attachments go in")
		}
	case "folder":
		if strings.Trim(strings.TrimSpace(folder), "/") == "" {
			return invalid("name the folder attachments go in")
		}
	default:
		return invalid("attachments go to root, same, subfolder or folder")
	}
	return nil
}

func (s *Store) VaultSettings(ctx context.Context, sc Scope) (VaultSettings, error) {
	var raw []byte
	if err := s.pool.QueryRow(ctx, `SELECT settings FROM vaults WHERE id = $1`, sc.VaultID).Scan(&raw); err != nil {
		return VaultSettings{}, orNotFound(err, "vault")
	}
	out := DefaultSettings
	if err := json.Unmarshal(raw, &out); err != nil {
		return DefaultSettings, nil
	}
	if out.Attachments.Where == "" {
		out.Attachments = DefaultSettings.Attachments
	}
	if out.Templates == nil {
		out.Templates = []NoteTemplate{}
	}
	if out.Daily.Folder == "" {
		out.Daily.Folder = DefaultSettings.Daily.Folder
	}
	if out.Daily.Format == "" {
		out.Daily.Format = DefaultSettings.Daily.Format
	}
	if len(out.BoardColumns) == 0 {
		out.BoardColumns = DefaultSettings.BoardColumns
	}
	if out.Graph.Groups == nil {
		out.Graph.Groups = []GraphGroup{}
	}
	return out, nil
}

func (s *Store) SetVaultSettings(ctx context.Context, sc Scope, v VaultSettings) (VaultSettings, error) {
	a := v.Attachments
	if err := validPlace(a.Where, a.Subfolder, a.Folder); err != nil {
		return VaultSettings{}, err
	}
	for _, r := range a.Rules {
		if err := validPlace(r.Where, r.Subfolder, r.Folder); err != nil {
			return VaultSettings{}, err
		}
	}
	seen := map[string]bool{}
	for _, t := range v.Templates {
		if uuid.Validate(t.FolderID) != nil || seen[t.FolderID] {
			return VaultSettings{}, invalid("a template is for one folder, once")
		}
		if len([]rune(t.Content)) > MaxTemplate || len([]rune(v.Daily.Template)) > MaxTemplate {
			return VaultSettings{}, invalid("a template is up to 20,000 characters")
		}
		seen[t.FolderID] = true
	}
	if v.Templates == nil {
		v.Templates = []NoteTemplate{}
	}
	switch v.Daily.Format {
	case "", "YYYY-MM-DD", "DD-MM-YYYY", "MM-DD-YYYY", "D MMMM YYYY", "MMMM D, YYYY":
	default:
		return VaultSettings{}, invalid("daily notes are titled like 2026-12-07, 07-12-2026, 12-07-2026, 7 December 2026 or December 7, 2026")
	}
	v.Daily.Folder = strings.Trim(strings.TrimSpace(v.Daily.Folder), "/")
	if v.Daily.Folder == "" {
		v.Daily.Folder = DefaultSettings.Daily.Folder
	}
	if v.Daily.Format == "" {
		v.Daily.Format = DefaultSettings.Daily.Format
	}
	if len([]rune(v.Daily.Template)) > MaxTemplate {
		return VaultSettings{}, invalid("a template is up to 20,000 characters")
	}
	if len(v.BoardColumns) == 0 {
		v.BoardColumns = DefaultSettings.BoardColumns
	}
	if len(v.BoardColumns) > 12 {
		return VaultSettings{}, invalid("new boards start with up to 12 columns")
	}
	if len(v.Graph.Groups) > 20 {
		return VaultSettings{}, invalid("the graph has up to 20 groups")
	}
	for i, g := range v.Graph.Groups {
		query, err := requireText(g.Query, 200, "a group's search")
		if err != nil {
			return VaultSettings{}, err
		}
		if v.Graph.Groups[i].Color, err = cleanColor(g.Color); err != nil {
			return VaultSettings{}, err
		}
		v.Graph.Groups[i].Query = query
	}
	if v.Graph.Groups == nil {
		v.Graph.Groups = []GraphGroup{}
	}
	if r := v.Graph.Repel; r != 0 && (r < 40 || r > 600) {
		return VaultSettings{}, invalid("the graph's repel force is from 40 to 600")
	}
	if d := v.Graph.LinkDistance; d != 0 && (d < 20 || d > 220) {
		return VaultSettings{}, invalid("the graph's link distance is from 20 to 220")
	}
	for i, col := range v.BoardColumns {
		name, err := requireText(col.Name, 60, "a column's name")
		if err != nil {
			return VaultSettings{}, err
		}
		if err := validCategory(col.Category); err != nil {
			return VaultSettings{}, err
		}
		v.BoardColumns[i].Name = name
	}
	raw, _ := json.Marshal(v)
	if _, err := s.pool.Exec(ctx, `UPDATE vaults SET settings = $2, updated_at = now() WHERE id = $1`, sc.VaultID, raw); err != nil {
		return VaultSettings{}, err
	}
	return v, nil
}
