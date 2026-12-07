package server

import (
	"context"
	"net/http"
	"testing"

	"github.com/Thrashy190/ink/internal/store"
)

// plannerFake records what the planner handlers asked the store for.
type plannerFake struct {
	fakeStore
	day     string
	done    *bool
	patched *store.EventPatch
}

func (f *plannerFake) SetTaskDone(_ context.Context, _ store.Scope, _ string, day string, done bool) (store.Task, error) {
	f.day, f.done = day, &done
	return store.Task{}, nil
}

func (f *plannerFake) UpdateEventLinks(_ context.Context, _ store.Scope, _ string, p store.EventPatch) (store.Event, []store.Note, error) {
	f.patched = &p
	return store.Event{}, nil, nil
}

func TestTaskDoneRoutes(t *testing.T) {
	f := &plannerFake{}
	if rec := do(t, f, http.MethodPut, in("/tasks/"+noteID+"/done/2026-12-07"), ""); rec.Code != http.StatusOK {
		t.Fatalf("PUT: status %d", rec.Code)
	}
	if f.day != "2026-12-07" || f.done == nil || !*f.done {
		t.Errorf("PUT marked day %q done=%v", f.day, f.done)
	}
	do(t, f, http.MethodDelete, in("/tasks/"+noteID+"/done/2026-12-07"), "")
	if *f.done {
		t.Error("DELETE must mark the task not done")
	}
}

func TestEventTimesChangeTogether(t *testing.T) {
	f := &plannerFake{}
	if rec := do(t, f, http.MethodPatch, in("/events/"+noteID), `{"starts":"09:00"}`); rec.Code != http.StatusBadRequest {
		t.Errorf("only a start time: status %d, want 400", rec.Code)
	}
	do(t, f, http.MethodPatch, in("/events/"+noteID), `{"starts":null,"ends":null}`)
	if f.patched == nil || !f.patched.Times.Set || f.patched.Times.Value != nil {
		t.Errorf("both null: patch %+v, want an all-day event", f.patched)
	}
	do(t, f, http.MethodPatch, in("/events/"+noteID), `{"title":"Standup"}`)
	if f.patched.Times.Set {
		t.Error("a patch without times changed the times")
	}
}
