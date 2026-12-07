package store

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
)

func TestNewAccountsGetAVault(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()

	st.SeedNewAccounts(true)
	ada := newScope(t, st, "ada")
	v := must[Vault](t)(st.VaultOf(ctx, ada))
	if v.Name != PersonalVault || v.Role != RoleOwner || v.Members != 1 {
		t.Errorf("ada's vault: %+v", v)
	}
	if tree := must[Tree](t)(st.Tree(ctx, ada)); len(tree.Notes) != len(seedNotes) {
		t.Errorf("seeded %d notes, want %d", len(tree.Notes), len(seedNotes))
	}

	st.SeedNewAccounts(false)
	grace := newScope(t, st, "grace")
	if tree := must[Tree](t)(st.Tree(ctx, grace)); len(tree.Notes) != 0 {
		t.Errorf("INK_SEED=false: %d notes", len(tree.Notes))
	}
	// The same titles live in different vaults
	must[Note](t)(st.CreateNote(ctx, grace, NewNote{Title: "Welcome to Ink"}))
}

// Nothing in one vault can be read or changed through another, and nobody else's areas, tasks or boards through the
// same one.
func TestVaultsKeepToThemselves(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	ada, grace := newScope(t, st, "ada"), newScope(t, st, "grace")

	folder := must[Folder](t)(st.CreateFolder(ctx, ada, NewFolder{Name: "Private"}))
	note := must[Note](t)(st.CreateNote(ctx, ada, NewNote{Title: "Secret", FolderID: &folder.ID, Content: "[[Secret]]"}))
	other := must[Note](t)(st.CreateNote(ctx, grace, NewNote{Title: "Mine", Content: "[[Secret]]"}))

	text := "changed"
	if _, _, err := st.UpdateNote(ctx, grace, note.ID, NotePatch{Content: &text}); !errors.Is(err, ErrNotFound) {
		t.Errorf("editing another vault's note: %v, want not found", err)
	}
	if err := st.DeleteFolder(ctx, grace, folder.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("deleting another vault's folder: %v, want not found", err)
	}
	if _, _, err := st.UpdateNote(ctx, grace, other.ID, NotePatch{Move: true, FolderID: &folder.ID}); !errors.Is(err, ErrInvalid) {
		t.Errorf("moving a note into another vault's folder: %v, want invalid", err)
	}
	if _, err := st.CreateFolder(ctx, grace, NewFolder{Name: "Inside", ParentID: &folder.ID}); !errors.Is(err, ErrInvalid) {
		t.Errorf("a folder inside another vault's folder: %v, want invalid", err)
	}
	if hits := must[[]SearchHit](t)(st.Search(ctx, grace, "secret", 10)); len(hits) != 1 || hits[0].ID != other.ID {
		t.Errorf("grace's search found %+v, want only her own note", hits)
	}
	// Renaming rewrites links in the note's own vault only
	title := "Classified"
	_, changed := must2(t)(st.UpdateNote(ctx, ada, note.ID, NotePatch{Title: &title}))
	if len(changed) != 0 {
		t.Errorf("the rename changed %d notes elsewhere", len(changed))
	}
	if tree := must[Tree](t)(st.Tree(ctx, grace)); tree.Notes[0].Content != "[[Secret]]" {
		t.Errorf("grace's note was rewritten: %q", tree.Notes[0].Content)
	}

	// In one shared vault, areas, tasks, events and boards stay each member's own
	must2m(t)(st.SetMember(ctx, ada.VaultID, grace.UserID, RoleEditor))
	inAdas := Scope{VaultID: ada.VaultID, UserID: grace.UserID}
	area := must[Area](t)(st.CreateArea(ctx, ada, NewArea{Name: "Work", Color: "#05696b"}))
	task := must[Task](t)(st.CreateTask(ctx, ada, NewTask{Title: "Ada's", Day: "2026-12-07", AreaID: &area.ID}))
	board := must[Board](t)(st.CreateBoard(ctx, ada, NewBoard{Name: "Roadmap"}))
	if tasks := must[[]Task](t)(st.Tasks(ctx, inAdas, "2026-12-07", "2026-12-07")); len(tasks) != 0 {
		t.Errorf("grace sees %d of ada's tasks", len(tasks))
	}
	if _, err := st.SetTaskDone(ctx, inAdas, task.ID, "2026-12-07", true); !errors.Is(err, ErrNotFound) {
		t.Errorf("checking ada's task: %v, want not found", err)
	}
	if _, err := st.CreateTask(ctx, inAdas, NewTask{Title: "x", Day: "2026-12-07", AreaID: &area.ID}); !errors.Is(err, ErrInvalid) {
		t.Errorf("a task in ada's area: %v, want invalid", err)
	}
	if _, err := st.Board(ctx, inAdas, board.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("opening ada's board: %v, want not found", err)
	}
	cols := must[BoardDetail](t)(st.Board(ctx, ada, board.ID)).Columns
	name := "Mine"
	if _, err := st.UpdateColumn(ctx, inAdas, cols[0].ID, &name, nil, nil, ""); !errors.Is(err, ErrNotFound) {
		t.Errorf("renaming a column of ada's board: %v, want not found", err)
	}
	if _, err := st.CreateStory(ctx, inAdas, board.ID, NewStory{ColumnID: cols[0].ID, Title: "x"}); !errors.Is(err, ErrNotFound) {
		t.Errorf("a story on ada's board: %v, want not found", err)
	}
	// grace's own board may have the same name: names are unique per person
	must[Board](t)(st.CreateBoard(ctx, inAdas, NewBoard{Name: "Roadmap"}))
}

func TestVaultOwners(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	must[User](t)(st.CreateUser(ctx, NewUser{ID: newID(""), Username: "root", IsAdmin: true}))
	ada, grace, alan := newScope(t, st, "ada"), newScope(t, st, "grace"), newScope(t, st, "alan")

	team := must[Vault](t)(st.CreateVault(ctx, ada.UserID, "", "  Team  "))
	if team.Name != "Team" || team.Role != RoleOwner {
		t.Errorf("new vault: %+v", team)
	}
	if _, _, err := st.SetMember(ctx, team.ID, ada.UserID, RoleEditor); !errors.Is(err, errNoOwner) {
		t.Errorf("demoting the only owner: %v", err)
	}
	if err := st.RemoveMember(ctx, team.ID, ada.UserID); !errors.Is(err, errNoOwner) {
		t.Errorf("the only owner leaving: %v", err)
	}
	if _, _, err := st.SetMember(ctx, team.ID, grace.UserID, "admin"); !errors.Is(err, ErrInvalid) {
		t.Errorf("an unknown role: %v", err)
	}
	must2m(t)(st.SetMember(ctx, team.ID, grace.UserID, RoleReader))
	if _, before, _ := st.SetMember(ctx, team.ID, grace.UserID, RoleReader); before != RoleReader {
		t.Errorf("setting a role again: it was %q before, want reader", before)
	}
	must2m(t)(st.SetMember(ctx, team.ID, alan.UserID, RoleEditor))
	members := must[[]Member](t)(st.Members(ctx, team.ID))
	if got := []string{members[0].Username, members[1].Username, members[2].Username}; !slices.Equal(got, []string{"ada", "alan", "grace"}) {
		t.Errorf("members in order %v, want owners, editors, then readers", got)
	}

	edsger := newScope(t, st, "edsger")
	if err := st.DeleteVault(ctx, edsger); !errors.Is(err, ErrConflict) {
		t.Errorf("deleting your only vault: %v", err)
	}
	if err := st.DeleteVault(ctx, grace); err != nil {
		t.Errorf("deleting your own vault while in another: %v", err)
	}

	// Deleting ada hands Team to its editor, and her personal vault goes with her
	if err := st.DeleteUser(ctx, ada.UserID); err != nil {
		t.Fatal(err)
	}
	if v := must[Vault](t)(st.VaultOf(ctx, Scope{VaultID: team.ID, UserID: alan.UserID})); v.Role != RoleOwner {
		t.Errorf("after the owner left, alan is %s, want owner", v.Role)
	}
	var left bool
	if err := st.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM vaults WHERE id = $1)`, ada.VaultID).Scan(&left); err != nil || left {
		t.Errorf("ada's own vault is still there (%v)", err)
	}
}

// What Ink held before it had accounts goes to the first account created, not into a new vault beside it.
func TestFirstAccountTakesWhatWasThere(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	old := newID("")
	for _, sql := range []string{
		`INSERT INTO vaults (id, name) VALUES ($1, 'Personal')`,
		`INSERT INTO notes (id, vault_id, title) VALUES (gen_random_uuid(), $1, 'From before')`,
		`INSERT INTO tasks (id, vault_id, title, day) VALUES (gen_random_uuid(), $1, 'Still to do', '2026-12-01')`,
	} {
		if _, err := st.pool.Exec(ctx, sql, old); err != nil {
			t.Fatal(err)
		}
	}
	st.SeedNewAccounts(true)
	ada := newScope(t, st, "ada")
	if ada.VaultID != old {
		t.Fatalf("the first account got vault %s, want the one from before", ada.VaultID)
	}
	if tree := must[Tree](t)(st.Tree(ctx, ada)); len(tree.Notes) != 1 {
		t.Errorf("%d notes, want only the one from before", len(tree.Notes))
	}
	if tasks := must[[]Task](t)(st.Tasks(ctx, ada, "2026-12-07", "2026-12-07")); len(tasks) != 1 {
		t.Errorf("%d tasks carried over, want the one from before", len(tasks))
	}
	if grace := newScope(t, st, "grace"); grace.VaultID == old {
		t.Error("the second account got the vault from before too")
	}
}

func must2(t *testing.T) func(Note, []Note, error) (Note, []Note) {
	return func(n Note, changed []Note, err error) (Note, []Note) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return n, changed
	}
}

func must2m(t *testing.T) func(Member, Role, error) Member {
	return func(m Member, _ Role, err error) Member {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return m
	}
}

func TestCleanFileName(t *testing.T) {
	for _, c := range [][3]string{
		{"photo.PNG", ".png", "photo.png"},
		{"../../etc/scan.jpeg", ".jpg", "scan.jpg"},
		{"plan.v2", ".pdf", "plan.v2.pdf"},
		{"", ".gif", "file.gif"},
		{"a [[b]] | c.pdf", ".pdf", "a b c.pdf"},
	} {
		if got := CleanFileName(c[0], c[1]); got != c[2] {
			t.Errorf("CleanFileName(%q) = %q, want %q", c[0], got, c[2])
		}
	}
}

// Each person pins their own things in each vault, in their order.
func TestPins(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	ada := newScope(t, st, "ada")
	bob := newScope(t, st, "bob")
	note, board := "6f1c2a3e-8b4d-4c5e-9f60-718293a4b5c6", "7a2d3b4f-9c5e-4d6f-8a71-829304b5c6d7"
	want := []Pin{{Kind: "board", ID: board}, {Kind: "note", ID: note}}
	if got := must[[]Pin](t)(st.SetPins(ctx, ada, want)); len(got) != 2 {
		t.Fatalf("set %v", got)
	}
	if got := must[[]Pin](t)(st.Pins(ctx, ada)); len(got) != 2 || got[0] != want[0] || got[1] != want[1] {
		t.Errorf("ada's pins: %v, want %v in that order", got, want)
	}
	if got := must[[]Pin](t)(st.Pins(ctx, bob)); len(got) != 0 {
		t.Errorf("bob sees ada's pins: %v", got)
	}
	for name, bad := range map[string][]Pin{
		"a kind of pin that is none": {{Kind: "folder", ID: note}},
		"an id that is none":         {{Kind: "note", ID: "x"}},
		"the same thing twice":       {{Kind: "note", ID: note}, {Kind: "note", ID: note}},
	} {
		if _, err := st.SetPins(ctx, ada, bad); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
	must[[]Pin](t)(st.SetPins(ctx, ada, nil))
	if got := must[[]Pin](t)(st.Pins(ctx, ada)); len(got) != 0 {
		t.Errorf("after unpinning everything: %v", got)
	}
}

// A vault's owners choose what new notes start with in each folder, and how daily notes are made.
func TestNoteTemplatesAndDailyNotes(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	got := must[VaultSettings](t)(st.VaultSettings(ctx, sc))
	if got.Daily != (DailyNotes{Folder: "Daily notes", Format: "YYYY-MM-DD"}) || len(got.Templates) != 0 {
		t.Errorf("a vault's settings before anyone chose: %+v", got)
	}
	meetings := "6f1c2a3e-8b4d-4c5e-9f60-718293a4b5c6"
	got.Templates = []NoteTemplate{{FolderID: meetings, Content: "## Attendees\n\n## Decisions\n\n## To do\n- [ ] "}}
	got.Daily = DailyNotes{Folder: " /Journal/Days/ ", Format: "D MMMM YYYY", Template: "# {{title}}\n"}
	saved := must[VaultSettings](t)(st.SetVaultSettings(ctx, sc, got))
	if saved.Daily.Folder != "Journal/Days" {
		t.Errorf("the daily folder is kept as %q, want it tidied", saved.Daily.Folder)
	}
	if back := must[VaultSettings](t)(st.VaultSettings(ctx, sc)); len(back.Templates) != 1 || back.Daily.Format != "D MMMM YYYY" || back.Attachments.Where == "" {
		t.Errorf("read back: %+v", back)
	}
	for name, bad := range map[string]VaultSettings{
		"a template for the same folder twice": {Attachments: got.Attachments, Templates: []NoteTemplate{{FolderID: meetings}, {FolderID: meetings}}},
		"a template for no folder":             {Attachments: got.Attachments, Templates: []NoteTemplate{{FolderID: "meetings"}}},
		"a title format that is none":          {Attachments: got.Attachments, Daily: DailyNotes{Format: "YY/M/D"}},
		"a template too long":                  {Attachments: got.Attachments, Daily: DailyNotes{Template: strings.Repeat("x", MaxTemplate+1)}},
	} {
		if _, err := st.SetVaultSettings(ctx, sc, bad); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// New boards start with the columns the vault's owners chose.
func TestBoardColumnsOfAVault(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	settings := must[VaultSettings](t)(st.VaultSettings(ctx, sc))
	if len(settings.BoardColumns) != 3 {
		t.Fatalf("columns before anyone chose: %+v", settings.BoardColumns)
	}
	settings.BoardColumns = []ColumnTemplate{{" Backlog ", "todo"}, {"Doing", "doing"}, {"Review", "doing"}, {"Shipped", "done"}}
	must[VaultSettings](t)(st.SetVaultSettings(ctx, sc, settings))
	board := must[Board](t)(st.CreateBoard(ctx, sc, NewBoard{Name: "Roadmap"}))
	detail := must[BoardDetail](t)(st.Board(ctx, sc, board.ID))
	var names []string
	for _, c := range detail.Columns {
		names = append(names, c.Name+":"+c.Category)
	}
	if strings.Join(names, ",") != "Backlog:todo,Doing:doing,Review:doing,Shipped:done" {
		t.Errorf("a new board's columns: %v", names)
	}
	settings.BoardColumns = []ColumnTemplate{{"Later", "someday"}}
	if _, err := st.SetVaultSettings(ctx, sc, settings); !errors.Is(err, ErrInvalid) {
		t.Errorf("a column that is neither to do, doing nor done: %v", err)
	}
}

// A vault's graph colours its notes by groups, and keeps its forces, for everyone in it.
func TestGraphLookOfAVault(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	settings := must[VaultSettings](t)(st.VaultSettings(ctx, sc))
	settings.Graph = GraphLook{Groups: []GraphGroup{{Query: " folder:Projects ", Color: "#D4707F"}}, Repel: 300, LinkDistance: 90}
	saved := must[VaultSettings](t)(st.SetVaultSettings(ctx, sc, settings))
	if g := saved.Graph.Groups[0]; g.Query != "folder:Projects" || g.Color != "#d4707f" {
		t.Errorf("a group, tidied: %+v", g)
	}
	for name, look := range map[string]GraphLook{
		"a group with no search":    {Groups: []GraphGroup{{Query: " ", Color: "#d4707f"}}},
		"a group with no colour":    {Groups: []GraphGroup{{Query: "x", Color: "pink"}}},
		"a repel force too strong":  {Repel: 9000},
		"a link distance too short": {LinkDistance: 5},
	} {
		settings.Graph = look
		if _, err := st.SetVaultSettings(ctx, sc, settings); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// A vault's owners give it an icon and a colour, to tell it apart.
func TestVaultLook(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	pink := "#D4707F"
	v := must[Vault](t)(st.SetVaultLook(ctx, sc, "briefcase", &pink))
	if v.Icon != "briefcase" || v.Color == nil || *v.Color != "#d4707f" {
		t.Errorf("the vault's look: %q %v", v.Icon, v.Color)
	}
	if list := must[[]Vault](t)(st.Vaults(ctx, sc.UserID)); list[0].Icon != "briefcase" {
		t.Errorf("the vault in the list: %+v", list[0])
	}
	if v := must[Vault](t)(st.SetVaultLook(ctx, sc, "", nil)); v.Icon != "" || v.Color != nil {
		t.Errorf("after taking them away: %q %v", v.Icon, v.Color)
	}
	if _, err := st.SetVaultLook(ctx, sc, "spaceship", nil); !errors.Is(err, ErrInvalid) {
		t.Errorf("an icon that is none: %v", err)
	}
}
