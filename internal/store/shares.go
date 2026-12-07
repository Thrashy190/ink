package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// Share gives someone who is not a member of a vault one folder, with everything in it, or one note.
type Share struct {
	ID          string    `json:"id"`
	FolderID    *string   `json:"folderId"`
	NoteID      *string   `json:"noteId"`
	UserID      string    `json:"userId"`
	Username    string    `json:"username"`
	DisplayName string    `json:"displayName"`
	Role        Role      `json:"role"`
	CreatedAt   time.Time `json:"createdAt"`
}

type NewShare struct {
	FolderID *string
	NoteID   *string
	UserID   string
	Role     Role
}

const shareColumns = `s.id::text, s.folder_id::text, s.note_id::text, u.id::text, u.username, u.display_name, s.role, s.created_at`

func scanShare(row pgx.Row) (Share, error) {
	var sh Share
	err := row.Scan(&sh.ID, &sh.FolderID, &sh.NoteID, &sh.UserID, &sh.Username, &sh.DisplayName, &sh.Role, &sh.CreatedAt)
	return sh, err
}

// Shares lists what is shared in a vault: on one folder or note, or everything when both are nil.
func (s *Store) Shares(ctx context.Context, vaultID string, folderID, noteID *string) ([]Share, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+shareColumns+` FROM shares s JOIN users u ON u.id = s.user_id
		WHERE s.vault_id = $1 AND ($2::uuid IS NULL OR s.folder_id = $2) AND ($3::uuid IS NULL OR s.note_id = $3)
		ORDER BY lower(COALESCE(NULLIF(u.display_name, ''), u.username))`, vaultID, folderID, noteID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Share, error) { return scanShare(r) })
}

// SetShare shares a folder or a note with someone, or changes their role on it. Members of the vault see all of it
// already, so they cannot be given a share.
func (s *Store) SetShare(ctx context.Context, sc Scope, in NewShare) (Share, error) {
	if in.Role != RoleEditor && in.Role != RoleReader {
		return Share{}, invalid("a share is for an editor or a reader")
	}
	if (in.FolderID == nil) == (in.NoteID == nil) {
		return Share{}, invalid("share a folder or a note")
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Share{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var member bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM vault_members WHERE vault_id = $1 AND user_id = $2)`, sc.VaultID, in.UserID).Scan(&member); err != nil {
		return Share{}, err
	}
	if member {
		return Share{}, conflict("they are a member of this vault and see all of it already")
	}
	target := `(folder_id, user_id) WHERE folder_id IS NOT NULL`
	if in.NoteID != nil {
		target = `(note_id, user_id) WHERE note_id IS NOT NULL`
	}
	var id string
	if err := tx.QueryRow(ctx, `INSERT INTO shares (id, vault_id, folder_id, note_id, user_id, role, created_by)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT `+target+` DO UPDATE SET role = EXCLUDED.role
		RETURNING id::text`, newID(""), sc.VaultID, in.FolderID, in.NoteID, in.UserID, in.Role, sc.UserID).Scan(&id); err != nil {
		return Share{}, mapErr(err, "", "the folder, the note or the account doesn't exist")
	}
	sh, err := scanShare(tx.QueryRow(ctx, `SELECT `+shareColumns+` FROM shares s JOIN users u ON u.id = s.user_id WHERE s.id = $1`, id))
	if err != nil {
		return Share{}, err
	}
	return sh, tx.Commit(ctx)
}

// DeleteShare stops sharing, and returns what was shared with whom.
func (s *Store) DeleteShare(ctx context.Context, vaultID, id string) (Share, error) {
	sh, err := scanShare(s.pool.QueryRow(ctx, `WITH gone AS (DELETE FROM shares WHERE id = $1 AND vault_id = $2 RETURNING *)
		SELECT `+shareColumns+` FROM gone s JOIN users u ON u.id = s.user_id`, id, vaultID))
	return sh, orNotFound(err, "share")
}

// SharedItems lists the folders and notes of a vault shared with someone, for its members to see which they are.
func (s *Store) SharedItems(ctx context.Context, vaultID string) ([]string, error) {
	rows, err := s.pool.Query(ctx, `SELECT DISTINCT COALESCE(folder_id, note_id)::text FROM shares WHERE vault_id = $1`, vaultID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// Access is what a guest reaches in a vault: the folders shared with them and everything in them, and the notes shared
// on their own, each with the role it was shared with.
type Access struct {
	Folders map[string]Role
	Notes   map[string]Role
	// Roots are the folders and notes shared themselves: a guest works inside them, but cannot move, rename or delete
	// them.
	Roots map[string]bool
}

// GuestAccess is what is shared with the user in the vault.
func (s *Store) GuestAccess(ctx context.Context, sc Scope) (Access, error) {
	a := Access{Folders: map[string]Role{}, Notes: map[string]Role{}, Roots: map[string]bool{}}
	rows, err := s.pool.Query(ctx, `
		WITH RECURSIVE reach AS (
			SELECT f.id, s.role = 'editor' AS edit, true AS root FROM shares s JOIN folders f ON f.id = s.folder_id
			WHERE s.vault_id = $1 AND s.user_id = $2
			UNION ALL
			SELECT c.id, r.edit, false FROM folders c JOIN reach r ON c.parent_id = r.id
		)
		SELECT id::text, bool_or(edit), bool_or(root), 'folder' FROM reach GROUP BY id
		UNION ALL
		SELECT note_id::text, role = 'editor', true, 'note' FROM shares WHERE vault_id = $1 AND user_id = $2 AND note_id IS NOT NULL`,
		sc.VaultID, sc.UserID)
	if err != nil {
		return a, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, kind string
		var edit, root bool
		if err := rows.Scan(&id, &edit, &root, &kind); err != nil {
			return a, err
		}
		role := RoleReader
		if edit {
			role = RoleEditor
		}
		if kind == "folder" {
			a.Folders[id] = role
		} else {
			a.Notes[id] = role
		}
		if root {
			a.Roots[id] = true
		}
	}
	return a, rows.Err()
}

// NoteRole is the role the guest has on a note: shared itself, or in a shared folder ("" when neither). Of two, the
// one that allows more wins.
func (a Access) NoteRole(n Note) Role {
	direct, inFolder := a.Notes[n.ID], a.FolderRole(n.FolderID)
	switch {
	case direct == RoleEditor || inFolder == RoleEditor:
		return RoleEditor
	case direct != "" || inFolder != "":
		return RoleReader
	}
	return ""
}

// FolderRole is the role the guest has on a folder ("" when it is not shared with them).
func (a Access) FolderRole(id *string) Role {
	if id == nil {
		return ""
	}
	return a.Folders[*id]
}

// Filter keeps what the guest reaches. What was shared shows at the root: the folders above it stay hidden.
func (a Access) Filter(t Tree) Tree {
	out := Tree{Folders: []Folder{}, Notes: []Note{}, Attachments: []Attachment{}, Boards: []Board{}, Calendars: []Calendar{}, Diagrams: []Diagram{}}
	for _, f := range t.Folders {
		if a.Folders[f.ID] == "" {
			continue
		}
		if a.FolderRole(f.ParentID) == "" {
			f.ParentID = nil
		}
		out.Folders = append(out.Folders, f)
	}
	for _, n := range t.Notes {
		if a.NoteRole(n) == "" {
			continue
		}
		if a.FolderRole(n.FolderID) == "" {
			n.FolderID = nil
		}
		out.Notes = append(out.Notes, n)
	}
	// Attachments and pages come with the folders they are in
	for _, f := range t.Attachments {
		if a.FolderRole(f.FolderID) != "" {
			out.Attachments = append(out.Attachments, f)
		}
	}
	for _, b := range t.Boards {
		if a.FolderRole(b.FolderID) != "" {
			out.Boards = append(out.Boards, b)
		}
	}
	for _, c := range t.Calendars {
		if a.FolderRole(c.FolderID) != "" {
			out.Calendars = append(out.Calendars, c)
		}
	}
	for _, d := range t.Diagrams {
		if a.FolderRole(d.FolderID) != "" {
			out.Diagrams = append(out.Diagrams, d)
		}
	}
	return out
}

// FolderList is the folders the guest reaches, for listing pages and events in them.
func (a Access) FolderList() *[]string {
	list := make([]string, 0, len(a.Folders))
	for id := range a.Folders {
		list = append(list, id)
	}
	return &list
}
