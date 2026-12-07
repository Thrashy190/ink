package store

import (
	"context"
	"errors"
	"slices"
	"testing"
)

// The maintainer's case: work Monday to Friday from 9 to 4, a Monday off, a Friday in the afternoon, and new hours
// from one week on.
func TestRoutineDays(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	nine, four := "09:00", "16:00"
	work := must[Event](t)(st.CreateEvent(ctx, sc, NewEvent{Title: "Work", Day: "2026-11-02", Starts: &nine, Ends: &four,
		Repeat: "weekly:1,2,3,4,5", Checkable: true}))
	get := func(id string) Event {
		t.Helper()
		for _, e := range must[[]Event](t)(st.Events(ctx, sc, "2026-11-01", "2027-01-31", nil)) {
			if e.ID == id {
				return e
			}
		}
		t.Fatalf("event %s is gone", id)
		return Event{}
	}
	gone := func(id string) bool {
		for _, e := range must[[]Event](t)(st.Events(ctx, sc, "2026-11-01", "2027-01-31", nil)) {
			if e.ID == id {
				return false
			}
		}
		return true
	}

	// A Monday off: the routine skips it, and forgets that it was checked
	must[Event](t)(st.SetEventDone(ctx, sc, work.ID, "2026-12-07", true))
	if err := st.DeleteRoutineDays(ctx, sc, work.ID, "2026-12-07", OnlyThisDay); err != nil {
		t.Fatal(err)
	}
	if w := get(work.ID); !slices.Equal(w.Skips, []string{"2026-12-07"}) || len(w.Checks) != 0 {
		t.Errorf("after a Monday off: skips %v, checks %v", w.Skips, w.Checks)
	}

	// A Friday in the afternoon: that day alone becomes an event of its own, and the routine skips it
	one, eight := "13:00", "20:00"
	afternoon := EventPatch{Times: Optional[[2]string]{Set: true, Value: &[2]string{one, eight}}}
	friday := must[Event](t)(st.ChangeRoutine(ctx, sc, work.ID, "2026-12-11", OnlyThisDay, afternoon))
	if friday.ID == work.ID || friday.Day != "2026-12-11" || *friday.Starts != "13:00" || friday.Repeat != "" || friday.Title != "Work" ||
		friday.SeriesID == nil || *friday.SeriesID != work.ID || *friday.SeriesDay != "2026-12-11" || !friday.Checkable {
		t.Errorf("the Friday changed alone: %+v", friday)
	}
	if w := get(work.ID); !slices.Equal(w.Skips, []string{"2026-12-07", "2026-12-11"}) || *w.Starts != "09:00" {
		t.Errorf("the routine after changing a Friday: skips %v, starts %s", w.Skips, *w.Starts)
	}
	weekly := "weekly:1,2"
	if _, err := st.ChangeRoutine(ctx, sc, work.ID, "2026-12-10", OnlyThisDay, EventPatch{Repeat: &weekly}); !errors.Is(err, ErrInvalid) {
		t.Errorf("one day that repeats: %v", err)
	}

	// Later days: one checked, and one changed alone, both after the hours change
	must[Event](t)(st.SetEventDone(ctx, sc, work.ID, "2026-12-15", true))
	late := must[Event](t)(st.ChangeRoutine(ctx, sc, work.ID, "2026-12-18", OnlyThisDay, afternoon))

	// From December 14, from 8 to 3: the routine ends on the 13th, and a new one carries on with what came after
	eightAM, three := "08:00", "15:00"
	newHours := EventPatch{Times: Optional[[2]string]{Set: true, Value: &[2]string{eightAM, three}}}
	next := must[Event](t)(st.ChangeRoutine(ctx, sc, work.ID, "2026-12-14", ThisAndFollowing, newHours))
	if w := get(work.ID); w.Until == nil || *w.Until != "2026-12-13" || !slices.Equal(w.Skips, []string{"2026-12-07", "2026-12-11"}) || len(w.Checks) != 0 {
		t.Errorf("the routine before the new hours: until %v, skips %v, checks %v", w.Until, w.Skips, w.Checks)
	}
	if next.Day != "2026-12-14" || *next.Starts != "08:00" || next.Repeat != "weekly:1,2,3,4,5" || next.Until != nil ||
		!slices.Equal(next.Skips, []string{"2026-12-18"}) || !slices.Equal(next.Checks, []string{"2026-12-15"}) {
		t.Errorf("the routine with the new hours: %+v", next)
	}
	if l := get(late.ID); *l.SeriesID != next.ID {
		t.Errorf("a day changed alone after the new hours belongs to %s, want the new routine", *l.SeriesID)
	}
	if f := get(friday.ID); *f.SeriesID != work.ID {
		t.Errorf("a day changed alone before the new hours belongs to %s, want the first routine", *f.SeriesID)
	}

	// No more from December 21: the new routine ends on the 20th, with what was changed alone after it
	must[Event](t)(st.ChangeRoutine(ctx, sc, next.ID, "2026-12-22", OnlyThisDay, afternoon))
	if err := st.DeleteRoutineDays(ctx, sc, next.ID, "2026-12-21", ThisAndFollowing); err != nil {
		t.Fatal(err)
	}
	if n := get(next.ID); n.Until == nil || *n.Until != "2026-12-20" {
		t.Errorf("until %v, want the day before", n.Until)
	}
	if gone(late.ID) {
		t.Error("a day changed alone before the end went with the days after it")
	}

	// Deleting a whole routine takes what was changed alone with it
	if err := st.DeleteRoutineDays(ctx, sc, work.ID, "2026-11-04", AllDays); err != nil {
		t.Fatal(err)
	}
	if !gone(work.ID) || !gone(friday.ID) {
		t.Error("the routine or its Friday changed alone is still there")
	}

	// Days it doesn't have, events that don't repeat, and someone else's routine
	if _, err := st.ChangeRoutine(ctx, sc, next.ID, "2026-12-01", OnlyThisDay, afternoon); !errors.Is(err, ErrInvalid) {
		t.Errorf("a day before the routine: %v", err)
	}
	if err := st.DeleteRoutineDays(ctx, sc, late.ID, "2026-12-18", OnlyThisDay); !errors.Is(err, ErrInvalid) {
		t.Errorf("a day of an event that doesn't repeat: %v", err)
	}
	if err := st.DeleteRoutineDays(ctx, sc, next.ID, "2026-12-15", "some"); !errors.Is(err, ErrInvalid) {
		t.Errorf("a scope that is none: %v", err)
	}
	bob := newScope(t, st, "bob")
	if err := st.DeleteRoutineDays(ctx, bob, next.ID, "2026-12-15", OnlyThisDay); !errors.Is(err, ErrNotFound) {
		t.Errorf("someone else's routine: %v", err)
	}

	// A day changed alone that starts to repeat is a routine of its own
	daily := "daily"
	if e := must[Event](t)(st.UpdateEvent(ctx, sc, late.ID, EventPatch{Repeat: &daily})); e.SeriesID != nil {
		t.Errorf("series %v after it started to repeat", *e.SeriesID)
	}
}
