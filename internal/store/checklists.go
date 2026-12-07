package store

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// Item is a step of a task or a story. Checks lists the days it was checked: for a one-off task or a story it is done
// once checked; for a repeating task, on each day it was.
type Item struct {
	ID       string   `json:"id"`
	TaskID   *string  `json:"taskId"`
	StoryID  *string  `json:"storyId"`
	Text     string   `json:"text"`
	Position float64  `json:"position"`
	Checks   []string `json:"checks"`
}

const itemColumns = `id::text, task_id::text, story_id::text, text, position, checks::text[]`

// itemRow keeps the items whose task or story is the member's own in the vault ($2 the vault, $3 the member).
const itemRow = `(task_id IN (SELECT id FROM tasks WHERE vault_id = $2 AND owner_id = $3)
	OR story_id IN (SELECT st.id FROM stories st JOIN boards b ON b.id = st.board_id
		WHERE b.vault_id = $2 AND (b.place = 'tree' OR b.owner_id = $3)))`

func scanItem(row pgx.Row) (Item, error) {
	var it Item
	err := row.Scan(&it.ID, &it.TaskID, &it.StoryID, &it.Text, &it.Position, &it.Checks)
	if it.Checks == nil {
		it.Checks = []string{}
	}
	return it, err
}

// itemsOf returns the items of the tasks or stories ids (by task_id or story_id), by their parent, in order.
func (s *Store) itemsOf(ctx context.Context, parent string, ids []string) (map[string][]Item, error) {
	out := map[string][]Item{}
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := s.pool.Query(ctx, `SELECT `+itemColumns+` FROM checklist_items WHERE `+parent+` = ANY($1::uuid[]) ORDER BY position, created_at`, ids)
	if err != nil {
		return nil, err
	}
	items, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (Item, error) { return scanItem(r) })
	for _, it := range items {
		key := deref(it.TaskID)
		if parent == "story_id" {
			key = deref(it.StoryID)
		}
		out[key] = append(out[key], it)
	}
	return out, err
}

// NewItem adds a step to a task (TaskID) or a story (StoryID).
type NewItem struct {
	ID      string
	TaskID  *string
	StoryID *string
	Text    string
}

// AddItem adds a step at the end of its task's or story's checklist, which must be the member's own.
func (s *Store) AddItem(ctx context.Context, sc Scope, in NewItem) (Item, error) {
	text, err := requireText(in.Text, 300, "the step")
	if err != nil {
		return Item{}, err
	}
	if (in.TaskID == nil) == (in.StoryID == nil) {
		return Item{}, invalid("a step is of a task or of a story")
	}
	parent, parentID, own := "task_id", in.TaskID, `SELECT 1 FROM tasks WHERE id = $4 AND vault_id = $2 AND owner_id = $3`
	if in.StoryID != nil {
		parent, parentID, own = "story_id", in.StoryID, `SELECT 1 FROM stories st JOIN boards b ON b.id = st.board_id
			WHERE st.id = $4 AND b.vault_id = $2 AND (b.place = 'tree' OR b.owner_id = $3)`
	}
	it, err := scanItem(s.pool.QueryRow(ctx, fmt.Sprintf(`INSERT INTO checklist_items (id, %[1]s, text, position)
		SELECT $1, $4, $5, (SELECT COALESCE(max(position), 0) + 1 FROM checklist_items WHERE %[1]s = $4)
		WHERE EXISTS (%[2]s)
		RETURNING `+itemColumns, parent, own), newID(in.ID), sc.VaultID, sc.UserID, *parentID, text))
	return it, orNotFound(err, "task or story")
}

func (s *Store) UpdateItem(ctx context.Context, sc Scope, id string, text *string, position *float64) (Item, error) {
	var u update
	if text != nil {
		t, err := requireText(*text, 300, "the step")
		if err != nil {
			return Item{}, err
		}
		u.set("text", t)
	}
	if position != nil {
		u.set("position", *position)
	}
	if u.empty() {
		it, err := scanItem(s.pool.QueryRow(ctx, selectRow("checklist_items", itemRow, itemColumns), id, sc.VaultID, sc.UserID))
		return it, orNotFound(err, "step")
	}
	it, err := scanItem(s.pool.QueryRow(ctx, u.sql("checklist_items", itemRow, itemColumns), u.params(id, sc)...))
	return it, orNotFound(err, "step")
}

// SetItemDone checks a step on day, or unchecks it. A step of a repeating task keeps each day apart; any other step
// is done or not, on the last day it was checked.
func (s *Store) SetItemDone(ctx context.Context, sc Scope, id, day string, done bool) (Item, error) {
	if err := validDay(day); err != nil {
		return Item{}, err
	}
	it, err := scanItem(s.pool.QueryRow(ctx, `UPDATE checklist_items SET checks = CASE
			WHEN task_id IS NOT NULL AND (SELECT repeat FROM tasks WHERE id = task_id) <> '' THEN
				CASE WHEN $5 THEN (SELECT array_agg(DISTINCT d ORDER BY d) FROM unnest(array_append(checks, $4::date)) AS d)
				ELSE array_remove(checks, $4::date) END
			WHEN $5 THEN ARRAY[$4::date]
			ELSE '{}'::date[]
		END
		WHERE id = $1 AND `+itemRow+` RETURNING `+itemColumns, id, sc.VaultID, sc.UserID, day, done))
	return it, orNotFound(err, "step")
}

func (s *Store) DeleteItem(ctx context.Context, sc Scope, id string) error {
	return deleteRow(ctx, s, "checklist_items", itemRow, sc, id, "step")
}

// DayLog is what was done on a day: tasks closed (and repeating ones checked), steps checked, and stories that
// reached a done column.
type DayLog struct {
	Tasks   []LoggedTask  `json:"tasks"`
	Items   []LoggedItem  `json:"items"`
	Stories []LoggedStory `json:"stories"`
	// Events are the checkable routines and events checked off that day
	Events []LoggedTask `json:"events"`
}

type LoggedTask struct {
	ID     string  `json:"id"`
	Title  string  `json:"title"`
	AreaID *string `json:"areaId"`
}

type LoggedItem struct {
	ID string `json:"id"`
	// Of is the title of the task or story the step is in
	Of      string  `json:"of"`
	TaskID  *string `json:"taskId"`
	StoryID *string `json:"storyId"`
	Text    string  `json:"text"`
}

type LoggedStory struct {
	ID        string `json:"id"`
	BoardID   string `json:"boardId"`
	BoardName string `json:"boardName"`
	Title     string `json:"title"`
}

// Log is what the member did on day in the vault.
func (s *Store) Log(ctx context.Context, sc Scope, day string) (DayLog, error) {
	l := DayLog{Tasks: []LoggedTask{}, Items: []LoggedItem{}, Stories: []LoggedStory{}, Events: []LoggedTask{}}
	if err := validDay(day); err != nil {
		return l, err
	}
	rows, err := s.pool.Query(ctx, `SELECT id::text, title, area_id::text FROM tasks
		WHERE vault_id = $1 AND owner_id = $2 AND (done_on = $3::date OR $3::date = ANY(checks)) ORDER BY title`, sc.VaultID, sc.UserID, day)
	if err != nil {
		return l, err
	}
	if l.Tasks, err = pgx.CollectRows(rows, pgx.RowToStructByPos[LoggedTask]); err != nil {
		return l, err
	}
	rows, err = s.pool.Query(ctx, `SELECT i.id::text, COALESCE(t.title, st.title), i.task_id::text, i.story_id::text, i.text
		FROM checklist_items i
		LEFT JOIN tasks t ON t.id = i.task_id
		LEFT JOIN stories st ON st.id = i.story_id
		WHERE $3::date = ANY(i.checks) AND `+itemRowJoined+`
		ORDER BY COALESCE(t.title, st.title), i.position`, sc.VaultID, sc.UserID, day)
	if err != nil {
		return l, err
	}
	if l.Items, err = pgx.CollectRows(rows, pgx.RowToStructByPos[LoggedItem]); err != nil {
		return l, err
	}
	rows, err = s.pool.Query(ctx, `SELECT st.id::text, b.id::text, b.name, st.title FROM stories st JOIN boards b ON b.id = st.board_id
		WHERE b.vault_id = $1 AND b.owner_id = $2 AND st.done_on = $3::date ORDER BY b.name, st.title`, sc.VaultID, sc.UserID, day)
	if err != nil {
		return l, err
	}
	if l.Stories, err = pgx.CollectRows(rows, pgx.RowToStructByPos[LoggedStory]); err != nil {
		return l, err
	}
	rows, err = s.pool.Query(ctx, `SELECT id::text, title, area_id::text FROM events
		WHERE vault_id = $1 AND owner_id = $2 AND $3::date = ANY(checks) ORDER BY starts NULLS FIRST, title`, sc.VaultID, sc.UserID, day)
	if err != nil {
		return l, err
	}
	l.Events, err = pgx.CollectRows(rows, pgx.RowToStructByPos[LoggedTask])
	for _, list := range []*[]LoggedTask{&l.Tasks, &l.Events} {
		if *list == nil {
			*list = []LoggedTask{}
		}
	}
	if l.Stories == nil {
		l.Stories = []LoggedStory{}
	}
	return l, err
}

// itemRowJoined is itemRow for a query that joined the item's task (t) and story (st), with $1 the vault and $2 the
// member.
const itemRowJoined = `((t.vault_id = $1 AND t.owner_id = $2)
	OR st.board_id IN (SELECT b.id FROM boards b WHERE b.vault_id = $1 AND b.owner_id = $2 AND b.place = 'personal'))`
