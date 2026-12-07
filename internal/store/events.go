package store

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// Event is something that happens on a day: at a time (Starts and Ends, local wall-clock "09:30") or all day (both
// nil). Events do not span days.
//
// An event with a repeat rule is a routine: it happens on each day the rule gives, from Day on, until Until when set.
// A checkable one can be checked off on each of them (Checks).
type Event struct {
	ID        string   `json:"id"`
	Title     string   `json:"title"`
	Day       string   `json:"day"`
	Starts    *string  `json:"starts"`
	Ends      *string  `json:"ends"`
	AreaID    *string  `json:"areaId"`
	Notes     string   `json:"notes"`
	Repeat    string   `json:"repeat"`
	Until     *string  `json:"until"`
	Checkable bool     `json:"checkable"`
	Checks    []string `json:"checks"`
	// Color is its own colour; nil: its area's, or its calendar's
	Color *string `json:"color"`
	// CalendarID is the calendar page it is on; nil: its owner's own
	CalendarID *string `json:"calendarId"`
	// OwnerID made it: only they can take it off a calendar page
	OwnerID string `json:"ownerId"`
}

type NewEvent struct {
	ID         string
	Title      string
	Day        string
	Starts     *string
	Ends       *string
	AreaID     *string
	Notes      string
	Repeat     string
	Until      *string
	Checkable  bool
	Color      *string
	CalendarID *string
}

type EventPatch struct {
	Title      *string
	Day        *string
	Times      Optional[[2]string] // Set with a nil Value: all day
	AreaID     Optional[string]
	Notes      *string
	Repeat     *string
	Until      Optional[string]
	Checkable  *bool
	Color      Optional[string]
	CalendarID Optional[string]
}

const eventColumns = `id::text, title, day::text, to_char(starts, 'HH24:MI'), to_char(ends, 'HH24:MI'), area_id::text, notes,
	repeat, until::text, checkable, checks::text[], color, calendar_id::text, owner_id::text`

func scanEvent(row pgx.Row) (Event, error) {
	var e Event
	err := row.Scan(&e.ID, &e.Title, &e.Day, &e.Starts, &e.Ends, &e.AreaID, &e.Notes, &e.Repeat, &e.Until, &e.Checkable, &e.Checks, &e.Color, &e.CalendarID, &e.OwnerID)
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

// Events lists the events between from and to: the member's own, and those of the calendar pages they reach: all of
// them, or (folders not nil, for a guest) those in the folders given.
func (s *Store) Events(ctx context.Context, sc Scope, from, to string, folders *[]string) ([]Event, error) {
	if err := validDay(from); err != nil {
		return nil, err
	}
	if err := validDay(to); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `SELECT `+eventColumns+` FROM events
		WHERE vault_id = $3
		  AND ((calendar_id IS NULL AND owner_id = $4)
		    OR calendar_id IN (SELECT c.id FROM calendars c WHERE c.vault_id = $3 AND ($5::uuid[] IS NULL OR c.folder_id = ANY($5::uuid[]))))
		  AND ((repeat = '' AND day BETWEEN $1::date AND $2::date)
		    OR (repeat <> '' AND day <= $2::date AND (until IS NULL OR until >= $1::date)))
		ORDER BY day, starts NULLS FIRST, lower(title)`, from, to, sc.VaultID, sc.UserID, folders)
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
	repeat, err := CleanRepeat(in.Repeat)
	if err != nil {
		return Event{}, err
	}
	if err := checkUntil(repeat, in.Day, in.Until); err != nil {
		return Event{}, err
	}
	color, err := optionalColor(in.Color)
	if err != nil {
		return Event{}, err
	}
	e, err := scanEvent(s.pool.QueryRow(ctx, `INSERT INTO events (id, vault_id, owner_id, title, day, starts, ends, area_id, notes, repeat, until, checkable, color, calendar_id)
		VALUES ($1, $2, $3, $4, $5::date, $6::time, $7::time, $8, $9, $10, $11::date, $12, $13, $14) RETURNING `+eventColumns,
		newID(in.ID), sc.VaultID, sc.UserID, title, in.Day, in.Starts, in.Ends, in.AreaID, in.Notes, repeat, in.Until, in.Checkable, color, in.CalendarID))
	return e, mapErr(err, "", "the area or the calendar doesn't exist")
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
	// What no longer repeats has no last day, whatever came with it
	once := false
	if patch.Repeat != nil {
		repeat, err := CleanRepeat(*patch.Repeat)
		if err != nil {
			return Event{}, err
		}
		u.set("repeat", repeat)
		if once = repeat == ""; once {
			u.raw("until = NULL")
		}
	}
	if patch.Until.Set && !once {
		if v := patch.Until.Value; v != nil {
			if err := validDay(*v); err != nil {
				return Event{}, err
			}
		}
		u.set("until", patch.Until.Value)
	}
	if patch.Checkable != nil {
		u.set("checkable", *patch.Checkable)
	}
	if patch.Color.Set {
		color, err := optionalColor(patch.Color.Value)
		if err != nil {
			return Event{}, err
		}
		u.set("color", color)
	}
	if patch.CalendarID.Set {
		u.set("calendar_id", patch.CalendarID.Value)
	}
	if u.empty() {
		e, err := scanEvent(s.pool.QueryRow(ctx, selectRow("events", eventRow, eventColumns), id, sc.VaultID, sc.UserID))
		return e, orNotFound(err, "event")
	}
	u.raw("updated_at = now()")
	e, err := scanEvent(s.pool.QueryRow(ctx, u.sql("events", eventRow, eventColumns), u.params(id, sc)...))
	return e, mapErr(orNotFound(err, "event"), "", "the area or the calendar doesn't exist")
}

func (s *Store) DeleteEvent(ctx context.Context, sc Scope, id string) error {
	return deleteRow(ctx, s, "events", eventRow, sc, id, "event")
}

// SetEventDone checks a checkable event off on day, or not.
func (s *Store) SetEventDone(ctx context.Context, sc Scope, id, day string, done bool) (Event, error) {
	if err := validDay(day); err != nil {
		return Event{}, err
	}
	e, err := scanEvent(s.pool.QueryRow(ctx, `UPDATE events SET checks = CASE
			WHEN $5 THEN (SELECT array_agg(DISTINCT d ORDER BY d) FROM unnest(array_append(checks, $4::date)) AS d)
			ELSE array_remove(checks, $4::date) END,
		updated_at = now()
		WHERE id = $1 AND checkable AND `+eventRow+` RETURNING `+eventColumns, id, sc.VaultID, sc.UserID, day, done))
	return e, orNotFound(err, "checkable event")
}
