package store

import (
	"context"
	"fmt"
	"slices"

	"github.com/jackc/pgx/v5"
)

// RoutineScope is which days of a routine a change or a deletion is for, as Google Calendar asks: only the day
// chosen, that day and the ones after it, or all of them.
type RoutineScope string

const (
	OnlyThisDay      RoutineScope = "day"
	ThisAndFollowing RoutineScope = "following"
	AllDays          RoutineScope = "all"
)

func validScope(scope RoutineScope) error {
	switch scope {
	case OnlyThisDay, ThisAndFollowing, AllDays:
		return nil
	}
	return invalid("say which days: day, following or all")
}

// routineOn loads a routine to change, locked until the transaction ends, and checks that it happens on day.
func routineOn(ctx context.Context, tx pgx.Tx, sc Scope, id, day string) (Event, error) {
	if err := validDay(day); err != nil {
		return Event{}, err
	}
	r, err := scanEvent(tx.QueryRow(ctx, selectRow("events", eventRow, eventColumns)+" FOR UPDATE", id, sc.VaultID, sc.UserID))
	if err != nil {
		return Event{}, orNotFound(err, "event")
	}
	if r.Repeat == "" {
		return Event{}, invalid("the event doesn't repeat")
	}
	if day < r.Day || (r.Until != nil && day > *r.Until) {
		return Event{}, invalid("the routine doesn't happen that day")
	}
	return r, nil
}

// patched is a day of routine r with patch applied: its values, on day, changed where patch says.
func patched(r Event, day string, patch EventPatch) NewEvent {
	in := NewEvent{Title: r.Title, Day: day, Starts: r.Starts, Ends: r.Ends, AreaID: r.AreaID, Notes: r.Notes, Repeat: r.Repeat,
		Until: r.Until, Checkable: r.Checkable, Color: r.Color, CalendarID: r.CalendarID}
	if patch.Title != nil {
		in.Title = *patch.Title
	}
	if patch.Day != nil {
		in.Day = *patch.Day
	}
	if patch.LastDay.Set {
		in.LastDay = patch.LastDay.Value
	}
	if patch.Times.Set {
		if t := patch.Times.Value; t != nil {
			in.Starts, in.Ends = &t[0], &t[1]
		} else {
			in.Starts, in.Ends = nil, nil
		}
	}
	if patch.AreaID.Set {
		in.AreaID = patch.AreaID.Value
	}
	if patch.Notes != nil {
		in.Notes = *patch.Notes
	}
	if patch.Repeat != nil {
		in.Repeat = *patch.Repeat
	}
	if patch.Until.Set {
		in.Until = patch.Until.Value
	}
	if patch.Checkable != nil {
		in.Checkable = *patch.Checkable
	}
	if patch.Color.Set {
		in.Color = patch.Color.Value
	}
	if patch.CalendarID.Set {
		in.CalendarID = patch.CalendarID.Value
	}
	return in
}

// In SQL, keeping the days of a list before day, and adding day to skips; $4 is the day.
const (
	daysBefore = `ARRAY(SELECT d FROM unnest(%s) AS d WHERE d < $4::date ORDER BY d)`
	addDay     = `(SELECT array_agg(DISTINCT d ORDER BY d) FROM unnest(array_append(skips, $4::date)) AS d)`
)

// daysFrom keeps the days of a list from day on.
func daysFrom(days []string, day string) []string {
	return slices.DeleteFunc(slices.Clone(days), func(d string) bool { return d < day })
}

// ChangeRoutine changes the days of a routine that scope says, from day: only that day, which becomes an event of its
// own; or that day and the following, which become a routine of their own while the first ends the day before; or
// all of them. It returns the event that has the change.
func (s *Store) ChangeRoutine(ctx context.Context, sc Scope, id, day string, scope RoutineScope, patch EventPatch) (Event, error) {
	if err := validScope(scope); err != nil {
		return Event{}, err
	}
	if scope == AllDays {
		return s.UpdateEvent(ctx, sc, id, patch)
	}
	if scope == OnlyThisDay && (patch.Repeat != nil || patch.Until.Set) {
		return Event{}, invalid("one day of a routine doesn't repeat: change this day and the following, or all of them")
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Event{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit
	r, err := routineOn(ctx, tx, sc, id, day)
	if err != nil {
		return Event{}, err
	}
	if scope == ThisAndFollowing && day == r.Day {
		// From its first day: the whole routine
		tx.Rollback(ctx) //nolint:errcheck
		return s.UpdateEvent(ctx, sc, id, patch)
	}
	in := patched(r, day, patch)
	if scope == OnlyThisDay {
		in.Repeat, in.Until = "", nil
	}
	if in, err = cleanEvent(in); err != nil {
		return Event{}, err
	}
	values := eventValues{NewEvent: in, OwnerID: r.OwnerID}
	if scope == OnlyThisDay {
		// The routine skips the day, and an event of its own takes its place, checked if the day was
		if _, err := tx.Exec(ctx, `UPDATE events SET skips = `+addDay+`, checks = array_remove(checks, $4::date), updated_at = now()
			WHERE id = $1 AND `+eventRow, id, sc.VaultID, sc.UserID, day); err != nil {
			return Event{}, err
		}
		if slices.Contains(r.Checks, day) && in.Checkable {
			values.Checks = []string{in.Day}
		}
		values.SeriesID, values.SeriesDay = &r.ID, &day
	} else {
		// The routine ends the day before; a new one carries on from day, with what it skipped and checked from then
		if _, err := tx.Exec(ctx, `UPDATE events SET until = $4::date - 1, skips = `+fmt.Sprintf(daysBefore, "skips")+`,
			checks = `+fmt.Sprintf(daysBefore, "checks")+`, updated_at = now() WHERE id = $1 AND `+eventRow, id, sc.VaultID, sc.UserID, day); err != nil {
			return Event{}, err
		}
		if in.Repeat != "" {
			values.Skips, values.Checks = daysFrom(r.Skips, day), daysFrom(r.Checks, day)
		} else if slices.Contains(r.Checks, day) && in.Checkable {
			values.Checks = []string{in.Day}
		}
	}
	e, err := insertEvent(ctx, tx, sc, values)
	if err != nil {
		return Event{}, err
	}
	if scope == ThisAndFollowing {
		// Days changed alone from then on go with the new routine, or stand alone if it no longer repeats
		var err error
		if in.Repeat != "" {
			_, err = tx.Exec(ctx, `UPDATE events SET series_id = $3 WHERE series_id = $1 AND series_day >= $2::date`, r.ID, day, e.ID)
		} else {
			_, err = tx.Exec(ctx, `UPDATE events SET series_id = NULL, series_day = NULL WHERE series_id = $1 AND series_day >= $2::date`, r.ID, day)
		}
		if err != nil {
			return Event{}, err
		}
	}
	return e, tx.Commit(ctx)
}

// DeleteRoutineDays deletes the days of a routine that scope says, from day: only that day, which the routine then
// skips; that day and the following, so the routine ends the day before; or all of them, the routine itself. Days
// changed alone among them go too.
func (s *Store) DeleteRoutineDays(ctx context.Context, sc Scope, id, day string, scope RoutineScope) error {
	if err := validScope(scope); err != nil {
		return err
	}
	if scope == AllDays {
		return s.DeleteEvent(ctx, sc, id)
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit
	r, err := routineOn(ctx, tx, sc, id, day)
	if err != nil {
		return err
	}
	switch {
	case scope == OnlyThisDay:
		_, err = tx.Exec(ctx, `UPDATE events SET skips = `+addDay+`, checks = array_remove(checks, $4::date), updated_at = now()
			WHERE id = $1 AND `+eventRow, id, sc.VaultID, sc.UserID, day)
	case day == r.Day:
		// From its first day: all of it, and what was changed alone with it
		_, err = tx.Exec(ctx, `DELETE FROM events WHERE id = $1 AND `+eventRow, id, sc.VaultID, sc.UserID)
	default:
		if _, err = tx.Exec(ctx, `UPDATE events SET until = $4::date - 1, skips = `+fmt.Sprintf(daysBefore, "skips")+`,
			checks = `+fmt.Sprintf(daysBefore, "checks")+`, updated_at = now() WHERE id = $1 AND `+eventRow, id, sc.VaultID, sc.UserID, day); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `DELETE FROM events WHERE series_id = $1 AND series_day >= $2::date`, r.ID, day)
	}
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}
