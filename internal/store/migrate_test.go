package store

import (
	"context"
	"strings"
	"testing"
)

// Postgres 14 stopped Ink at 0002_planner with "syntax error at or near "("" instead of saying it was too old.
func TestCheckServerVersion(t *testing.T) {
	cases := []struct {
		num     int
		version string
		ok      bool
	}{
		{140010, "14.10", false},
		{150000, "15.0", true},
		{180001, "18.1", true},
	}
	for _, c := range cases {
		err := checkServerVersion(c.num, c.version)
		if c.ok && err != nil {
			t.Errorf("Postgres %s: %v", c.version, err)
		}
		if !c.ok && (err == nil || !strings.Contains(err.Error(), "Postgres 15 or later") || !strings.Contains(err.Error(), c.version)) {
			t.Errorf("Postgres %s: got %v, want an error naming 15 and %s", c.version, err, c.version)
		}
	}
}

// Ink 0.3 had accounts but one space for everything. Moving to vaults keeps all of it, in the first admin's vault.
func TestVaultsKeepWhatWasThere(t *testing.T) {
	st := openTestStoreAt(t, "0003_accounts")
	ctx := context.Background()
	for _, sql := range []string{
		`INSERT INTO users (id, username, created_at) VALUES ('00000000-0000-4000-8000-000000000001', 'early', now() - interval '2 days')`,
		`INSERT INTO users (id, username, is_admin, created_at) VALUES ('00000000-0000-4000-8000-000000000002', 'admin', true, now())`,
		`INSERT INTO folders (id, name) VALUES ('00000000-0000-4000-8000-0000000000f1', 'Projects')`,
		`INSERT INTO notes (id, title, folder_id) VALUES ('00000000-0000-4000-8000-0000000000a1', 'Atlas', '00000000-0000-4000-8000-0000000000f1')`,
		`INSERT INTO areas (id, name, color) VALUES ('00000000-0000-4000-8000-0000000000c1', 'Work', '#05696b')`,
		`INSERT INTO tasks (id, title, day, area_id) VALUES ('00000000-0000-4000-8000-0000000000b1', 'Ship it', '2026-12-01', '00000000-0000-4000-8000-0000000000c1')`,
		`INSERT INTO boards (id, name) VALUES ('00000000-0000-4000-8000-0000000000d1', 'Roadmap')`,
	} {
		if _, err := st.pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatal(err)
	}

	admin := Scope{UserID: "00000000-0000-4000-8000-000000000002"}
	vaults := must[[]Vault](t)(st.Vaults(ctx, admin.UserID))
	if len(vaults) != 1 || vaults[0].Role != RoleOwner {
		t.Fatalf("the admin's vaults: %+v", vaults)
	}
	admin.VaultID = vaults[0].ID
	tree := must[Tree](t)(st.Tree(ctx, admin))
	if len(tree.Notes) != 1 || len(tree.Folders) != 1 || *tree.Notes[0].FolderID != tree.Folders[0].ID {
		t.Errorf("the admin's tree: %+v", tree)
	}
	tasks := must[[]Task](t)(st.Tasks(ctx, admin, "2026-12-07", "2026-12-07"))
	if len(tasks) != 1 || tasks[0].AreaID == nil {
		t.Errorf("the admin's tasks: %+v", tasks)
	}
	if boards := must[[]Board](t)(st.Boards(ctx, admin, nil)); len(boards) != 1 {
		t.Errorf("the admin's boards: %+v", boards)
	}

	early := must[[]Vault](t)(st.Vaults(ctx, "00000000-0000-4000-8000-000000000001"))
	if len(early) != 1 || early[0].ID == admin.VaultID {
		t.Fatalf("the other account's vaults: %+v, want one of its own", early)
	}
	if tree := must[Tree](t)(st.Tree(ctx, Scope{VaultID: early[0].ID})); len(tree.Notes) != 0 {
		t.Errorf("the other account's vault has %d notes, want none", len(tree.Notes))
	}
}

// Boards made before keys get one from their names, unique in their vaults, and their cards numbers in the order they
// were made, epics and stories together.
func TestBoardsGetKeys(t *testing.T) {
	st := openTestStoreAt(t, "0021_diagram_icons")
	ctx := context.Background()
	for _, sql := range []string{
		`INSERT INTO users (id, username) VALUES ('00000000-0000-4000-8000-000000000001', 'ada')`,
		`INSERT INTO vaults (id, name) VALUES ('00000000-0000-4000-8000-0000000000e1', 'Ada')`,
		`INSERT INTO vault_members (vault_id, user_id, role) VALUES ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-000000000001', 'owner')`,
		`INSERT INTO boards (id, vault_id, owner_id, name, created_at) VALUES
			('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-000000000001', 'Website', now() - interval '2 days'),
			('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-000000000001', 'Web app', now() - interval '1 day'),
			('00000000-0000-4000-8000-0000000000d3', '00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-000000000001', 'X', now())`,
		`INSERT INTO board_columns (id, board_id, name, position, category) VALUES
			('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000d1', 'To do', 1, 'todo')`,
		`INSERT INTO stories (id, board_id, column_id, title, created_at) VALUES
			('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', 'First', now() - interval '3 hours'),
			('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', 'Third', now() - interval '1 hour')`,
		`INSERT INTO epics (id, board_id, title, color, created_at) VALUES
			('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1', 'Second', '#05696b', now() - interval '2 hours')`,
	} {
		if _, err := st.pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	sc := Scope{VaultID: "00000000-0000-4000-8000-0000000000e1", UserID: "00000000-0000-4000-8000-000000000001"}
	keys := map[string]string{}
	for _, b := range must[[]Board](t)(st.Boards(ctx, sc, nil)) {
		keys[b.Name] = b.Key
	}
	if keys["Website"] != "WEB" || keys["Web app"] != "WEB2" || keys["X"] != "BRD" {
		t.Errorf("keys = %v, want WEB, WEB2 and BRD", keys)
	}
	d := must[BoardDetail](t)(st.Board(ctx, sc, "00000000-0000-4000-8000-0000000000d1"))
	numbers := map[string]int{d.Epics[0].Title: d.Epics[0].Number}
	for _, s := range d.Stories {
		numbers[s.Title] = s.Number
	}
	if numbers["First"] != 1 || numbers["Second"] != 2 || numbers["Third"] != 3 {
		t.Errorf("numbers = %v, want First 1, Second 2, Third 3", numbers)
	}
	next := must[Story](t)(st.CreateStory(ctx, sc, d.Board.ID, NewStory{ColumnID: d.Columns[0].ID, Title: "Fourth"}))
	if next.Number != 4 {
		t.Errorf("the next story = %d, want 4", next.Number)
	}
}
