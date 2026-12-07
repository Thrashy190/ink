package store

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
)

func titles(tasks []Task) []string {
	out := make([]string, len(tasks))
	for i, t := range tasks {
		out[i] = t.Title
	}
	slices.Sort(out)
	return out
}

// The case that asked for this: five tasks for a day, two done. The next day the other three are still due,
// the two done ones stay on the day they were done, and a daily task does not pile up.
func TestUnfinishedTasksCarryOver(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	work := must[Area](t)(st.CreateArea(ctx, sc, NewArea{Name: "Work", Color: "#05696B"}))
	if work.Color != "#05696b" {
		t.Errorf("colour = %q, want it lowercased", work.Color)
	}

	var ids []string
	for _, title := range []string{"Write the report", "Call Ana", "Fix the login", "Review the PR", "Book the room"} {
		task := must[Task](t)(st.CreateTask(ctx, sc, NewTask{Title: title, AreaID: &work.ID, Day: "2026-12-07"}))
		ids = append(ids, task.ID)
	}
	must[Task](t)(st.SetTaskDone(ctx, sc, ids[0], "2026-12-07", true))
	must[Task](t)(st.SetTaskDone(ctx, sc, ids[1], "2026-12-07", true))
	daily := must[Task](t)(st.CreateTask(ctx, sc, NewTask{Title: "Stretch", Day: "2026-12-01", Repeat: "daily"}))
	must[Task](t)(st.SetTaskDone(ctx, sc, daily.ID, "2026-12-07", true))
	must[Task](t)(st.CreateTask(ctx, sc, NewTask{Title: "Next week", Day: "2026-12-14"}))

	monday := must[[]Task](t)(st.Tasks(ctx, sc, "2026-12-07", "2026-12-07"))
	if got, want := titles(monday), []string{"Book the room", "Call Ana", "Fix the login", "Review the PR", "Stretch", "Write the report"}; !slices.Equal(got, want) {
		t.Errorf("Monday = %v, want %v", got, want)
	}

	tuesday := must[[]Task](t)(st.Tasks(ctx, sc, "2026-12-08", "2026-12-08"))
	if got, want := titles(tuesday), []string{"Book the room", "Fix the login", "Review the PR", "Stretch"}; !slices.Equal(got, want) {
		t.Errorf("Tuesday = %v, want the three unfinished tasks and the daily one", got)
	}
	for _, task := range tuesday {
		if task.Title == "Stretch" && !slices.Equal(task.Checks, []string{"2026-12-07"}) {
			t.Errorf("checks = %v; the daily task was done on Monday only", task.Checks)
		}
	}

	// Done on Tuesday, a Monday task shows on Tuesday as done, and no longer on Wednesday
	must[Task](t)(st.SetTaskDone(ctx, sc, ids[2], "2026-12-08", true))
	if got := titles(must[[]Task](t)(st.Tasks(ctx, sc, "2026-12-09", "2026-12-09"))); slices.Contains(got, "Fix the login") {
		t.Errorf("Wednesday = %v; a task done on Tuesday must not carry over", got)
	}
	undone := must[Task](t)(st.SetTaskDone(ctx, sc, ids[2], "2026-12-08", false))
	if undone.DoneOn != nil {
		t.Errorf("done_on = %v after unchecking", *undone.DoneOn)
	}

	// Deleting the area keeps its tasks
	if err := st.DeleteArea(ctx, sc, work.ID); err != nil {
		t.Fatal(err)
	}
	for _, task := range must[[]Task](t)(st.Tasks(ctx, sc, "2026-12-07", "2026-12-07")) {
		if task.AreaID != nil {
			t.Errorf("%q still has area %s", task.Title, *task.AreaID)
		}
	}
}

func TestTaskRules(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")

	if _, err := st.CreateTask(ctx, sc, NewTask{Title: "x", Day: "2026-02-30"}); !errors.Is(err, ErrInvalid) {
		t.Errorf("a day that doesn't exist: err = %v, want invalid", err)
	}
	if _, err := st.CreateTask(ctx, sc, NewTask{Title: "x", Day: "2026-12-01", Repeat: "weekly:8"}); !errors.Is(err, ErrInvalid) {
		t.Errorf("weekday 8: err = %v, want invalid", err)
	}
	task := must[Task](t)(st.CreateTask(ctx, sc, NewTask{Title: "  Gym  ", Day: "2026-12-01", Repeat: "weekly:5, 1,3,1"}))
	if task.Title != "Gym" || task.Repeat != "weekly:1,3,5" {
		t.Errorf("title %q, repeat %q; want them tidied", task.Title, task.Repeat)
	}
	must[Task](t)(st.SetTaskDone(ctx, sc, task.ID, "2026-12-03", true))
	must[Task](t)(st.SetTaskDone(ctx, sc, task.ID, "2026-12-01", true))
	task = must[Task](t)(st.SetTaskDone(ctx, sc, task.ID, "2026-12-03", true))
	if !slices.Equal(task.Checks, []string{"2026-12-01", "2026-12-03"}) {
		t.Errorf("checks = %v; want each day once, in order", task.Checks)
	}

	// Turning a repeating task into a one-off forgets its checks
	once := ""
	task = must[Task](t)(st.UpdateTask(ctx, sc, task.ID, TaskPatch{Repeat: &once}))
	if len(task.Checks) != 0 || task.DoneOn != nil {
		t.Errorf("checks %v, done %v after it stopped repeating", task.Checks, task.DoneOn)
	}
	// Turned off in the task's menu, repeating sends no last day with it
	again, until := "daily", "2026-12-31"
	must[Task](t)(st.UpdateTask(ctx, sc, task.ID, TaskPatch{Repeat: &again, Until: Optional[string]{Set: true, Value: &until}}))
	if task, err := st.UpdateTask(ctx, sc, task.ID, TaskPatch{Repeat: &once, Until: Optional[string]{Set: true}}); err != nil || task.Until != nil {
		t.Errorf("no longer repeating: %v, until %v", err, task.Until)
	}
	missing := "6f1c2a3e-8b4d-4c5e-9f60-718293a4b5c6"
	if _, err := st.UpdateTask(ctx, sc, task.ID, TaskPatch{AreaID: Optional[string]{Set: true, Value: &missing}}); !errors.Is(err, ErrInvalid) {
		t.Errorf("an area that doesn't exist: err = %v, want invalid", err)
	}
}

func TestEvents(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	start, end := "09:30", "10:15"
	standup := must[Event](t)(st.CreateEvent(ctx, sc, NewEvent{Title: "Standup", Day: "2026-12-07", Starts: &start, Ends: &end}))
	if *standup.Starts != "09:30" || *standup.Ends != "10:15" {
		t.Errorf("times %s–%s", *standup.Starts, *standup.Ends)
	}
	must[Event](t)(st.CreateEvent(ctx, sc, NewEvent{Title: "Holiday", Day: "2026-12-08"}))
	if _, err := st.CreateEvent(ctx, sc, NewEvent{Title: "Backwards", Day: "2026-12-07", Starts: &end, Ends: &start}); !errors.Is(err, ErrInvalid) {
		t.Errorf("ending before it starts: err = %v, want invalid", err)
	}

	got := must[[]Event](t)(st.Events(ctx, sc, "2026-12-07", "2026-12-13", nil))
	if len(got) != 2 || got[0].Title != "Standup" || got[1].Starts != nil {
		t.Errorf("week = %+v", got)
	}
	allDay := must[Event](t)(st.UpdateEvent(ctx, sc, standup.ID, EventPatch{Times: Optional[[2]string]{Set: true}}))
	if allDay.Starts != nil || allDay.Ends != nil {
		t.Errorf("times %v–%v after making it all day", allDay.Starts, allDay.Ends)
	}

	// The event dialog sends every field: no repeat and no last day, here to make it checkable
	once, yes := "", true
	checkable, err := st.UpdateEvent(ctx, sc, standup.ID, EventPatch{Repeat: &once, Until: Optional[string]{Set: true}, Checkable: &yes})
	if err != nil || !checkable.Checkable {
		t.Errorf("making an event checkable from the dialog: %v, checkable %v", err, checkable.Checkable)
	}

	// An event's own colour, or none to take its area's
	pink := " #D4707F"
	colored := must[Event](t)(st.CreateEvent(ctx, sc, NewEvent{Title: "Dentist", Day: "2026-12-09", Color: &pink}))
	if colored.Color == nil || *colored.Color != "#d4707f" {
		t.Errorf("colour %v, want #d4707f", colored.Color)
	}
	if e := must[Event](t)(st.UpdateEvent(ctx, sc, colored.ID, EventPatch{Color: Optional[string]{Set: true}})); e.Color != nil {
		t.Errorf("colour %v after taking it away", *e.Color)
	}
	red := "red"
	if _, err := st.UpdateEvent(ctx, sc, colored.ID, EventPatch{Color: Optional[string]{Set: true, Value: &red}}); !errors.Is(err, ErrInvalid) {
		t.Errorf("a colour that is not one: %v", err)
	}

	// Holidays from the 14th to the 18th: on every day of the range, all day, once
	last := "2026-12-18"
	holidays := must[Event](t)(st.CreateEvent(ctx, sc, NewEvent{Title: "Holidays", Day: "2026-12-14", LastDay: &last}))
	if got := must[[]Event](t)(st.Events(ctx, sc, "2026-12-16", "2026-12-16", nil)); len(got) != 1 || got[0].ID != holidays.ID {
		t.Errorf("the middle of the holidays: %+v", got)
	}
	if got := must[[]Event](t)(st.Events(ctx, sc, "2026-12-19", "2026-12-25", nil)); len(got) != 0 {
		t.Errorf("after the holidays: %+v", got)
	}
	same := "2026-12-20"
	if e := must[Event](t)(st.CreateEvent(ctx, sc, NewEvent{Title: "One day", Day: "2026-12-20", LastDay: &same})); e.LastDay != nil {
		t.Errorf("a last day that is the first: %v, want none", *e.LastDay)
	}
	for name, in := range map[string]NewEvent{
		"timed":     {Title: "x", Day: "2026-12-14", LastDay: &last, Starts: &start, Ends: &end},
		"repeating": {Title: "x", Day: "2026-12-14", LastDay: &last, Repeat: "daily"},
		"backwards": {Title: "x", Day: "2026-12-19", LastDay: &last},
	} {
		if _, err := st.CreateEvent(ctx, sc, in); !errors.Is(err, ErrInvalid) {
			t.Errorf("several days, %s: %v", name, err)
		}
	}
	// Given times, it lasts one day
	if e := must[Event](t)(st.UpdateEvent(ctx, sc, holidays.ID, EventPatch{Times: Optional[[2]string]{Set: true, Value: &[2]string{start, end}}})); e.LastDay != nil {
		t.Errorf("last day %v once it has times", *e.LastDay)
	}
}

func TestBoards(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	board := must[Board](t)(st.CreateBoard(ctx, sc, NewBoard{Name: "Ink roadmap"}))
	if _, err := st.CreateBoard(ctx, sc, NewBoard{Name: "ink ROADMAP"}); !errors.Is(err, ErrConflict) {
		t.Errorf("a second board with the same name: err = %v, want conflict", err)
	}
	detail := must[BoardDetail](t)(st.Board(ctx, sc, board.ID))
	if len(detail.Columns) != 3 || detail.Columns[2].Name != "Done" {
		t.Fatalf("columns = %+v; want the three default ones", detail.Columns)
	}
	todo, done := detail.Columns[0], detail.Columns[2]

	epic := must[Epic](t)(st.CreateEpic(ctx, sc, board.ID, NewEpic{Title: "Calendar", Color: "#c9a66e"}))
	due := "2026-12-10"
	story := must[Story](t)(st.CreateStory(ctx, sc, board.ID, NewStory{ColumnID: todo.ID, EpicID: &epic.ID, Title: "Month view", DueOn: &due}))
	second := must[Story](t)(st.CreateStory(ctx, sc, board.ID, NewStory{ColumnID: todo.ID, Title: "Week view"}))
	if second.Position <= story.Position {
		t.Errorf("positions %v then %v; a new story goes at the bottom", story.Position, second.Position)
	}

	// A column or an epic from another board is refused
	other := must[Board](t)(st.CreateBoard(ctx, sc, NewBoard{Name: "Website"}))
	otherCols := must[BoardDetail](t)(st.Board(ctx, sc, other.ID)).Columns
	if _, err := st.UpdateStory(ctx, sc, story.ID, StoryPatch{ColumnID: &otherCols[0].ID}); !errors.Is(err, ErrInvalid) {
		t.Errorf("moving to another board's column: err = %v, want invalid", err)
	}

	if err := st.DeleteColumn(ctx, sc, todo.ID); !errors.Is(err, ErrConflict) {
		t.Errorf("deleting a column with stories: err = %v, want conflict", err)
	}

	must[Story](t)(st.UpdateStory(ctx, sc, story.ID, StoryPatch{ColumnID: &done.ID}))
	dueSoon := must[[]DueStory](t)(st.DueStories(ctx, sc, "2026-12-01", "2026-12-31", nil))
	if len(dueSoon) != 1 || !dueSoon[0].Done || dueSoon[0].BoardName != "Ink roadmap" {
		t.Errorf("due stories = %+v; want Month view, done, on Ink roadmap", dueSoon)
	}

	// Deleting the epic keeps the story; deleting the board takes everything with it
	if err := st.DeleteEpic(ctx, sc, epic.ID); err != nil {
		t.Fatal(err)
	}
	if s := must[Story](t)(st.UpdateStory(ctx, sc, story.ID, StoryPatch{})); s.EpicID != nil {
		t.Errorf("epic = %v after deleting the epic", *s.EpicID)
	}
	if err := st.DeleteBoard(ctx, sc, board.ID); err != nil {
		t.Fatalf("deleting a board with stories: %v", err)
	}
	if _, err := st.Board(ctx, sc, board.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("deleted board: err = %v, want not found", err)
	}
}

// A step of a one-off task is done once; a step of a repeating task each day apart. The day's log lists what was done
// in it: tasks closed or checked, steps checked, stories that reached a done column.
func TestChecklistsAndTheDayLog(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")

	report := must[Task](t)(st.CreateTask(ctx, sc, NewTask{Title: "Write the report", Day: "2026-12-07"}))
	gym := must[Task](t)(st.CreateTask(ctx, sc, NewTask{Title: "Gym", Day: "2026-12-01", Repeat: "daily"}))
	outline := must[Item](t)(st.AddItem(ctx, sc, NewItem{TaskID: &report.ID, Text: "Outline"}))
	must[Item](t)(st.AddItem(ctx, sc, NewItem{TaskID: &report.ID, Text: "Draft"}))
	stretch := must[Item](t)(st.AddItem(ctx, sc, NewItem{TaskID: &gym.ID, Text: "Stretch"}))

	must[Item](t)(st.SetItemDone(ctx, sc, outline.ID, "2026-12-07", true))
	must[Item](t)(st.SetItemDone(ctx, sc, stretch.ID, "2026-12-07", true))
	if it := must[Item](t)(st.SetItemDone(ctx, sc, stretch.ID, "2026-12-08", true)); strings.Join(it.Checks, ",") != "2026-12-07,2026-12-08" {
		t.Errorf("a repeating task's step keeps each day: %v", it.Checks)
	}
	if it := must[Item](t)(st.SetItemDone(ctx, sc, outline.ID, "2026-12-08", true)); strings.Join(it.Checks, ",") != "2026-12-08" {
		t.Errorf("a one-off task's step is done on the last day checked: %v", it.Checks)
	}
	tasks := must[[]Task](t)(st.Tasks(ctx, sc, "2026-12-08", "2026-12-08"))
	for _, task := range tasks {
		if task.ID == report.ID && (len(task.Items) != 2 || task.Items[0].Text != "Outline") {
			t.Errorf("the report's checklist: %+v", task.Items)
		}
	}

	// Someone else's steps are not theirs to check
	grace := newScope(t, st, "grace")
	if _, err := st.SetItemDone(ctx, Scope{VaultID: sc.VaultID, UserID: grace.UserID}, outline.ID, "2026-12-08", false); !errors.Is(err, ErrNotFound) {
		t.Errorf("checking another member's step: %v", err)
	}

	// A story in a column made done is done that day
	board := must[Board](t)(st.CreateBoard(ctx, sc, NewBoard{Name: "Work"}))
	cols := must[BoardDetail](t)(st.Board(ctx, sc, board.ID)).Columns
	if cols[0].Category != "todo" || cols[1].Category != "doing" || cols[2].Category != "done" {
		t.Errorf("a new board's columns: %+v", cols)
	}
	story := must[Story](t)(st.CreateStory(ctx, sc, board.ID, NewStory{ColumnID: cols[0].ID, Title: "Ship it"}))
	day := "2026-12-08"
	if s := must[Story](t)(st.UpdateStory(ctx, sc, story.ID, StoryPatch{ColumnID: &cols[2].ID, Today: &day})); s.DoneOn == nil || *s.DoneOn != day {
		t.Errorf("a story moved to done: done on %v", s.DoneOn)
	}
	must[Task](t)(st.SetTaskDone(ctx, sc, report.ID, day, true))
	log := must[DayLog](t)(st.Log(ctx, sc, day))
	if len(log.Tasks) != 1 || log.Tasks[0].Title != "Write the report" || len(log.Items) != 2 || len(log.Stories) != 1 {
		t.Errorf("the log of %s: %+v", day, log)
	}
	// Moving the story back takes it out of the log
	if s := must[Story](t)(st.UpdateStory(ctx, sc, story.ID, StoryPatch{ColumnID: &cols[1].ID, Today: &day})); s.DoneOn != nil {
		t.Errorf("a story moved back is done on %v", s.DoneOn)
	}
}

// A routine is an event that repeats, in a date range when it has one, and may be checked off on each of its days.
func TestRoutines(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	until := "2026-12-20"
	gym := must[Event](t)(st.CreateEvent(ctx, sc, NewEvent{Title: "Gym", Day: "2026-12-01", Repeat: "every:2", Until: &until, Checkable: true}))
	must[Event](t)(st.CreateEvent(ctx, sc, NewEvent{Title: "Stand-up", Day: "2026-12-01", Repeat: "weekly:1,2,3,4,5"}))
	if got := len(must[[]Event](t)(st.Events(ctx, sc, "2026-12-07", "2026-12-13", nil))); got != 2 {
		t.Errorf("routines over a week: %d, want both", got)
	}
	if got := len(must[[]Event](t)(st.Events(ctx, sc, "2026-12-21", "2026-12-27", nil))); got != 1 {
		t.Errorf("after the gym's last day: %d, want the stand-up only", got)
	}
	if e := must[Event](t)(st.SetEventDone(ctx, sc, gym.ID, "2026-12-07", true)); strings.Join(e.Checks, ",") != "2026-12-07" {
		t.Errorf("checks %v", e.Checks)
	}
	if l := must[DayLog](t)(st.Log(ctx, sc, "2026-12-07")); len(l.Events) != 1 || l.Events[0].Title != "Gym" {
		t.Errorf("the day's log: %+v", l.Events)
	}
	if _, err := st.CreateEvent(ctx, sc, NewEvent{Title: "x", Day: "2026-12-01", Until: &until}); !errors.Is(err, ErrInvalid) {
		t.Errorf("a last day for what does not repeat: %v", err)
	}
	if r, err := CleanRepeat("every:1"); r != "daily" || err != nil {
		t.Errorf("every:1 = %q %v, want daily", r, err)
	}
	if _, err := CleanRepeat("every:0"); !errors.Is(err, ErrInvalid) {
		t.Errorf("every:0: %v", err)
	}
}

// Cards are stories, tasks or bugs, with the board's labels, and may wait for other cards of the board: never in a
// circle. Today shows the stories in progress or due.
func TestBoardDetails(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	board := must[Board](t)(st.CreateBoard(ctx, sc, NewBoard{Name: "Ink"}))
	other := must[Board](t)(st.CreateBoard(ctx, sc, NewBoard{Name: "Home"}))
	cols := must[BoardDetail](t)(st.Board(ctx, sc, board.ID)).Columns
	frontend := must[Label](t)(st.CreateLabel(ctx, sc, board.ID, "", "frontend", "#4aaeaf"))
	if _, err := st.CreateLabel(ctx, sc, board.ID, "", "Frontend", "#4aaeaf"); !errors.Is(err, ErrConflict) {
		t.Errorf("a second label with the same name: %v", err)
	}
	elsewhere := must[Label](t)(st.CreateLabel(ctx, sc, other.ID, "", "chores", "#c98f7e"))

	a := must[Story](t)(st.CreateStory(ctx, sc, board.ID, NewStory{ColumnID: cols[1].ID, Title: "Login", Kind: "bug"}))
	b := must[Story](t)(st.CreateStory(ctx, sc, board.ID, NewStory{ColumnID: cols[0].ID, Title: "Sessions"}))
	c := must[Story](t)(st.CreateStory(ctx, sc, board.ID, NewStory{ColumnID: cols[0].ID, Title: "Cookies"}))
	if a.Kind != "bug" || b.Kind != "story" {
		t.Errorf("kinds: %q %q", a.Kind, b.Kind)
	}
	labels := []string{frontend.ID}
	if got := must[Story](t)(st.UpdateStory(ctx, sc, a.ID, StoryPatch{LabelIDs: &labels})); len(got.LabelIDs) != 1 {
		t.Errorf("labels: %v", got.LabelIDs)
	}
	wrong := []string{elsewhere.ID}
	if _, err := st.UpdateStory(ctx, sc, a.ID, StoryPatch{LabelIDs: &wrong}); !errors.Is(err, ErrInvalid) {
		t.Errorf("another board's label: %v", err)
	}
	// a waits for b, b for c; c waiting for a would close the circle
	byB, byC, byA := []string{b.ID}, []string{c.ID}, []string{a.ID}
	must[Story](t)(st.UpdateStory(ctx, sc, a.ID, StoryPatch{BlockedBy: &byB}))
	must[Story](t)(st.UpdateStory(ctx, sc, b.ID, StoryPatch{BlockedBy: &byC}))
	if _, err := st.UpdateStory(ctx, sc, c.ID, StoryPatch{BlockedBy: &byA}); !errors.Is(err, ErrInvalid) {
		t.Errorf("a circle of waits: %v", err)
	}
	d := must[BoardDetail](t)(st.Board(ctx, sc, board.ID))
	for _, s := range d.Stories {
		if s.ID == a.ID && (len(s.BlockedBy) != 1 || s.BlockedBy[0] != b.ID || len(s.LabelIDs) != 1) {
			t.Errorf("the bug on the board: %+v", s)
		}
	}
	due := "2026-12-07"
	must[Story](t)(st.UpdateStory(ctx, sc, c.ID, StoryPatch{DueOn: Optional[string]{Set: true, Value: &due}}))
	today := must[[]DueStory](t)(st.TodayStories(ctx, sc, "2026-12-07"))
	var titles []string
	for _, s := range today {
		titles = append(titles, s.Title)
		if s.DoneColumnID == nil || *s.DoneColumnID != cols[2].ID {
			t.Errorf("%s: done column %v", s.Title, s.DoneColumnID)
		}
	}
	if strings.Join(titles, ",") != "Cookies,Login" {
		t.Errorf("Today's stories: %v, want the one due and the one in progress", titles)
	}

	set := must[UserSettings](t)(st.SetUserSettings(ctx, sc.UserID, UserSettings{StoriesInToday: true}))
	if got := must[UserSettings](t)(st.UserSettings(ctx, sc.UserID)); got != set {
		t.Errorf("settings: %+v", got)
	}
}

// Renaming a board or calendar of the tree points the links and embeds that name it at the new name, as renaming a
// note does; a board of one's own, or a name a note also answers to, keeps its links.
func TestPageRenamesRewriteLinks(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	board := must[Board](t)(st.CreateBoard(ctx, sc, NewBoard{Name: "Roadmap", Tree: true}))
	cal := must[Calendar](t)(st.CreateCalendar(ctx, sc, NewCalendar{Name: "Team days", Color: "#4aaeaf"}))
	mine := must[Board](t)(st.CreateBoard(ctx, sc, NewBoard{Name: "Errands"}))
	page := must[Board](t)(st.CreateBoard(ctx, sc, NewBoard{Name: "Ideas", Tree: true}))
	must[Note](t)(st.CreateNote(ctx, sc, NewNote{Title: "Ideas"}))
	note := must[Note](t)(st.CreateNote(ctx, sc, NewNote{Title: "Plan", Content: "![[Roadmap]] and [[roadmap|the plan]]\n![[Team days]]\n[[Errands]] [[Ideas]]"}))

	rename := func(b Board, name string) []Note {
		t.Helper()
		_, changed, err := st.UpdateBoard(ctx, sc, b.ID, BoardPatch{Name: &name})
		if err != nil {
			t.Fatal(err)
		}
		return changed
	}
	if changed := rename(board, "Plan of record"); len(changed) != 1 || changed[0].ID != note.ID {
		t.Errorf("renaming the board changed %v, want the note that names it", changed)
	}
	newName := "Holidays"
	if _, changed, err := st.UpdateCalendar(ctx, sc, cal.ID, CalendarPatch{Name: &newName}); err != nil || len(changed) != 1 {
		t.Errorf("renaming the calendar: %v, %d notes changed", err, len(changed))
	}
	if changed := rename(mine, "Chores"); len(changed) != 0 {
		t.Errorf("renaming a board of one's own changed %d notes", len(changed))
	}
	if changed := rename(page, "Someday"); len(changed) != 0 {
		t.Errorf("renaming a board named like a note changed %d notes", len(changed))
	}
	got := must[Note](t)(st.Note(ctx, sc, note.ID)).Content
	if want := "![[Plan of record]] and [[Plan of record|the plan]]\n![[Holidays]]\n[[Errands]] [[Ideas]]"; got != want {
		t.Errorf("the note reads %q, want %q", got, want)
	}
}

// Keys as in Jira: each board has one, unique in its vault, and its stories and epics share one sequence of numbers
// that is never given twice.
func TestBoardKeys(t *testing.T) {
	for name, want := range map[string]string{
		"Website": "WEB", "Website redesign": "WR", "Ink roadmap for 2027 and later": "IRF2", "2027 plan": "PLA",
		"Diseño web": "DW", "Diseño": "DIS", "X": "BRD", "…": "BRD", "Q1": "Q1",
	} {
		if got := BoardKey(name); got != want {
			t.Errorf("BoardKey(%q) = %q, want %q", name, got, want)
		}
	}

	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	web := must[Board](t)(st.CreateBoard(ctx, sc, NewBoard{Name: "Website"}))
	other := must[Board](t)(st.CreateBoard(ctx, sc, NewBoard{Name: "Web", Tree: true}))
	if web.Key != "WEB" || other.Key != "WEB2" {
		t.Errorf("keys = %s and %s, want WEB and WEB2: unique in the vault, mine or of the tree", web.Key, other.Key)
	}
	// Another vault has its own keys
	if b := must[Board](t)(st.CreateBoard(ctx, newScope(t, st, "bo"), NewBoard{Name: "Website"})); b.Key != "WEB" {
		t.Errorf("another vault's key = %s, want WEB", b.Key)
	}

	detail := must[BoardDetail](t)(st.Board(ctx, sc, web.ID))
	col := detail.Columns[0].ID
	one := must[Story](t)(st.CreateStory(ctx, sc, web.ID, NewStory{ColumnID: col, Title: "Sign-in page"}))
	epic := must[Epic](t)(st.CreateEpic(ctx, sc, web.ID, NewEpic{Title: "Accounts", Color: "#05696b"}))
	two := must[Story](t)(st.CreateStory(ctx, sc, web.ID, NewStory{ColumnID: col, Title: "Sign-out", EpicID: &epic.ID}))
	if one.Number != 1 || epic.Number != 2 || two.Number != 3 {
		t.Errorf("numbers = %d, %d, %d; want 1, 2, 3, stories and epics together", one.Number, epic.Number, two.Number)
	}
	if err := st.DeleteStory(ctx, sc, two.ID); err != nil {
		t.Fatal(err)
	}
	if three := must[Story](t)(st.CreateStory(ctx, sc, web.ID, NewStory{ColumnID: col, Title: "Profile"})); three.Number != 4 {
		t.Errorf("after deleting WEB-3, the next = %d, want 4: a number is never given twice", three.Number)
	}
	if b := must[Story](t)(st.CreateStory(ctx, sc, other.ID, NewStory{ColumnID: must[BoardDetail](t)(st.Board(ctx, sc, other.ID)).Columns[0].ID, Title: "Logo"})); b.Number != 1 {
		t.Errorf("another board's first = %d, want 1", b.Number)
	}

	// A key is chosen, in capitals, and refused when another board of the vault has it or it is not one
	key := "app"
	renamed, _, err := st.UpdateBoard(ctx, sc, web.ID, BoardPatch{Key: &key})
	if err != nil || renamed.Key != "APP" {
		t.Errorf("key = %q (%v), want APP", renamed.Key, err)
	}
	for _, bad := range []string{"WEB2", "A", "1AB", "TOOLONG", "AB-1", ""} {
		_, _, err := st.UpdateBoard(ctx, sc, web.ID, BoardPatch{Key: &bad})
		if err == nil {
			t.Errorf("key %q was taken", bad)
		}
	}
	if _, err := st.CreateBoard(ctx, sc, NewBoard{Name: "Mobile", Key: "app"}); err == nil || !strings.Contains(err.Error(), "APP") {
		t.Errorf("a board with a key taken: %v", err)
	}
	// The calendar's and Today's stories carry their keys
	day := "2026-12-07"
	must[Story](t)(st.UpdateStory(ctx, sc, one.ID, StoryPatch{DueOn: Optional[string]{Set: true, Value: &day}}))
	due := must[[]DueStory](t)(st.DueStories(ctx, sc, day, day, nil))
	today := must[[]DueStory](t)(st.TodayStories(ctx, sc, day))
	if len(due) != 1 || due[0].BoardKey != "APP" || due[0].Number != 1 || len(today) != 1 || today[0].BoardKey != "APP" || today[0].Number != 1 {
		t.Errorf("due = %+v, today = %+v; want APP-1 in both", due, today)
	}
}

// Links name cards by their keys and events by their titles and days: Linkables lists what the member reaches, and
// a new key, title or day takes the links with it, unless a note answers to the old name.
func TestPlannerLinks(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	board := must[Board](t)(st.CreateBoard(ctx, sc, NewBoard{Name: "Website"}))
	col := must[BoardDetail](t)(st.Board(ctx, sc, board.ID)).Columns[0].ID
	must[Epic](t)(st.CreateEpic(ctx, sc, board.ID, NewEpic{Title: "Accounts", Color: "#05696b"}))
	must[Story](t)(st.CreateStory(ctx, sc, board.ID, NewStory{ColumnID: col, Title: "Sign-in page", Kind: "bug"}))
	sync := must[Event](t)(st.CreateEvent(ctx, sc, NewEvent{Title: "Team sync", Day: "2026-12-08"}))
	gym := must[Event](t)(st.CreateEvent(ctx, sc, NewEvent{Title: "Gym", Day: "2026-12-01", Repeat: "daily"}))
	// Another vault's are not theirs to link
	must[Board](t)(st.CreateBoard(ctx, newScope(t, st, "cy"), NewBoard{Name: "Elsewhere"}))

	l := must[Linkables](t)(st.Linkables(ctx, sc, nil))
	cards := map[string]string{}
	for _, c := range l.Cards {
		cards[c.Key] = c.Kind + " " + c.Title
	}
	if len(cards) != 2 || cards["WEB-1"] != "epic Accounts" || cards["WEB-2"] != "bug Sign-in page" {
		t.Errorf("cards = %v, want WEB-1 the epic and WEB-2 the bug", cards)
	}
	if len(l.Events) != 2 {
		t.Errorf("events = %+v, want the two", l.Events)
	}

	must[Note](t)(st.CreateNote(ctx, sc, NewNote{Title: "WEB-9", Content: "a note named like a card"}))
	note := must[Note](t)(st.CreateNote(ctx, sc, NewNote{Title: "Plan",
		Content: "[[WEB-2]], [[web-1|the epic]], [[WEB-9]]; [[Team sync 2026-12-08]]; [[Gym]] and [[Gym 2026-12-09#notes]]"}))

	key := "APP"
	_, changed, err := st.UpdateBoard(ctx, sc, board.ID, BoardPatch{Key: &key})
	if err != nil || len(changed) != 1 {
		t.Fatalf("a new key: %v, %d notes changed, want 1", err, len(changed))
	}
	title, day := "Weekly sync", "2026-12-09"
	if _, changed, err := st.UpdateEventLinks(ctx, sc, sync.ID, EventPatch{Title: &title, Day: &day}); err != nil || len(changed) != 1 {
		t.Fatalf("a one-off event moved and renamed: %v, %d notes changed", err, len(changed))
	}
	lift := "Lifting"
	if _, changed, err := st.UpdateEventLinks(ctx, sc, gym.ID, EventPatch{Title: &lift}); err != nil || len(changed) != 1 {
		t.Fatalf("a routine renamed: %v, %d notes changed", err, len(changed))
	}
	got := must[Note](t)(st.Note(ctx, sc, note.ID)).Content
	want := "[[APP-2]], [[APP-1|the epic]], [[WEB-9]]; [[Weekly sync 2026-12-09]]; [[Lifting]] and [[Lifting 2026-12-09#notes]]"
	if got != want {
		t.Errorf("the note reads\n%q, want\n%q", got, want)
	}
	// Changing what does not name the event changes no note
	notes := "Bring the slides"
	if _, changed, err := st.UpdateEventLinks(ctx, sc, sync.ID, EventPatch{Notes: &notes}); err != nil || len(changed) != 0 {
		t.Errorf("new notes on the event: %v, %d notes changed", err, len(changed))
	}
}
