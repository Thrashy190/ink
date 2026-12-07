package store

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// Event is something that happens on a day: at a time (Starts and Ends, local wall-clock "09:30") or all day (both
// nil). Events do not span days.
type Event struct {
	ID     string  `json:"id"`
	Title  string  `json:"title"`
	Day    string  `json:"day"`
	Starts *string `json:"starts"`
	Ends   *string `json:"ends"`
	AreaID *string `json:"areaId"`
	Notes  string  `json:"notes"`
}

type NewEvent struct {
	ID     string
	Title  string
	Day    string
	Starts *string
	Ends   *string
	AreaID *string
	Notes  string
}

type EventPatch struct {
	Title  *string
	Day    *string
	Times  Optional[[2]string] // Set with a nil Value: all day
	AreaID Optional[string]
	Notes  *string
}

const eventColumns = `id::text, title, day::text, to_char(starts, 'HH24:MI'), to_char(ends, 'HH24:MI'), area_id::text, notes`

func scanEvent(row pgx.Row) (Event, error) {
	var e Event
	err := row.Scan(&e.ID, &e.Title, &e.Day, &e.Starts, &e.Ends, &e.AreaID, &e.Notes)
	return e, err
}

func validTimes(starts, ends string) error {
	if err := validClock(starts); err != nil {
		return err
	}
	if err := validClock(ends); err != nil {
		return err
	}
	if ends <= starts {
		return invalid("an event must end after it starts")
	}
	return nil
}

func (s *Store) Events(ctx context.Context, sc Scope, from, to string) ([]Event, error) {
	if err := validDay(from); err != nil {
		return nil, err
	}
	if err := validDay(to); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `SELECT `+eventColumns+` FROM events
		WHERE vault_id = $3 AND owner_id = $4 AND day BETWEEN $1::date AND $2::date
		ORDER BY day, starts NULLS FIRST, lower(title)`, from, to, sc.VaultID, sc.UserID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (Event, error) { return scanEvent(row) })
}

func (s *Store) CreateEvent(ctx context.Context, sc Scope, in NewEvent) (Event, error) {
	title, err := requireText(in.Title, 300, "the title")
	if err != nil {
		return Event{}, err
	}
	if err := validDay(in.Day); err != nil {
		return Event{}, err
	}
	if (in.Starts == nil) != (in.Ends == nil) {
		return Event{}, invalid("give both a start and an end time, or neither for an all-day event")
	}
	if in.Starts != nil {
		if err := validTimes(*in.Starts, *in.Ends); err != nil {
			return Event{}, err
		}
	}
	e, err := scanEvent(s.pool.QueryRow(ctx, `INSERT INTO events (id, vault_id, owner_id, title, day, starts, ends, area_id, notes)
		VALUES ($1, $2, $3, $4, $5::date, $6::time, $7::time, $8, $9) RETURNING `+eventColumns,
		newID(in.ID), sc.VaultID, sc.UserID, title, in.Day, in.Starts, in.Ends, in.AreaID, in.Notes))
	return e, mapErr(err, "", missingArea)
}

func (s *Store) UpdateEvent(ctx context.Context, sc Scope, id string, patch EventPatch) (Event, error) {
	var u update
	if patch.Title != nil {
		title, err := requireText(*patch.Title, 300, "the title")
		if err != nil {
			return Event{}, err
		}
		u.set("title", title)
	}
	if patch.Day != nil {
		if err := validDay(*patch.Day); err != nil {
			return Event{}, err
		}
		u.set("day", *patch.Day)
	}
	if patch.Times.Set {
		if t := patch.Times.Value; t != nil {
			if err := validTimes(t[0], t[1]); err != nil {
				return Event{}, err
			}
			u.set("starts", t[0])
			u.set("ends", t[1])
		} else {
			u.raw("starts = NULL, ends = NULL")
		}
	}
	if patch.AreaID.Set {
		u.set("area_id", patch.AreaID.Value)
	}
	if patch.Notes != nil {
		u.set("notes", *patch.Notes)
	}
	if u.empty() {
		e, err := scanEvent(s.pool.QueryRow(ctx, selectRow("events", ownRow, eventColumns), id, sc.VaultID, sc.UserID))
		return e, orNotFound(err, "event")
	}
	u.raw("updated_at = now()")
	e, err := scanEvent(s.pool.QueryRow(ctx, u.sql("events", ownRow, eventColumns), u.params(id, sc)...))
	return e, mapErr(orNotFound(err, "event"), "", missingArea)
}

func (s *Store) DeleteEvent(ctx context.Context, sc Scope, id string) error {
	return deleteRow(ctx, s, "events", ownRow, sc, id, "event")
}
