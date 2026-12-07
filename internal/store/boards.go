package store

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// Board is a kanban board: columns in order, with stories in them. The last column is where finished stories go.
type Board struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	AreaID    *string   `json:"areaId"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type Column struct {
	ID       string  `json:"id"`
	BoardID  string  `json:"boardId"`
	Name     string  `json:"name"`
	Position float64 `json:"position"`
}

// Epic is the parent of stories that belong to one larger piece of work.
type Epic struct {
	ID          string `json:"id"`
	BoardID     string `json:"boardId"`
	Title       string `json:"title"`
	Color       string `json:"color"`
	Description string `json:"description"`
}

type Story struct {
	ID          string    `json:"id"`
	BoardID     string    `json:"boardId"`
	ColumnID    string    `json:"columnId"`
	EpicID      *string   `json:"epicId"`
	Title       string    `json:"title"`
	Description string    `json:"description"`
	DueOn       *string   `json:"dueOn"`
	Position    float64   `json:"position"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

// BoardDetail is everything a board's page shows.
type BoardDetail struct {
	Board   Board    `json:"board"`
	Columns []Column `json:"columns"`
	Epics   []Epic   `json:"epics"`
	Stories []Story  `json:"stories"`
}

// DueStory is a story with a due date, for the calendar.
type DueStory struct {
	Story
	BoardName string `json:"boardName"`
	// Done is true when the story is in its board's last column.
	Done bool `json:"done"`
}

type NewBoard struct {
	ID     string
	Name   string
	AreaID *string
}

type BoardPatch struct {
	Name   *string
	AreaID Optional[string]
}

type NewStory struct {
	ID          string
	ColumnID    string
	EpicID      *string
	Title       string
	Description string
	DueOn       *string
}

type StoryPatch struct {
	Title       *string
	Description *string
	ColumnID    *string
	EpicID      Optional[string]
	DueOn       Optional[string]
	Position    *float64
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

// The columns a new board starts with.
var defaultColumns = []string{"To do", "In progress", "Done"}

const (
	boardColumns  = `id::text, name, area_id::text, created_at, updated_at`
	columnColumns = `id::text, board_id::text, name, position`
	epicColumns   = `id::text, board_id::text, title, color, description`
	storyColumns  = `id::text, board_id::text, column_id::text, epic_id::text, title, description, due_on::text, position, created_at, updated_at`
)

func scanBoard(row pgx.Row) (Board, error) {
	var b Board
	err := row.Scan(&b.ID, &b.Name, &b.AreaID, &b.CreatedAt, &b.UpdatedAt)
	return b, err
}

func scanColumn(row pgx.Row) (Column, error) {
	var c Column
	err := row.Scan(&c.ID, &c.BoardID, &c.Name, &c.Position)
	return c, err
}

func scanEpic(row pgx.Row) (Epic, error) {
	var e Epic
	err := row.Scan(&e.ID, &e.BoardID, &e.Title, &e.Color, &e.Description)
	return e, err
}

func scanStory(row pgx.Row) (Story, error) {
	var s Story
	err := row.Scan(&s.ID, &s.BoardID, &s.ColumnID, &s.EpicID, &s.Title, &s.Description, &s.DueOn, &s.Position, &s.CreatedAt, &s.UpdatedAt)
	return s, err
}

func boardTaken(name string) string { return fmt.Sprintf("a board named %q already exists", name) }

func (s *Store) Boards(ctx context.Context) ([]Board, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+boardColumns+` FROM boards ORDER BY lower(name)`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (Board, error) { return scanBoard(row) })
}

func (s *Store) Board(ctx context.Context, id string) (BoardDetail, error) {
	var d BoardDetail
	var err error
	if d.Board, err = scanBoard(s.pool.QueryRow(ctx, `SELECT `+boardColumns+` FROM boards WHERE id = $1`, id)); err != nil {
		return d, orNotFound(err, "board")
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
	d.Stories, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (Story, error) { return scanStory(row) })
	return d, err
}

// CreateBoard makes a board with the default columns.
func (s *Store) CreateBoard(ctx context.Context, in NewBoard) (Board, error) {
	name, err := requireText(in.Name, 80, "the name")
	if err != nil {
		return Board{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Board{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit
	b, err := scanBoard(tx.QueryRow(ctx, `INSERT INTO boards (id, name, area_id) VALUES ($1, $2, $3) RETURNING `+boardColumns,
		newID(in.ID), name, in.AreaID))
	if err != nil {
		return Board{}, mapErr(err, boardTaken(name), missingArea)
	}
	for i, col := range defaultColumns {
		if _, err := tx.Exec(ctx, `INSERT INTO board_columns (id, board_id, name, position) VALUES ($1, $2, $3, $4)`,
			newID(""), b.ID, col, i+1); err != nil {
			return Board{}, err
		}
	}
	return b, tx.Commit(ctx)
}

func (s *Store) UpdateBoard(ctx context.Context, id string, patch BoardPatch) (Board, error) {
	var u update
	var name string
	if patch.Name != nil {
		var err error
		if name, err = requireText(*patch.Name, 80, "the name"); err != nil {
			return Board{}, err
		}
		u.set("name", name)
	}
	if patch.AreaID.Set {
		u.set("area_id", patch.AreaID.Value)
	}
	if u.empty() {
		b, err := scanBoard(s.pool.QueryRow(ctx, `SELECT `+boardColumns+` FROM boards WHERE id = $1`, id))
		return b, orNotFound(err, "board")
	}
	u.raw("updated_at = now()")
	b, err := scanBoard(s.pool.QueryRow(ctx, u.sql("boards", boardColumns), u.params(id)...))
	return b, mapErr(orNotFound(err, "board"), boardTaken(name), missingArea)
}

// DeleteBoard removes a board with its columns, epics and stories.
func (s *Store) DeleteBoard(ctx context.Context, id string) error {
	return deleteRow(ctx, s, "boards", id, "board")
}

func (s *Store) CreateColumn(ctx context.Context, boardID, id, name string) (Column, error) {
	name, err := requireText(name, 60, "the name")
	if err != nil {
		return Column{}, err
	}
	c, err := scanColumn(s.pool.QueryRow(ctx, `INSERT INTO board_columns (id, board_id, name, position)
		VALUES ($1, $2, $3, (SELECT COALESCE(max(position), 0) + 1 FROM board_columns WHERE board_id = $2)) RETURNING `+columnColumns,
		newID(id), boardID, name))
	return c, mapErr(err, "", "the board doesn't exist")
}

func (s *Store) UpdateColumn(ctx context.Context, id string, name *string, position *float64) (Column, error) {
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
	if u.empty() {
		c, err := scanColumn(s.pool.QueryRow(ctx, `SELECT `+columnColumns+` FROM board_columns WHERE id = $1`, id))
		return c, orNotFound(err, "column")
	}
	c, err := scanColumn(s.pool.QueryRow(ctx, u.sql("board_columns", columnColumns), u.params(id)...))
	return c, orNotFound(err, "column")
}

// DeleteColumn removes an empty column. One that still holds stories answers a conflict.
func (s *Store) DeleteColumn(ctx context.Context, id string) error {
	err := deleteRow(ctx, s, "board_columns", id, "column")
	if isPgCode(err, "23503") {
		return conflict("move or delete the stories in this column first")
	}
	return err
}

func (s *Store) CreateEpic(ctx context.Context, boardID string, in NewEpic) (Epic, error) {
	title, err := requireText(in.Title, 120, "the title")
	if err != nil {
		return Epic{}, err
	}
	color, err := cleanColor(in.Color)
	if err != nil {
		return Epic{}, err
	}
	e, err := scanEpic(s.pool.QueryRow(ctx, `INSERT INTO epics (id, board_id, title, color, description)
		VALUES ($1, $2, $3, $4, $5) RETURNING `+epicColumns, newID(in.ID), boardID, title, color, in.Description))
	return e, mapErr(err, "", "the board doesn't exist")
}

func (s *Store) UpdateEpic(ctx context.Context, id string, patch EpicPatch) (Epic, error) {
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
		e, err := scanEpic(s.pool.QueryRow(ctx, `SELECT `+epicColumns+` FROM epics WHERE id = $1`, id))
		return e, orNotFound(err, "epic")
	}
	e, err := scanEpic(s.pool.QueryRow(ctx, u.sql("epics", epicColumns), u.params(id)...))
	return e, orNotFound(err, "epic")
}

// DeleteEpic removes an epic. Its stories stay, without an epic.
func (s *Store) DeleteEpic(ctx context.Context, id string) error {
	return deleteRow(ctx, s, "epics", id, "epic")
}

const missingColumnOrEpic = "the column or the epic is not on this board"

// CreateStory adds a story at the bottom of its column.
func (s *Store) CreateStory(ctx context.Context, boardID string, in NewStory) (Story, error) {
	title, err := requireText(in.Title, 300, "the title")
	if err != nil {
		return Story{}, err
	}
	if err := validOptionalDay(in.DueOn); err != nil {
		return Story{}, err
	}
	st, err := scanStory(s.pool.QueryRow(ctx, `INSERT INTO stories (id, board_id, column_id, epic_id, title, description, due_on, position)
		VALUES ($1, $2, $3, $4, $5, $6, $7::date, (SELECT COALESCE(max(position), 0) + 1 FROM stories WHERE column_id = $3))
		RETURNING `+storyColumns, newID(in.ID), boardID, in.ColumnID, in.EpicID, title, in.Description, in.DueOn))
	return st, mapErr(err, "", missingColumnOrEpic)
}

func (s *Store) UpdateStory(ctx context.Context, id string, patch StoryPatch) (Story, error) {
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
		u.set("column_id", *patch.ColumnID)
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
	if u.empty() {
		st, err := scanStory(s.pool.QueryRow(ctx, `SELECT `+storyColumns+` FROM stories WHERE id = $1`, id))
		return st, orNotFound(err, "story")
	}
	u.raw("updated_at = now()")
	st, err := scanStory(s.pool.QueryRow(ctx, u.sql("stories", storyColumns), u.params(id)...))
	return st, mapErr(orNotFound(err, "story"), "", missingColumnOrEpic)
}

func (s *Store) DeleteStory(ctx context.Context, id string) error {
	return deleteRow(ctx, s, "stories", id, "story")
}

// DueStories lists the stories due between from and to, on every board.
func (s *Store) DueStories(ctx context.Context, from, to string) ([]DueStory, error) {
	if err := validDay(from); err != nil {
		return nil, err
	}
	if err := validDay(to); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `SELECT s.id::text, s.board_id::text, s.column_id::text, s.epic_id::text, s.title,
			s.description, s.due_on::text, s.position, s.created_at, s.updated_at, b.name,
			s.column_id = (SELECT c.id FROM board_columns c WHERE c.board_id = s.board_id ORDER BY c.position DESC LIMIT 1)
		FROM stories s JOIN boards b ON b.id = s.board_id
		WHERE s.due_on BETWEEN $1::date AND $2::date ORDER BY s.due_on, lower(s.title)`, from, to)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (DueStory, error) {
		var d DueStory
		err := row.Scan(&d.ID, &d.BoardID, &d.ColumnID, &d.EpicID, &d.Title, &d.Description, &d.DueOn, &d.Position,
			&d.CreatedAt, &d.UpdatedAt, &d.BoardName, &d.Done)
		return d, err
	})
}
