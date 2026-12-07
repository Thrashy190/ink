package store

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// Event is something that happens on a day: at a time (Starts and Ends, local wall-clock "09:30") or all day (both
// nil). An all-day event that does not repeat may last until LastDay; timed events stay within their day.
//
// An event with a repeat rule is a routine: it happens on each day the rule gives, from Day on, until Until when set,
// but for the days in Skips. A checkable one can be checked off on each of them (Checks). A day of a routine changed
// alone is an event of its own (routines.go), with SeriesID and SeriesDay saying which routine and day it replaces.
type Event struct {
	ID        string   `json:"id"`
	Title     string   `json:"title"`
	Day       string   `json:"day"`
	LastDay   *string  `json:"lastDay"`
	Starts    *string  `json:"starts"`
	Ends      *string  `json:"ends"`
	AreaID    *string  `json:"areaId"`
	Notes     string   `json:"notes"`
	Repeat    string   `json:"repeat"`
	Until     *string  `json:"until"`
	Checkable bool     `json:"checkable"`
	Checks    []string `json:"checks"`
	Skips     []string `json:"skips"`
	SeriesID  *string  `json:"seriesId"`
	SeriesDay *string  `json:"seriesDay"`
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
	LastDay    *string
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
	LastDay    Optional[string]
	Times      Optional[[2]string] // Set with a nil Value: all day
	AreaID     Optional[string]
	Notes      *string
	Repeat     *string
	Until      Optional[string]
	Checkable  *bool
	Color      Optional[string]
	CalendarID Optional[string]
}

const eventColumns = `id::text, title, day::text, last_day::text, to_char(starts, 'HH24:MI'), to_char(ends, 'HH24:MI'), area_id::text, notes,
	repeat, until::text, checkable, checks::text[], skips::text[], series_id::text, series_day::text, color, calendar_id::text, owner_id::text`

func scanEvent(row pgx.Row) (Event, error) {
	var e Event
	err := row.Scan(&e.ID, &e.Title, &e.Day, &e.LastDay, &e.Starts, &e.Ends, &e.AreaID, &e.Notes, &e.Repeat, &e.Until, &e.Checkable, &e.Checks, &e.Skips, &e.SeriesID, &e.SeriesDay, &e.Color, &e.CalendarID, &e.OwnerID)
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
		  AND ((repeat = '' AND day <= $2::date AND COALESCE(last_day, day) >= $1::date)
		    OR (repeat <> '' AND day <= $2::date AND (until IS NULL OR until >= $1::date)))
		ORDER BY day, starts NULLS FIRST, lower(title)`, from, to, sc.VaultID, sc.UserID, folders)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (Event, error) { return scanEvent(row) })
}

func (s *Store) CreateEvent(ctx context.Context, sc Scope, in NewEvent) (Event, error) {
	in, err := cleanEvent(in)
	if err != nil {
		return Event{}, err
	}
	return insertEvent(ctx, s.pool, sc, eventValues{NewEvent: in, OwnerID: sc.UserID})
}

// cleanEvent checks a new event and writes its values one way.
func cleanEvent(in NewEvent) (NewEvent, error) {
	title, err := requireText(in.Title, 300, "the title")
	if err != nil {
		return in, err
	}
	in.Title = title
	if err := validDay(in.Day); err != nil {
		return in, err
	}
	if (in.Starts == nil) != (in.Ends == nil) {
		return in, invalid("give both a start and an end time, or neither for an all-day event")
	}
	if in.Starts != nil {
		if err := validTimes(*in.Starts, *in.Ends); err != nil {
			return in, err
		}
	}
	if in.Repeat, err = CleanRepeat(in.Repeat); err != nil {
		return in, err
	}
	if err := checkUntil(in.Repeat, in.Day, in.Until); err != nil {
		return in, err
	}
	if in.LastDay != nil && *in.LastDay == in.Day {
		in.LastDay = nil
	}
	if err := checkLastDay(in.LastDay, in.Day, in.Starts != nil, in.Repeat); err != nil {
		return in, err
	}
	in.Color, err = optionalColor(in.Color)
	return in, err
}

// checkLastDay checks the last day of an event that lasts several days: after its first, all day, and once.
func checkLastDay(last *string, day string, timed bool, repeat string) error {
	if last == nil {
		return nil
	}
	if err := validDay(*last); err != nil {
		return err
	}
	switch {
	case *last < day:
		return invalid("the last day can't be before the first")
	case timed:
		return invalid("only an all-day event lasts several days")
	case repeat != "":
		return invalid("a routine's days are one day each")
	}
	return nil
}

// eventValues is an event as it is written, with what only the store sets.
type eventValues struct {
	NewEvent
	OwnerID   string
	Checks    []string
	Skips     []string
	SeriesID  *string
	SeriesDay *string
}

// rowQuerier is the pool, or a transaction.
type rowQuerier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func insertEvent(ctx context.Context, q rowQuerier, sc Scope, v eventValues) (Event, error) {
	orEmpty := func(days []string) []string {
		if days == nil {
			return []string{}
		}
		return days
	}
	e, err := scanEvent(q.QueryRow(ctx, `INSERT INTO events (id, vault_id, owner_id, title, day, starts, ends, area_id, notes, repeat, until, checkable,
			checks, skips, series_id, series_day, color, calendar_id, last_day)
		VALUES ($1, $2, $3, $4, $5::date, $6::time, $7::time, $8, $9, $10, $11::date, $12, $13::date[], $14::date[], $15, $16::date, $17, $18, $19::date)
		RETURNING `+eventColumns,
		newID(v.ID), sc.VaultID, v.OwnerID, v.Title, v.Day, v.Starts, v.Ends, v.AreaID, v.Notes, v.Repeat, v.Until, v.Checkable,
		orEmpty(v.Checks), orEmpty(v.Skips), v.SeriesID, v.SeriesDay, v.Color, v.CalendarID, v.LastDay))
	return e, mapErr(err, "", "the area or the calendar doesn't exist")
}

func (s *Store) UpdateEvent(ctx context.Context, sc Scope, id string, patch EventPatch) (Event, error) {
	e, _, err := s.UpdateEventLinks(ctx, sc, id, patch)
	return e, err
}

// UpdateEventLinks is UpdateEvent that also points the links to the event at it, in the same transaction, when its
// title or day changes (rewriteEventLinks); it returns the notes it changed.
func (s *Store) UpdateEventLinks(ctx context.Context, sc Scope, id string, patch EventPatch) (Event, []Note, error) {
	var u update
	if patch.Title != nil {
		title, err := requireText(*patch.Title, 300, "the title")
		if err != nil {
			return Event{}, nil, err
		}
		u.set("title", title)
	}
	if patch.Day != nil {
		if err := validDay(*patch.Day); err != nil {
			return Event{}, nil, err
		}
		u.set("day", *patch.Day)
	}
	// Several days are for all-day events that do not repeat: an event that gets times or a repeat rule lasts one,
	// unless the patch says otherwise (and the table's check refuses what does not fit)
	lastDay := patch.LastDay.Set
	if lastDay {
		if v := patch.LastDay.Value; v != nil {
			if err := validDay(*v); err != nil {
				return Event{}, nil, err
			}
			if patch.Day != nil && *v == *patch.Day {
				patch.LastDay.Value = nil
			}
		}
		u.set("last_day", patch.LastDay.Value)
	} else if (patch.Times.Set && patch.Times.Value != nil) || (patch.Repeat != nil && *patch.Repeat != "") {
		u.raw("last_day = NULL")
	}
	if patch.Times.Set {
		if t := patch.Times.Value; t != nil {
			if err := validTimes(t[0], t[1]); err != nil {
				return Event{}, nil, err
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
			return Event{}, nil, err
		}
		u.set("repeat", repeat)
		// What stops repeating has no days to skip; what starts to is a day of a routine no more
		if once = repeat == ""; once {
			u.raw("until = NULL, skips = '{}'")
		} else {
			u.raw("series_id = NULL, series_day = NULL")
		}
	}
	if patch.Until.Set && !once {
		if v := patch.Until.Value; v != nil {
			if err := validDay(*v); err != nil {
				return Event{}, nil, err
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
			return Event{}, nil, err
		}
		u.set("color", color)
	}
	if patch.CalendarID.Set {
		u.set("calendar_id", patch.CalendarID.Value)
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Event{}, nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit
	old, err := scanEvent(tx.QueryRow(ctx, selectRow("events", eventRow, eventColumns)+" FOR UPDATE", id, sc.VaultID, sc.UserID))
	if err != nil || u.empty() {
		return old, nil, orNotFound(err, "event")
	}
	u.raw("updated_at = now()")
	e, err := scanEvent(tx.QueryRow(ctx, u.sql("events", eventRow, eventColumns), u.params(id, sc)...))
	if err != nil {
		return Event{}, nil, mapErr(orNotFound(err, "event"), "", "the area or the calendar doesn't exist")
	}
	changed, err := rewriteEventLinks(ctx, tx, sc, old, e)
	if err != nil {
		return Event{}, nil, err
	}
	return e, changed, tx.Commit(ctx)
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
