package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// Calendar is a calendar page of a vault's tree: its events are for whoever reaches its folder. Each person's own
// events, outside any calendar, are their personal calendar.
type Calendar struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Color     string    `json:"color"`
	FolderID  *string   `json:"folderId"`
	CreatedAt time.Time `json:"createdAt"`
}

type NewCalendar struct {
	ID       string
	Name     string
	Color    string
	FolderID *string
}

type CalendarPatch struct {
	Name  *string
	Color *string
	// Move puts it in FolderID (nil: the root)
	Move     bool
	FolderID *string
}

const calendarColumns = `id::text, name, color, folder_id::text, created_at`

func scanCalendar(row pgx.Row) (Calendar, error) {
	var c Calendar
	err := row.Scan(&c.ID, &c.Name, &c.Color, &c.FolderID, &c.CreatedAt)
	return c, err
}

func calendarTaken(name string) string {
	return fmt.Sprintf("a calendar named %q already exists", name)
}

// Calendars lists the vault's calendars: all, or (folders not nil, for a guest) those in the folders given.
func (s *Store) Calendars(ctx context.Context, sc Scope, folders *[]string) ([]Calendar, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+calendarColumns+` FROM calendars WHERE vault_id = $1
		AND ($2::uuid[] IS NULL OR folder_id = ANY($2::uuid[])) ORDER BY lower(name)`, sc.VaultID, folders)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Calendar, error) { return scanCalendar(r) })
}

func (s *Store) CreateCalendar(ctx context.Context, sc Scope, in NewCalendar) (Calendar, error) {
	name, err := requireText(in.Name, 80, "the name")
	if err != nil {
		return Calendar{}, err
	}
	color, err := cleanColor(in.Color)
	if err != nil {
		return Calendar{}, err
	}
	c, err := scanCalendar(s.pool.QueryRow(ctx, `INSERT INTO calendars (id, vault_id, folder_id, name, color, created_by)
		VALUES ($1, $2, $3, $4, $5, $6) RETURNING `+calendarColumns, newID(in.ID), sc.VaultID, in.FolderID, name, color, sc.UserID))
	return c, mapErr(err, calendarTaken(name), "the folder doesn't exist")
}

// UpdateCalendar renames, recolours or moves a calendar. Renaming points the links and embeds that name it at the new
// name, in the same transaction, and returns the notes it changed.
func (s *Store) UpdateCalendar(ctx context.Context, sc Scope, id string, p CalendarPatch) (Calendar, []Note, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Calendar{}, nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit
	old, err := scanCalendar(tx.QueryRow(ctx, `SELECT `+calendarColumns+` FROM calendars WHERE id = $1 AND vault_id = $2 FOR UPDATE`, id, sc.VaultID))
	if err != nil {
		return old, nil, orNotFound(err, "calendar")
	}
	name, color, folder := old.Name, old.Color, old.FolderID
	if p.Name != nil {
		if name, err = requireText(*p.Name, 80, "the name"); err != nil {
			return old, nil, err
		}
	}
	if p.Color != nil {
		if color, err = cleanColor(*p.Color); err != nil {
			return old, nil, err
		}
	}
	if p.Move {
		folder = p.FolderID
	}
	c, err := scanCalendar(tx.QueryRow(ctx, `UPDATE calendars SET name = $3, color = $4, folder_id = $5, updated_at = now()
		WHERE id = $1 AND vault_id = $2 RETURNING `+calendarColumns, id, sc.VaultID, name, color, folder))
	if err != nil {
		return c, nil, mapErr(orNotFound(err, "calendar"), calendarTaken(name), "the folder doesn't exist")
	}
	var changed []Note
	if c.Name != old.Name {
		if changed, err = renamePageLinks(ctx, tx, sc, id, old.Name, c.Name); err != nil {
			return c, nil, err
		}
	}
	return c, changed, tx.Commit(ctx)
}

// renamePageLinks points [[oldName]] and ![[oldName]] at a renamed board, calendar or diagram of the tree, unless
// something else in the vault answers to the old name (a note, an attachment, another page): the links were that
// one's. Notes win over pages when a link is followed, and the browser looks for a board, then a calendar, then a
// diagram.
func renamePageLinks(ctx context.Context, tx pgx.Tx, sc Scope, id, oldName, newName string) ([]Note, error) {
	var taken bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM notes WHERE vault_id = $1 AND lower(title) = lower($2))
		OR EXISTS (SELECT 1 FROM attachments WHERE vault_id = $1 AND lower(name) = lower($2))
		OR EXISTS (SELECT 1 FROM boards WHERE vault_id = $1 AND place = 'tree' AND lower(name) = lower($2) AND id <> $3)
		OR EXISTS (SELECT 1 FROM calendars WHERE vault_id = $1 AND lower(name) = lower($2) AND id <> $3)
		OR EXISTS (SELECT 1 FROM diagrams WHERE vault_id = $1 AND lower(name) = lower($2) AND id <> $3)`,
		sc.VaultID, oldName, id).Scan(&taken); err != nil || taken {
		return nil, err
	}
	return rewriteLinks(ctx, tx, sc, "", oldName, newName)
}

// DeleteCalendar removes a calendar page with its events.
func (s *Store) DeleteCalendar(ctx context.Context, sc Scope, id string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM calendars WHERE id = $1 AND vault_id = $2`, id, sc.VaultID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound("calendar not found")
	}
	return nil
}

// Page is the board or calendar something belongs to, as far as who may see and change it goes: a page of the tree
// (Tree, in FolderID) or someone's own (OwnerID).
type Page struct {
	Kind     string
	ID       string
	Name     string
	Tree     bool
	FolderID *string
	OwnerID  *string
}

// pageQueries finds, for each kind of thing, the page it belongs to; $1 is its id and $2 the vault.
var pageQueries = map[string]string{
	"board":    `SELECT 'board', b.id::text, b.name, b.place = 'tree', b.folder_id::text, b.owner_id::text FROM boards b WHERE b.id = $1 AND b.vault_id = $2`,
	"column":   `SELECT 'board', b.id::text, b.name, b.place = 'tree', b.folder_id::text, b.owner_id::text FROM board_columns x JOIN boards b ON b.id = x.board_id WHERE x.id = $1 AND b.vault_id = $2`,
	"epic":     `SELECT 'board', b.id::text, b.name, b.place = 'tree', b.folder_id::text, b.owner_id::text FROM epics x JOIN boards b ON b.id = x.board_id WHERE x.id = $1 AND b.vault_id = $2`,
	"story":    `SELECT 'board', b.id::text, b.name, b.place = 'tree', b.folder_id::text, b.owner_id::text FROM stories x JOIN boards b ON b.id = x.board_id WHERE x.id = $1 AND b.vault_id = $2`,
	"label":    `SELECT 'board', b.id::text, b.name, b.place = 'tree', b.folder_id::text, b.owner_id::text FROM labels x JOIN boards b ON b.id = x.board_id WHERE x.id = $1 AND b.vault_id = $2`,
	"calendar": `SELECT 'calendar', c.id::text, c.name, true, c.folder_id::text, NULL FROM calendars c WHERE c.id = $1 AND c.vault_id = $2`,
	"diagram":  `SELECT 'diagram', d.id::text, d.name, true, d.folder_id::text, NULL FROM diagrams d WHERE d.id = $1 AND d.vault_id = $2`,
	"event": `SELECT 'calendar', COALESCE(c.id::text, ''), COALESCE(c.name, ''), c.id IS NOT NULL, c.folder_id::text, e.owner_id::text
		FROM events e LEFT JOIN calendars c ON c.id = e.calendar_id WHERE e.id = $1 AND e.vault_id = $2`,
	// A step of a story is on the story's board; a step of a task is the task owner's own
	"item": `SELECT 'board', COALESCE(b.id::text, ''), COALESCE(b.name, ''), COALESCE(b.place = 'tree', false), b.folder_id::text, COALESCE(b.owner_id, t.owner_id)::text
		FROM checklist_items i
		LEFT JOIN tasks t ON t.id = i.task_id
		LEFT JOIN stories st ON st.id = i.story_id LEFT JOIN boards b ON b.id = st.board_id
		WHERE i.id = $1 AND COALESCE(b.vault_id, t.vault_id) = $2`,
}

// PageOf finds the page a board, calendar or something on one (kind: board, column, epic, story, label, item,
// calendar, event), or a diagram, belongs to.
func (s *Store) PageOf(ctx context.Context, vaultID, kind, id string) (Page, error) {
	q, ok := pageQueries[kind]
	if !ok {
		return Page{}, errors.New("no such kind of page: " + kind)
	}
	var p Page
	err := s.pool.QueryRow(ctx, q, id, vaultID).Scan(&p.Kind, &p.ID, &p.Name, &p.Tree, &p.FolderID, &p.OwnerID)
	return p, orNotFound(err, kind)
}
