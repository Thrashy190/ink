package store

import (
	"context"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"
)

// Board is a kanban board: columns in order, with stories in them. Place is "personal" (its owner's own) or "tree" (a
// page of the vault, in FolderID, nil for the root, for whoever reaches that folder).
type Board struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Key names its cards as Jira does: WEB, for WEB-1, WEB-2… (BoardKey)
	Key       string    `json:"key"`
	AreaID    *string   `json:"areaId"`
	Place     string    `json:"place"`
	FolderID  *string   `json:"folderId"`
	OwnerID   *string   `json:"ownerId"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// Column is a board's column. Category says what a story in it is: "todo", "doing" (in progress: Waiting, In review…)
// or "done".
type Column struct {
	ID       string  `json:"id"`
	BoardID  string  `json:"boardId"`
	Name     string  `json:"name"`
	Position float64 `json:"position"`
	Category string  `json:"category"`
}

// Epic is the parent of stories that belong to one larger piece of work.
type Epic struct {
	ID      string `json:"id"`
	BoardID string `json:"boardId"`
	// Number is its place in the board's one sequence of numbers, which its stories share: 7 for WEB-7
	Number      int    `json:"number"`
	Title       string `json:"title"`
	Color       string `json:"color"`
	Description string `json:"description"`
}

type Story struct {
	ID      string `json:"id"`
	BoardID string `json:"boardId"`
	// Number is its place in the board's one sequence of numbers, which its epics share: 12 for WEB-12
	Number      int     `json:"number"`
	ColumnID    string  `json:"columnId"`
	EpicID      *string `json:"epicId"`
	Title       string  `json:"title"`
	Description string  `json:"description"`
	DueOn       *string `json:"dueOn"`
	Position    float64 `json:"position"`
	// DoneOn is the day the story reached a done column
	DoneOn *string `json:"doneOn"`
	// Kind is "story", "task" or "bug"
	Kind string `json:"kind"`
	// LabelIDs are the board's labels on the story; BlockedBy, the stories of the board it waits for
	LabelIDs  []string `json:"labelIds"`
	BlockedBy []string `json:"blockedBy"`
	Items     []Item   `json:"items"`
	// AssigneeID is who the story is for, on a board of the tree
	AssigneeID *string   `json:"assigneeId"`
	CreatedAt  time.Time `json:"createdAt"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

// BoardDetail is everything a board's page shows.
type BoardDetail struct {
	Board   Board    `json:"board"`
	Columns []Column `json:"columns"`
	Epics   []Epic   `json:"epics"`
	Labels  []Label  `json:"labels"`
	Stories []Story  `json:"stories"`
	// People are those a story of a board of the tree can be assigned to (BoardPeople); none for one's own board
	People []Person `json:"people"`
}

// Label tells some of a board's cards apart: frontend, backend, home…
type Label struct {
	ID      string `json:"id"`
	BoardID string `json:"boardId"`
	Name    string `json:"name"`
	Color   string `json:"color"`
}

// DueStory is a story with a due date, for the calendar.
type DueStory struct {
	Story
	BoardName string `json:"boardName"`
	BoardKey  string `json:"boardKey"`
	// Done is true when the story is in a done column.
	Done bool `json:"done"`
	// DoneColumnID is the board's first done column, where checking the story off in Today puts it
	DoneColumnID *string `json:"doneColumnId,omitempty"`
}

type NewBoard struct {
	ID   string
	Name string
	// Key is the one asked for; empty, one is made from the name (boardKey)
	Key    string
	AreaID *string
	// Tree puts the board in the vault's tree, in FolderID (nil: the root)
	Tree     bool
	FolderID *string
}

// BoardPatch changes a board. Move puts it in the tree, in FolderID; Personal takes it out, into its owner's planner.
type BoardPatch struct {
	Name     *string
	Key      *string
	AreaID   Optional[string]
	Move     bool
	FolderID *string
	Personal bool
}

type NewStory struct {
	ID          string
	ColumnID    string
	EpicID      *string
	Title       string
	Description string
	DueOn       *string
	Kind        string
}

type StoryPatch struct {
	Title       *string
	Description *string
	ColumnID    *string
	// Today is the person's own day ("2026-12-07"), for when the story reaches a done column
	Today    *string
	EpicID   Optional[string]
	DueOn    Optional[string]
	Position *float64
	Kind     *string
	// LabelIDs and BlockedBy replace the story's labels and what it waits for, when set
	LabelIDs  *[]string
	BlockedBy *[]string
	// AssigneeID gives the story to someone who reaches its board of the tree, or to nobody
	AssigneeID Optional[string]
}

type NewEpic struct {
	ID          string
	Title       string
	Color       string
	Description string
}

type EpicPatch struct {
	Title       *string
	Color       *string
	Description *string
}

// The columns a new board starts with, and what each means.

func validCategory(c string) error {
	if c != "todo" && c != "doing" && c != "done" {
		return invalid("a column is todo, doing or done")
	}
	return nil
}

const (
	boardColumns  = `id::text, name, key, area_id::text, place, folder_id::text, owner_id::text, created_at, updated_at`
	columnColumns = `id::text, board_id::text, name, position, category`
	epicColumns   = `id::text, board_id::text, number, title, color, description`
	storyColumns  = `id::text, board_id::text, number, column_id::text, epic_id::text, title, description, due_on::text, position, done_on::text, kind, created_at, updated_at, assignee_id::text`
	labelColumns  = `id::text, board_id::text, name, color`
)

func scanBoard(row pgx.Row) (Board, error) {
	var b Board
	err := row.Scan(&b.ID, &b.Name, &b.Key, &b.AreaID, &b.Place, &b.FolderID, &b.OwnerID, &b.CreatedAt, &b.UpdatedAt)
	return b, err
}

func scanColumn(row pgx.Row) (Column, error) {
	var c Column
	err := row.Scan(&c.ID, &c.BoardID, &c.Name, &c.Position, &c.Category)
	return c, err
}

func scanEpic(row pgx.Row) (Epic, error) {
	var e Epic
	err := row.Scan(&e.ID, &e.BoardID, &e.Number, &e.Title, &e.Color, &e.Description)
	return e, err
}

func scanStory(row pgx.Row) (Story, error) {
	var s Story
	err := row.Scan(&s.ID, &s.BoardID, &s.Number, &s.ColumnID, &s.EpicID, &s.Title, &s.Description, &s.DueOn, &s.Position, &s.DoneOn, &s.Kind, &s.CreatedAt, &s.UpdatedAt, &s.AssigneeID)
	s.Items, s.LabelIDs, s.BlockedBy = []Item{}, []string{}, []string{}
	return s, err
}

func boardTaken(name string) string { return fmt.Sprintf("a board named %q already exists", name) }

func keyTaken(key string) string {
	return fmt.Sprintf("another board of this vault has the key %s", key)
}

var keyRe = regexp.MustCompile(`^[A-Z][A-Z0-9]{1,5}$`)

// cleanKey is a key someone typed, in capitals: two to six letters and digits, the first a letter.
func cleanKey(key string) (string, error) {
	key = strings.ToUpper(strings.TrimSpace(key))
	if !keyRe.MatchString(key) {
		return "", invalid("a key is two to six letters and digits, the first a letter: WEB, APP2")
	}
	return key, nil
}

// BoardKey is the key a board named name starts with: the initials of its first words (WR for Website redesign), or
// the first three letters of a single word (WEB for Website), in capitals; BRD when the name has too few letters.
// Letters outside A to Z are left out: keys are what people type in links.
func BoardKey(name string) string {
	words := strings.FieldsFunc(name, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
	ascii := func(w string) string {
		return strings.Map(func(r rune) rune {
			if r < 128 && (unicode.IsLetter(r) || unicode.IsDigit(r)) {
				return unicode.ToUpper(r)
			}
			return -1
		}, w)
	}
	var key string
	if len(words) > 1 {
		for _, w := range words {
			if a := ascii(w); a != "" && len(key) < 4 {
				key += a[:1]
			}
		}
	}
	key = strings.TrimLeft(key, "0123456789")
	if len(key) < 2 {
		key = strings.TrimLeft(ascii(name), "0123456789")
		key = key[:min(3, len(key))]
	}
	if len(key) < 2 {
		return "BRD"
	}
	return key
}

// freeKey is key, or key with a number after it, that no other board of the vault has.
func freeKey(ctx context.Context, tx pgx.Tx, vaultID, key string) (string, error) {
	rows, err := tx.Query(ctx, `SELECT key FROM boards WHERE vault_id = $1 AND key LIKE $2 || '%'`, vaultID, key[:min(len(key), 4)])
	if err != nil {
		return "", err
	}
	taken, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return "", err
	}
	try := key
	for n := 2; slices.Contains(taken, try); n++ {
		digits := strconv.Itoa(n)
		try = key[:min(len(key), 6-len(digits))] + digits
	}
	return try, nil
}

// Boards lists the member's own boards and the vault's board pages: all of them, or (folders not nil, for a guest)
// those in the folders given.
func (s *Store) Boards(ctx context.Context, sc Scope, folders *[]string) ([]Board, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+boardColumns+` FROM boards WHERE vault_id = $1
		AND ((place = 'personal' AND owner_id = $2) OR (place = 'tree' AND ($3::uuid[] IS NULL OR folder_id = ANY($3::uuid[]))))
		ORDER BY lower(name)`, sc.VaultID, sc.UserID, folders)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (Board, error) { return scanBoard(row) })
}

func (s *Store) Board(ctx context.Context, sc Scope, id string) (BoardDetail, error) {
	var d BoardDetail
	var err error
	if d.Board, err = scanBoard(s.pool.QueryRow(ctx, selectRow("boards", pageBoard, boardColumns), id, sc.VaultID, sc.UserID)); err != nil {
		return d, orNotFound(err, "board")
	}
	if d.People, err = s.BoardPeople(ctx, sc, d.Board); err != nil {
		return d, err
	}
	rows, err := s.pool.Query(ctx, `SELECT `+columnColumns+` FROM board_columns WHERE board_id = $1 ORDER BY position`, id)
	if err != nil {
		return d, err
	}
	if d.Columns, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (Column, error) { return scanColumn(row) }); err != nil {
		return d, err
	}
	rows, err = s.pool.Query(ctx, `SELECT `+epicColumns+` FROM epics WHERE board_id = $1 ORDER BY created_at`, id)
	if err != nil {
		return d, err
	}
	if d.Epics, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (Epic, error) { return scanEpic(row) }); err != nil {
		return d, err
	}
	rows, err = s.pool.Query(ctx, `SELECT `+storyColumns+` FROM stories WHERE board_id = $1 ORDER BY position`, id)
	if err != nil {
		return d, err
	}
	if d.Stories, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (Story, error) { return scanStory(row) }); err != nil {
		return d, err
	}
	ids := make([]string, len(d.Stories))
	for i, st := range d.Stories {
		ids[i] = st.ID
	}
	items, err := s.itemsOf(ctx, "story_id", ids)
	if err != nil {
		return d, err
	}
	labels, blockers, err := s.storyLinks(ctx, id)
	if err != nil {
		return d, err
	}
	for i := range d.Stories {
		st := &d.Stories[i]
		if list := items[st.ID]; list != nil {
			st.Items = list
		}
		if list := labels[st.ID]; list != nil {
			st.LabelIDs = list
		}
		if list := blockers[st.ID]; list != nil {
			st.BlockedBy = list
		}
	}
	rows, err = s.pool.Query(ctx, `SELECT `+labelColumns+` FROM labels WHERE board_id = $1 ORDER BY lower(name)`, id)
	if err != nil {
		return d, err
	}
	d.Labels, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (Label, error) { return scanLabel(r) })
	if d.Labels == nil {
		d.Labels = []Label{}
	}
	return d, err
}

// CreateBoard makes a board with the columns the vault's new boards start with.
func (s *Store) CreateBoard(ctx context.Context, sc Scope, in NewBoard) (Board, error) {
	name, err := requireText(in.Name, 80, "the name")
	if err != nil {
		return Board{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Board{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit
	// Areas are each person's own: a page of the tree has none
	place := "personal"
	if in.Tree {
		place, in.AreaID = "tree", nil
	} else if in.FolderID != nil {
		return Board{}, invalid("only a board in the tree is in a folder")
	}
	// The key asked for, or one from the name that no other board of the vault has
	key := in.Key
	if key != "" {
		if key, err = cleanKey(key); err != nil {
			return Board{}, err
		}
	} else if key, err = freeKey(ctx, tx, sc.VaultID, BoardKey(name)); err != nil {
		return Board{}, err
	}
	b, err := scanBoard(tx.QueryRow(ctx, `INSERT INTO boards (id, vault_id, owner_id, name, key, area_id, place, folder_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		RETURNING `+boardColumns, newID(in.ID), sc.VaultID, sc.UserID, name, key, in.AreaID, place, in.FolderID))
	if isConstraint(err, "boards_key_idx") {
		return Board{}, conflict(keyTaken(key))
	}
	if err != nil {
		return Board{}, mapErr(err, boardTaken(name), "the area or the folder doesn't exist")
	}
	settings, err := s.VaultSettings(ctx, sc)
	if err != nil {
		return Board{}, err
	}
	for i, col := range settings.BoardColumns {
		if _, err := tx.Exec(ctx, `INSERT INTO board_columns (id, board_id, name, position, category) VALUES ($1, $2, $3, $4, $5)`,
			newID(""), b.ID, col.Name, i+1, col.Category); err != nil {
			return Board{}, err
		}
	}
	return b, tx.Commit(ctx)
}

// UpdateBoard changes a board. Renaming a page of the tree points the links and embeds that name it at the new name,
// and changing its key the links to its cards at the new key, in the same transaction; it returns the notes it changed
// (renamePageLinks, rewriteKeyLinks).
func (s *Store) UpdateBoard(ctx context.Context, sc Scope, id string, patch BoardPatch) (Board, []Note, error) {
	var u update
	var name string
	if patch.Name != nil {
		var err error
		if name, err = requireText(*patch.Name, 80, "the name"); err != nil {
			return Board{}, nil, err
		}
		u.set("name", name)
	}
	var key string
	if patch.Key != nil {
		var err error
		if key, err = cleanKey(*patch.Key); err != nil {
			return Board{}, nil, err
		}
		u.set("key", key)
	}
	if patch.Move {
		u.raw("place = 'tree', area_id = NULL")
		u.set("folder_id", patch.FolderID)
	} else if patch.AreaID.Set {
		u.set("area_id", patch.AreaID.Value)
	}
	if patch.Personal {
		u.raw("place = 'personal', folder_id = NULL")
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Board{}, nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit
	old, err := scanBoard(tx.QueryRow(ctx, selectRow("boards", pageBoard, boardColumns)+" FOR UPDATE", id, sc.VaultID, sc.UserID))
	if err != nil || u.empty() {
		return old, nil, orNotFound(err, "board")
	}
	u.raw("updated_at = now()")
	b, err := scanBoard(tx.QueryRow(ctx, u.sql("boards", pageBoard, boardColumns), u.params(id, sc)...))
	if isConstraint(err, "boards_key_idx") {
		return Board{}, nil, conflict(keyTaken(key))
	}
	if err != nil {
		return Board{}, nil, mapErr(orNotFound(err, "board"), boardTaken(name), "the area or the folder doesn't exist")
	}
	var changed []Note
	if b.Name != old.Name && old.Place == "tree" && b.Place == "tree" {
		if changed, err = renamePageLinks(ctx, tx, sc, id, old.Name, b.Name); err != nil {
			return Board{}, nil, err
		}
	}
	// Links name its cards by its key: [[WEB-12]] follows to [[APP-12]]
	if b.Key != old.Key {
		more, err := rewriteKeyLinks(ctx, tx, sc, old.Key, b.Key)
		if err != nil {
			return Board{}, nil, err
		}
		changed = append(changed, more...)
	}
	return b, changed, tx.Commit(ctx)
}

// DeleteBoard removes a board with its columns, epics and stories.
func (s *Store) DeleteBoard(ctx context.Context, sc Scope, id string) error {
	return deleteRow(ctx, s, "boards", pageBoard, sc, id, "board")
}

// CreateColumn adds a column at the end of a board, in progress unless category says otherwise.
func (s *Store) CreateColumn(ctx context.Context, sc Scope, boardID, id, name, category string) (Column, error) {
	name, err := requireText(name, 60, "the name")
	if err != nil {
		return Column{}, err
	}
	if category == "" {
		category = "doing"
	}
	if err := validCategory(category); err != nil {
		return Column{}, err
	}
	c, err := scanColumn(s.pool.QueryRow(ctx, `INSERT INTO board_columns (id, board_id, name, position, category)
		SELECT $4, b.id, $5, (SELECT COALESCE(max(position), 0) + 1 FROM board_columns WHERE board_id = b.id), $6
		FROM boards b WHERE b.id = $1 AND b.vault_id = $2 AND (b.place = 'tree' OR b.owner_id = $3)
		RETURNING `+columnColumns, boardID, sc.VaultID, sc.UserID, newID(id), name, category))
	return c, mapErr(orNotFound(err, "board"), "", "the board doesn't exist")
}

// UpdateColumn renames, moves or changes the category of a column. Stories that come to be in a done column, or no
// longer are, are marked done today (in the person's day, today) or not.
func (s *Store) UpdateColumn(ctx context.Context, sc Scope, id string, name *string, position *float64, category *string, today string) (Column, error) {
	var u update
	if name != nil {
		n, err := requireText(*name, 60, "the name")
		if err != nil {
			return Column{}, err
		}
		u.set("name", n)
	}
	if position != nil {
		u.set("position", *position)
	}
	if category != nil {
		if err := validCategory(*category); err != nil {
			return Column{}, err
		}
		u.set("category", *category)
	}
	if u.empty() {
		c, err := scanColumn(s.pool.QueryRow(ctx, selectRow("board_columns", boardRow, columnColumns), id, sc.VaultID, sc.UserID))
		return c, orNotFound(err, "column")
	}
	c, err := scanColumn(s.pool.QueryRow(ctx, u.sql("board_columns", boardRow, columnColumns), u.params(id, sc)...))
	if err != nil {
		return c, orNotFound(err, "column")
	}
	if category != nil {
		day, err := dayOr(today)
		if err != nil {
			return c, err
		}
		_, err = s.pool.Exec(ctx, `UPDATE stories SET done_on = CASE WHEN $2 = 'done' THEN COALESCE(done_on, $3::date) END
			WHERE column_id = $1`, c.ID, c.Category, day)
		return c, err
	}
	return c, nil
}

// DeleteColumn removes an empty column. One that still holds stories answers a conflict.
func (s *Store) DeleteColumn(ctx context.Context, sc Scope, id string) error {
	err := deleteRow(ctx, s, "board_columns", boardRow, sc, id, "column")
	if isPgCode(err, "23503") {
		return conflict("move or delete the stories in this column first")
	}
	return err
}

func (s *Store) CreateEpic(ctx context.Context, sc Scope, boardID string, in NewEpic) (Epic, error) {
	title, err := requireText(in.Title, 120, "the title")
	if err != nil {
		return Epic{}, err
	}
	color, err := cleanColor(in.Color)
	if err != nil {
		return Epic{}, err
	}
	e, err := scanEpic(s.pool.QueryRow(ctx, `WITH b AS (`+takeNumber+`)
		INSERT INTO epics (id, board_id, number, title, color, description) SELECT $4, b.id, b.number, $5, $6, $7 FROM b
		RETURNING `+epicColumns, boardID, sc.VaultID, sc.UserID, newID(in.ID), title, color, in.Description))
	return e, mapErr(orNotFound(err, "board"), "", "the board doesn't exist")
}

func (s *Store) UpdateEpic(ctx context.Context, sc Scope, id string, patch EpicPatch) (Epic, error) {
	var u update
	if patch.Title != nil {
		title, err := requireText(*patch.Title, 120, "the title")
		if err != nil {
			return Epic{}, err
		}
		u.set("title", title)
	}
	if patch.Color != nil {
		color, err := cleanColor(*patch.Color)
		if err != nil {
			return Epic{}, err
		}
		u.set("color", color)
	}
	if patch.Description != nil {
		u.set("description", *patch.Description)
	}
	if u.empty() {
		e, err := scanEpic(s.pool.QueryRow(ctx, selectRow("epics", boardRow, epicColumns), id, sc.VaultID, sc.UserID))
		return e, orNotFound(err, "epic")
	}
	e, err := scanEpic(s.pool.QueryRow(ctx, u.sql("epics", boardRow, epicColumns), u.params(id, sc)...))
	return e, orNotFound(err, "epic")
}

// DeleteEpic removes an epic. Its stories stay, without an epic.
func (s *Store) DeleteEpic(ctx context.Context, sc Scope, id string) error {
	return deleteRow(ctx, s, "epics", boardRow, sc, id, "epic")
}

const missingColumnOrEpic = "the column or the epic is not on this board"

// takeNumber takes the next number of the board $1, in the vault $2, for the person $3: the board's row stays locked
// until the card that takes it is in, so two cards made at once get two numbers.
const takeNumber = `UPDATE boards b SET next_number = next_number + 1
	WHERE b.id = $1 AND b.vault_id = $2 AND (b.place = 'tree' OR b.owner_id = $3) RETURNING b.id, b.next_number - 1 AS number`

// CreateStory adds a story at the bottom of its column.
func (s *Store) CreateStory(ctx context.Context, sc Scope, boardID string, in NewStory) (Story, error) {
	title, err := requireText(in.Title, 300, "the title")
	if err != nil {
		return Story{}, err
	}
	if err := validOptionalDay(in.DueOn); err != nil {
		return Story{}, err
	}
	kind := in.Kind
	if kind == "" {
		kind = "story"
	}
	if err := validKind(kind); err != nil {
		return Story{}, err
	}
	st, err := scanStory(s.pool.QueryRow(ctx, `WITH b AS (`+takeNumber+`)
		INSERT INTO stories (id, board_id, number, column_id, epic_id, title, description, due_on, position, kind)
		SELECT $4, b.id, b.number, $5, $6, $7, $8, $9::date, (SELECT COALESCE(max(position), 0) + 1 FROM stories WHERE column_id = $5), $10
		FROM b
		RETURNING `+storyColumns, boardID, sc.VaultID, sc.UserID, newID(in.ID), in.ColumnID, in.EpicID, title, in.Description, in.DueOn, kind))
	return st, mapErr(orNotFound(err, "board"), "", missingColumnOrEpic)
}

func (s *Store) UpdateStory(ctx context.Context, sc Scope, id string, patch StoryPatch) (Story, error) {
	var u update
	if patch.Title != nil {
		title, err := requireText(*patch.Title, 300, "the title")
		if err != nil {
			return Story{}, err
		}
		u.set("title", title)
	}
	if patch.Description != nil {
		u.set("description", *patch.Description)
	}
	if patch.ColumnID != nil {
		day, err := dayOr(deref(patch.Today))
		if err != nil {
			return Story{}, err
		}
		col := u.set("column_id", *patch.ColumnID)
		// Reaching a done column marks the story done that day; leaving the done columns, not done
		u.raw(fmt.Sprintf(`done_on = CASE WHEN (SELECT category FROM board_columns WHERE id = %s) = 'done'
			THEN CASE WHEN (SELECT category FROM board_columns WHERE id = stories.column_id) = 'done' THEN done_on ELSE %s::date END END`,
			col, u.arg(day)))
	}
	if patch.EpicID.Set {
		u.set("epic_id", patch.EpicID.Value)
	}
	if patch.DueOn.Set {
		if err := validOptionalDay(patch.DueOn.Value); err != nil {
			return Story{}, err
		}
		u.set("due_on", patch.DueOn.Value)
	}
	if patch.Position != nil {
		u.set("position", *patch.Position)
	}
	if patch.Kind != nil {
		if err := validKind(*patch.Kind); err != nil {
			return Story{}, err
		}
		u.set("kind", *patch.Kind)
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Story{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if patch.AssigneeID.Set {
		if who := patch.AssigneeID.Value; who != nil {
			// Only to someone who reaches the story's board of the tree
			var ok bool
			if err := tx.QueryRow(ctx, `SELECT b.place = 'tree' AND EXISTS (`+reachesBoard+`)
				FROM stories st JOIN boards b ON b.id = st.board_id WHERE st.id = $1 AND b.vault_id = $2`, id, sc.VaultID, *who).Scan(&ok); err != nil {
				return Story{}, orNotFound(err, "story")
			}
			if !ok {
				return Story{}, invalid("only someone who can see the board, on a board of the notes tree, can be given a story")
			}
		}
		u.set("assignee_id", patch.AssigneeID.Value)
	}
	var st Story
	if u.empty() {
		st, err = scanStory(tx.QueryRow(ctx, selectRow("stories", boardRow, storyColumns)+" FOR UPDATE", id, sc.VaultID, sc.UserID))
	} else {
		u.raw("updated_at = now()")
		st, err = scanStory(tx.QueryRow(ctx, u.sql("stories", boardRow, storyColumns), u.params(id, sc)...))
	}
	if err != nil {
		return Story{}, mapErr(orNotFound(err, "story"), "", missingColumnOrEpic)
	}
	// The story is in scope and locked: its labels and blockers are replaced inside its board
	if patch.LabelIDs != nil {
		if _, err := tx.Exec(ctx, `DELETE FROM story_labels WHERE story_id = $1`, id); err != nil {
			return Story{}, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO story_labels (board_id, story_id, label_id) SELECT $1, $2, unnest($3::uuid[])`,
			st.BoardID, id, *patch.LabelIDs); err != nil {
			return Story{}, mapErr(err, "", "the label is not on this board")
		}
	}
	if patch.BlockedBy != nil {
		if _, err := tx.Exec(ctx, `DELETE FROM story_blockers WHERE story_id = $1`, id); err != nil {
			return Story{}, err
		}
		for _, by := range *patch.BlockedBy {
			// A story it waits for must not wait for it, however far round
			var loop bool
			if err := tx.QueryRow(ctx, `WITH RECURSIVE chain AS (
					SELECT blocked_by FROM story_blockers WHERE story_id = $1
					UNION
					SELECT b.blocked_by FROM story_blockers b JOIN chain c ON b.story_id = c.blocked_by
				) SELECT $1 = $2 OR EXISTS (SELECT 1 FROM chain WHERE blocked_by = $2)`, by, id).Scan(&loop); err != nil {
				return Story{}, mapErr(err, "", "the story it waits for is not on this board")
			}
			if loop {
				return Story{}, invalid("that would make the stories wait for each other")
			}
			if _, err := tx.Exec(ctx, `INSERT INTO story_blockers (board_id, story_id, blocked_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
				st.BoardID, id, by); err != nil {
				return Story{}, mapErr(err, "", "the story it waits for is not on this board")
			}
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Story{}, err
	}
	labels, blockers, err := s.storyLinks(ctx, st.BoardID)
	if list := labels[st.ID]; list != nil {
		st.LabelIDs = list
	}
	if list := blockers[st.ID]; list != nil {
		st.BlockedBy = list
	}
	return st, err
}

func validKind(k string) error {
	if k != "story" && k != "task" && k != "bug" {
		return invalid("a card is a story, a task or a bug")
	}
	return nil
}

// storyLinks returns a board's labels on each story, and what each waits for.
func (s *Store) storyLinks(ctx context.Context, boardID string) (labels, blockers map[string][]string, err error) {
	labels, blockers = map[string][]string{}, map[string][]string{}
	rows, err := s.pool.Query(ctx, `SELECT story_id::text, label_id::text FROM story_labels WHERE board_id = $1`, boardID)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var story, label string
		if err := rows.Scan(&story, &label); err != nil {
			rows.Close()
			return nil, nil, err
		}
		labels[story] = append(labels[story], label)
	}
	rows.Close()
	rows, err = s.pool.Query(ctx, `SELECT story_id::text, blocked_by::text FROM story_blockers WHERE board_id = $1`, boardID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var story, by string
		if err := rows.Scan(&story, &by); err != nil {
			return nil, nil, err
		}
		blockers[story] = append(blockers[story], by)
	}
	return labels, blockers, rows.Err()
}

func scanLabel(row pgx.Row) (Label, error) {
	var l Label
	err := row.Scan(&l.ID, &l.BoardID, &l.Name, &l.Color)
	return l, err
}

func labelTaken(name string) string {
	return fmt.Sprintf("a label named %q is on this board already", name)
}

// CreateLabel adds a label to one of the member's boards.
func (s *Store) CreateLabel(ctx context.Context, sc Scope, boardID, id, name, color string) (Label, error) {
	name, err := requireText(name, 40, "the label")
	if err != nil {
		return Label{}, err
	}
	if color, err = cleanColor(color); err != nil {
		return Label{}, err
	}
	l, err := scanLabel(s.pool.QueryRow(ctx, `INSERT INTO labels (id, board_id, name, color)
		SELECT $4, b.id, $5, $6 FROM boards b WHERE b.id = $1 AND b.vault_id = $2 AND (b.place = 'tree' OR b.owner_id = $3)
		RETURNING `+labelColumns, boardID, sc.VaultID, sc.UserID, newID(id), name, color))
	return l, mapErr(orNotFound(err, "board"), labelTaken(name), "")
}

func (s *Store) UpdateLabel(ctx context.Context, sc Scope, id string, name, color *string) (Label, error) {
	var u update
	var n string
	if name != nil {
		var err error
		if n, err = requireText(*name, 40, "the label"); err != nil {
			return Label{}, err
		}
		u.set("name", n)
	}
	if color != nil {
		c, err := cleanColor(*color)
		if err != nil {
			return Label{}, err
		}
		u.set("color", c)
	}
	if u.empty() {
		l, err := scanLabel(s.pool.QueryRow(ctx, selectRow("labels", boardRow, labelColumns), id, sc.VaultID, sc.UserID))
		return l, orNotFound(err, "label")
	}
	l, err := scanLabel(s.pool.QueryRow(ctx, u.sql("labels", boardRow, labelColumns), u.params(id, sc)...))
	return l, mapErr(orNotFound(err, "label"), labelTaken(n), "")
}

// DeleteLabel removes a label from its board and from the stories that had it.
func (s *Store) DeleteLabel(ctx context.Context, sc Scope, id string) error {
	return deleteRow(ctx, s, "labels", boardRow, sc, id, "label")
}

// TodayStories lists the stories Today shows, when the person wants them: on the member's boards in the vault, not
// done, and in progress or due by day.
func (s *Store) TodayStories(ctx context.Context, sc Scope, day string) ([]DueStory, error) {
	if err := validDay(day); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `SELECT s.id::text, s.board_id::text, s.number, s.column_id::text, s.epic_id::text, s.title,
			s.description, s.due_on::text, s.position, s.done_on::text, s.kind, s.created_at, s.updated_at, b.name, b.key,
			(SELECT d.id::text FROM board_columns d WHERE d.board_id = b.id AND d.category = 'done' ORDER BY d.position LIMIT 1),
			s.assignee_id::text
		FROM stories s JOIN boards b ON b.id = s.board_id JOIN board_columns c ON c.id = s.column_id
		WHERE b.vault_id = $1 AND c.category <> 'done'
		  AND ((b.place = 'personal' AND b.owner_id = $2) OR (b.place = 'tree' AND s.assignee_id = $2))
		  AND (c.category = 'doing' OR s.due_on <= $3::date)
		ORDER BY s.due_on NULLS LAST, b.name, s.position`, sc.VaultID, sc.UserID, day)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (DueStory, error) {
		var d DueStory
		err := row.Scan(&d.ID, &d.BoardID, &d.Number, &d.ColumnID, &d.EpicID, &d.Title, &d.Description, &d.DueOn, &d.Position,
			&d.DoneOn, &d.Kind, &d.CreatedAt, &d.UpdatedAt, &d.BoardName, &d.BoardKey, &d.DoneColumnID, &d.AssigneeID)
		d.Items, d.LabelIDs, d.BlockedBy = []Item{}, []string{}, []string{}
		return d, err
	})
	if err != nil {
		return nil, err
	}
	ids := make([]string, len(list))
	for i, d := range list {
		ids[i] = d.ID
	}
	items, err := s.itemsOf(ctx, "story_id", ids)
	for i := range list {
		if l := items[list[i].ID]; l != nil {
			list[i].Items = l
		}
	}
	return list, err
}

func (s *Store) DeleteStory(ctx context.Context, sc Scope, id string) error {
	return deleteRow(ctx, s, "stories", boardRow, sc, id, "story")
}

// DueStories lists the stories due between from and to, on the member's own boards and the board pages they reach
// (folders as Boards).
func (s *Store) DueStories(ctx context.Context, sc Scope, from, to string, folders *[]string) ([]DueStory, error) {
	if err := validDay(from); err != nil {
		return nil, err
	}
	if err := validDay(to); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `SELECT s.id::text, s.board_id::text, s.number, s.column_id::text, s.epic_id::text, s.title,
			s.description, s.due_on::text, s.position, s.done_on::text, s.kind, s.created_at, s.updated_at, b.name, b.key,
			(SELECT c.category = 'done' FROM board_columns c WHERE c.id = s.column_id), s.assignee_id::text
		FROM stories s JOIN boards b ON b.id = s.board_id
		WHERE b.vault_id = $3 AND s.due_on BETWEEN $1::date AND $2::date
		  AND ((b.place = 'personal' AND b.owner_id = $4) OR (b.place = 'tree' AND ($5::uuid[] IS NULL OR b.folder_id = ANY($5::uuid[]))))
		ORDER BY s.due_on, lower(s.title)`, from, to, sc.VaultID, sc.UserID, folders)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (DueStory, error) {
		var d DueStory
		err := row.Scan(&d.ID, &d.BoardID, &d.Number, &d.ColumnID, &d.EpicID, &d.Title, &d.Description, &d.DueOn, &d.Position,
			&d.DoneOn, &d.Kind, &d.CreatedAt, &d.UpdatedAt, &d.BoardName, &d.BoardKey, &d.Done, &d.AssigneeID)
		d.Items, d.LabelIDs, d.BlockedBy = []Item{}, []string{}, []string{}
		return d, err
	})
}

// reachesBoard is true when the person $3 reaches the board b, a page of the tree: a member of its vault, or someone
// it was shared with through its folder or one above it.
const reachesBoard = `SELECT 1 FROM users u WHERE u.id = $3 AND NOT u.disabled AND (
	EXISTS (SELECT 1 FROM vault_members m WHERE m.vault_id = b.vault_id AND m.user_id = u.id)
	OR EXISTS (WITH RECURSIVE up AS (
			SELECT f.id, f.parent_id FROM folders f WHERE f.id = b.folder_id
			UNION ALL SELECT f.id, f.parent_id FROM folders f JOIN up ON f.id = up.parent_id)
		SELECT 1 FROM shares sh WHERE sh.vault_id = b.vault_id AND sh.user_id = u.id AND sh.folder_id IN (SELECT id FROM up)))`

// BoardPeople lists who can be given the stories of a board of the tree: the vault's members, and those it was
// shared with through its folder or one above it. One's own board has nobody else.
func (s *Store) BoardPeople(ctx context.Context, sc Scope, b Board) ([]Person, error) {
	if b.Place != "tree" {
		return []Person{}, nil
	}
	rows, err := s.pool.Query(ctx, `WITH RECURSIVE up AS (
			SELECT f.id, f.parent_id FROM folders f WHERE f.id = $2 AND f.vault_id = $1
			UNION ALL SELECT f.id, f.parent_id FROM folders f JOIN up ON f.id = up.parent_id)
		SELECT u.id::text, u.username, u.display_name FROM users u WHERE NOT u.disabled AND (
			u.id IN (SELECT user_id FROM vault_members WHERE vault_id = $1)
			OR u.id IN (SELECT user_id FROM shares WHERE vault_id = $1 AND folder_id IN (SELECT id FROM up)))
		ORDER BY lower(COALESCE(NULLIF(u.display_name, ''), u.username))`, sc.VaultID, b.FolderID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Person, error) {
		var p Person
		err := r.Scan(&p.ID, &p.Username, &p.DisplayName)
		return p, err
	})
}
