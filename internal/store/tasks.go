package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// Task is a small, concrete action planned for a day.
//
// A one-off task (Repeat "") stays due until it is done: DoneOn is the day that happened. A repeating task happens
// on each day its rule gives, from Day on, and Checks lists the days it was done; a missed day is just missed.
type Task struct {
	ID     string  `json:"id"`
	Title  string  `json:"title"`
	AreaID *string `json:"areaId"`
	Day    string  `json:"day"`
	Repeat string  `json:"repeat"`
	// Until is a repeating task's last day, when it has one
	Until    *string  `json:"until"`
	DoneOn   *string  `json:"doneOn"`
	Checks   []string `json:"checks"`
	Position float64  `json:"position"`
	// Items is the task's checklist
	Items     []Item    `json:"items"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type NewTask struct {
	ID     string
	Title  string
	AreaID *string
	Day    string
	Repeat string
	Until  *string
}

type TaskPatch struct {
	Title    *string
	AreaID   Optional[string]
	Day      *string
	Repeat   *string
	Until    Optional[string]
	Position *float64
}

const taskColumns = `id::text, title, area_id::text, day::text, repeat, until::text, done_on::text, checks::text[], position, created_at, updated_at`

func scanTask(row pgx.Row) (Task, error) {
	var t Task
	err := row.Scan(&t.ID, &t.Title, &t.AreaID, &t.Day, &t.Repeat, &t.Until, &t.DoneOn, &t.Checks, &t.Position, &t.CreatedAt, &t.UpdatedAt)
	t.Items = []Item{}
	return t, err
}

const missingArea = "the area doesn't exist"

// Tasks returns what the days from..to need: one-off tasks planned or done in those days, the ones still due from
// before them (they carry over), and every repeating task that has started by the last day.
func (s *Store) Tasks(ctx context.Context, sc Scope, from, to string) ([]Task, error) {
	if err := validDay(from); err != nil {
		return nil, err
	}
	if err := validDay(to); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `SELECT `+taskColumns+` FROM tasks
		WHERE vault_id = $3 AND owner_id = $4
		  AND ((repeat <> '' AND day <= $2::date AND (until IS NULL OR until >= $1::date))
		    OR (repeat = '' AND (day BETWEEN $1::date AND $2::date
		                         OR done_on BETWEEN $1::date AND $2::date
		                         OR (done_on IS NULL AND day < $1::date))))
		ORDER BY position, created_at`, from, to, sc.VaultID, sc.UserID)
	if err != nil {
		return nil, err
	}
	tasks, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Task, error) { return scanTask(row) })
	if err != nil {
		return nil, err
	}
	ids := make([]string, len(tasks))
	for i, t := range tasks {
		ids[i] = t.ID
	}
	items, err := s.itemsOf(ctx, "task_id", ids)
	for i := range tasks {
		if list := items[tasks[i].ID]; list != nil {
			tasks[i].Items = list
		}
	}
	return tasks, err
}

func (s *Store) CreateTask(ctx context.Context, sc Scope, in NewTask) (Task, error) {
	title, err := requireText(in.Title, 300, "the task")
	if err != nil {
		return Task{}, err
	}
	if err := validDay(in.Day); err != nil {
		return Task{}, err
	}
	repeat, err := CleanRepeat(in.Repeat)
	if err != nil {
		return Task{}, err
	}
	if err := checkUntil(repeat, in.Day, in.Until); err != nil {
		return Task{}, err
	}
	t, err := scanTask(s.pool.QueryRow(ctx, `INSERT INTO tasks (id, vault_id, owner_id, title, area_id, day, repeat, until, position)
		VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8::date, (SELECT COALESCE(max(position), 0) + 1 FROM tasks WHERE vault_id = $2 AND owner_id = $3))
		RETURNING `+taskColumns, newID(in.ID), sc.VaultID, sc.UserID, title, in.AreaID, in.Day, repeat, in.Until))
	return t, mapErr(err, "", missingArea)
}

func (s *Store) UpdateTask(ctx context.Context, sc Scope, id string, patch TaskPatch) (Task, error) {
	var u update
	if patch.Title != nil {
		title, err := requireText(*patch.Title, 300, "the task")
		if err != nil {
			return Task{}, err
		}
		u.set("title", title)
	}
	if patch.AreaID.Set {
		u.set("area_id", patch.AreaID.Value)
	}
	if patch.Day != nil {
		if err := validDay(*patch.Day); err != nil {
			return Task{}, err
		}
		u.set("day", *patch.Day)
	}
	once := false
	if patch.Repeat != nil {
		repeat, err := CleanRepeat(*patch.Repeat)
		if err != nil {
			return Task{}, err
		}
		u.set("repeat", repeat)
		// A task becomes one kind or the other: what it remembered as the other kind no longer applies, a last day
		// included, whatever came with it
		if once = repeat == ""; once {
			u.raw("checks = '{}', until = NULL")
		} else {
			u.raw("done_on = NULL")
		}
	}
	if patch.Until.Set && !once {
		if v := patch.Until.Value; v != nil {
			if err := validDay(*v); err != nil {
				return Task{}, err
			}
		}
		u.set("until", patch.Until.Value)
	}
	if patch.Position != nil {
		u.set("position", *patch.Position)
	}
	if u.empty() {
		t, err := scanTask(s.pool.QueryRow(ctx, selectRow("tasks", ownRow, taskColumns), id, sc.VaultID, sc.UserID))
		return t, orNotFound(err, "task")
	}
	u.raw("updated_at = now()")
	t, err := scanTask(s.pool.QueryRow(ctx, u.sql("tasks", ownRow, taskColumns), u.params(id, sc)...))
	return t, mapErr(orNotFound(err, "task"), "", missingArea)
}

// SetTaskDone marks a task done on day, or not. A one-off task remembers the day it was done; a repeating one adds
// or removes day from its checks.
func (s *Store) SetTaskDone(ctx context.Context, sc Scope, id, day string, done bool) (Task, error) {
	if err := validDay(day); err != nil {
		return Task{}, err
	}
	t, err := scanTask(s.pool.QueryRow(ctx, `UPDATE tasks SET
		done_on = CASE WHEN repeat = '' AND $5 THEN $4::date END,
		checks = CASE
			WHEN repeat = '' THEN checks
			WHEN $5 THEN (SELECT array_agg(DISTINCT d ORDER BY d) FROM unnest(array_append(checks, $4::date)) AS d)
			ELSE array_remove(checks, $4::date)
		END,
		updated_at = now()
		WHERE id = $1 AND `+ownRow+` RETURNING `+taskColumns, id, sc.VaultID, sc.UserID, day, done))
	return t, orNotFound(err, "task")
}

func (s *Store) DeleteTask(ctx context.Context, sc Scope, id string) error {
	return deleteRow(ctx, s, "tasks", ownRow, sc, id, "task")
}
