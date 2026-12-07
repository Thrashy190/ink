package server

import (
	"net/http"
	"strconv"
	"testing"

	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/store"
)

// A board or calendar in the tree is for whoever reaches its folder, and changed by whoever may edit it; one's own
// board stays one's own.
func TestPages(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}})
	k.addUser("ada", "correct horse battery", true)
	reader := k.addUser("ralph", "another horse battery", false)
	guest := k.addUser("gus", "yet another battery", false)
	ada, rb, gb := k.web, newBrowser(t), newBrowser(t)
	k.login(ada, "ada", "correct horse battery")
	k.login(rb, "ralph", "another horse battery")
	k.login(gb, "gus", "yet another battery")

	var team store.Vault
	k.call(ada, "POST", "/api/vaults", map[string]string{"name": "Team"}, &team)
	v := "/api/vaults/" + team.ID
	k.call(ada, "PUT", v+"/members/"+reader.ID, map[string]string{"role": "reader"}, nil)
	var shared, private store.Folder
	k.call(ada, "POST", v+"/folders", map[string]string{"name": "Shared"}, &shared)
	k.call(ada, "POST", v+"/folders", map[string]string{"name": "Private"}, &private)
	k.call(ada, "PUT", v+"/shares", map[string]any{"folderId": shared.ID, "userId": guest.ID, "role": "editor"}, nil)

	var page, hidden, mine store.Board
	if code := k.call(ada, "POST", v+"/boards", map[string]any{"name": "Roadmap", "place": "tree", "folderId": shared.ID}, &page); code != http.StatusCreated || page.Place != "tree" {
		t.Fatalf("a board page: %d %+v", code, page)
	}
	k.call(ada, "POST", v+"/boards", map[string]any{"name": "Secret plan", "place": "tree", "folderId": private.ID}, &hidden)
	k.call(ada, "POST", v+"/boards", map[string]any{"name": "My week"}, &mine)

	var boards []store.Board
	k.call(gb, "GET", v+"/boards", nil, &boards)
	if len(boards) != 1 || boards[0].ID != page.ID {
		t.Errorf("the guest's boards: %+v, want the page in the folder shared with them", boards)
	}
	k.call(rb, "GET", v+"/boards", nil, &boards)
	if len(boards) != 2 {
		t.Errorf("a reader's boards: %d, want both pages and none of ada's own", len(boards))
	}
	var detail store.BoardDetail
	k.call(gb, "GET", v+"/boards/"+page.ID, nil, &detail)
	cases := []struct {
		who          *http.Client
		what, method string
		path         string
		body         any
		want         int
	}{
		{gb, "a guest adding a story to the page", "POST", v + "/boards/" + page.ID + "/stories", map[string]any{"columnId": detail.Columns[0].ID, "title": "Guest's"}, http.StatusCreated},
		{gb, "a guest opening a page not shared", "GET", v + "/boards/" + hidden.ID, nil, http.StatusNotFound},
		{gb, "a guest opening ada's own board", "GET", v + "/boards/" + mine.ID, nil, http.StatusNotFound},
		{rb, "a reader reading a page", "GET", v + "/boards/" + page.ID, nil, http.StatusOK},
		{rb, "a reader adding a story", "POST", v + "/boards/" + page.ID + "/stories", map[string]any{"columnId": detail.Columns[0].ID, "title": "x"}, http.StatusForbidden},
		{rb, "a reader making a page", "POST", v + "/boards", map[string]any{"name": "Mine", "place": "tree"}, http.StatusForbidden},
		{rb, "a reader's own board", "POST", v + "/boards", map[string]any{"name": "Mine"}, http.StatusCreated},
		{gb, "a guest taking the page out of the tree", "PATCH", v + "/boards/" + page.ID, map[string]any{"place": "personal"}, http.StatusForbidden},
	}
	for _, c := range cases {
		if code := k.call(c.who, c.method, c.path, c.body, nil); code != c.want {
			t.Errorf("%s: %d, want %d", c.what, code, c.want)
		}
	}

	// What links can name: the guest, the cards of the page shared with them only
	var hiddenDetail store.BoardDetail
	k.call(ada, "GET", v+"/boards/"+hidden.ID, nil, &hiddenDetail)
	k.call(ada, "POST", v+"/boards/"+hidden.ID+"/stories", map[string]any{"columnId": hiddenDetail.Columns[0].ID, "title": "Not for gus"}, nil)
	var links store.Linkables
	k.call(gb, "GET", v+"/linkables", nil, &links)
	for _, c := range links.Cards {
		if c.BoardID != page.ID {
			t.Errorf("the guest can link %+v, of a board not shared with them", c)
		}
	}
	if len(links.Cards) != 1 {
		t.Errorf("the guest can link %d cards, want the one they added", len(links.Cards))
	}

	// A story of the page is given to someone who reaches it, who hears of it and sees it in Today
	stranger := k.addUser("zed", "a stranger's battery", false)
	today := "2026-12-07"
	var story store.Story
	k.call(ada, "POST", v+"/boards/"+page.ID+"/stories", map[string]any{"columnId": detail.Columns[0].ID, "title": "Write the guide", "dueOn": today}, &story)
	if code := k.call(ada, "PATCH", v+"/stories/"+story.ID, map[string]any{"assigneeId": guest.ID}, &story); code != http.StatusOK || story.AssigneeID == nil {
		t.Fatalf("giving the story to the guest: %d %+v", code, story)
	}
	var heard notificationList
	k.call(gb, "GET", "/api/notifications", nil, &heard)
	if len(heard.Notifications) == 0 || heard.Notifications[0].Kind != "assign" || heard.Notifications[0].Target != "story:"+page.ID+":"+story.ID {
		t.Errorf("the guest's notifications: %+v", heard.Notifications)
	}
	var due []store.DueStory
	k.call(gb, "GET", v+"/stories/today?day="+today, nil, &due)
	if len(due) != 1 || due[0].ID != story.ID {
		t.Errorf("the guest's stories in Today: %+v", due)
	}
	k.call(ada, "GET", v+"/stories/today?day="+today, nil, &due)
	if len(due) != 0 {
		t.Errorf("ada's stories in Today: %d, want none of the page's but hers", len(due))
	}
	if code := k.call(ada, "PATCH", v+"/stories/"+story.ID, map[string]any{"assigneeId": stranger.ID}, nil); code != http.StatusBadRequest {
		t.Errorf("giving the story to someone outside the vault: %d, want 400", code)
	}
	var people store.BoardDetail
	k.call(rb, "GET", v+"/boards/"+page.ID, nil, &people)
	if len(people.People) != 3 {
		t.Errorf("the people of the page: %+v, want ada, ralph and gus", people.People)
	}
	var own store.BoardDetail
	k.call(ada, "GET", v+"/boards/"+mine.ID, nil, &own)
	var mineStory store.Story
	k.call(ada, "POST", v+"/boards/"+mine.ID+"/stories", map[string]any{"columnId": own.Columns[0].ID, "title": "Groceries"}, &mineStory)
	if code := k.call(ada, "PATCH", v+"/stories/"+mineStory.ID, map[string]any{"assigneeId": reader.ID}, nil); code != http.StatusBadRequest {
		t.Errorf("giving a story of one's own board to someone: %d, want 400", code)
	}

	// A story's notes: one, by whoever reaches it, in a folder they may write in; never of what they don't reach
	tie := func(who *http.Client, title string, folder *string, kind, id string) (int, store.Note) {
		var n store.Note
		code := k.call(who, "POST", v+"/notes", map[string]any{"title": title, "folderId": folder, "tie": map[string]string{"kind": kind, "id": id}}, &n)
		return code, n
	}
	if code, n := tie(ada, "Notes of the guide", &shared.ID, "story", story.ID); code != http.StatusCreated || n.Tie == nil || n.Tie.ID != story.ID {
		t.Errorf("the story's notes: %d %+v", code, n.Tie)
	}
	if code, _ := tie(gb, "More notes", &shared.ID, "story", story.ID); code != http.StatusConflict {
		t.Errorf("a second note for the story: %d, want 409", code)
	}
	if code, _ := tie(gb, "Ada's groceries", &shared.ID, "story", mineStory.ID); code != http.StatusNotFound {
		t.Errorf("the guest's notes of ada's own story: %d, want 404", code)
	}
	var hiddenStory store.Story
	k.call(ada, "POST", v+"/boards/"+hidden.ID+"/stories", map[string]any{"columnId": hiddenDetail.Columns[0].ID, "title": "Secret"}, &hiddenStory)
	if code, _ := tie(gb, "Secret notes", &shared.ID, "story", hiddenStory.ID); code != http.StatusNotFound {
		t.Errorf("the guest's notes of a story not shared: %d, want 404", code)
	}

	// A calendar page: its events are for everyone who reaches it, beside each person's own
	var cal store.Calendar
	if code := k.call(ada, "POST", v+"/calendars", map[string]any{"name": "Team days", "color": "#4aaeaf", "folderId": shared.ID}, &cal); code != http.StatusCreated {
		t.Fatalf("a calendar page: %d", code)
	}
	var launch store.Event
	k.call(ada, "POST", v+"/events", map[string]any{"title": "Launch", "day": "2026-12-10", "calendarId": cal.ID}, &launch)
	k.call(ada, "POST", v+"/events", map[string]any{"title": "Dentist", "day": "2026-12-10"}, nil)
	for _, who := range []*http.Client{rb, gb} {
		var events []store.Event
		k.call(who, "GET", v+"/events?from=2026-12-01&to=2026-12-31", nil, &events)
		if len(events) != 1 || events[0].Title != "Launch" || events[0].CalendarID == nil {
			t.Errorf("events seen by another: %+v, want the calendar's only", events)
		}
	}
	if code := k.call(rb, "POST", v+"/events", map[string]any{"title": "x", "day": "2026-12-11", "calendarId": cal.ID}, nil); code != http.StatusForbidden {
		t.Errorf("a reader adding to the calendar: %d, want 403", code)
	}
	// Its routines: a reader changes no day of them; an editor changes one day alone, or deletes it
	var standup store.Event
	k.call(ada, "POST", v+"/events", map[string]any{"title": "Standup", "day": "2026-12-07", "repeat": "weekly:1,2,3,4,5", "calendarId": cal.ID}, &standup)
	if code := k.call(rb, "PATCH", v+"/events/"+standup.ID+"/days/2026-12-08?scope=day", map[string]any{"title": "x"}, nil); code != http.StatusForbidden {
		t.Errorf("a reader changing a day of the calendar's routine: %d, want 403", code)
	}
	if code := k.call(rb, "DELETE", v+"/events/"+standup.ID+"/days/2026-12-08?scope=day", nil, nil); code != http.StatusForbidden {
		t.Errorf("a reader deleting a day of the calendar's routine: %d, want 403", code)
	}
	var moved store.Event
	if code := k.call(ada, "PATCH", v+"/events/"+standup.ID+"/days/2026-12-08?scope=day", map[string]any{"starts": "10:00", "ends": "10:15"}, &moved); code != http.StatusOK ||
		moved.SeriesID == nil || moved.CalendarID == nil || *moved.CalendarID != cal.ID {
		t.Errorf("changing one day of the calendar's routine: %d, %+v", code, moved)
	}
	if code := k.call(ada, "DELETE", v+"/events/"+standup.ID+"/days/2026-12-09?scope=day", nil, nil); code != http.StatusNoContent {
		t.Errorf("deleting one day of the calendar's routine: %d", code)
	}
	if code := k.call(ada, "DELETE", v+"/events/"+standup.ID+"/days/2026-12-10?scope=some", nil, nil); code != http.StatusBadRequest {
		t.Errorf("no scope: %d, want 400", code)
	}

	// Diagrams: whoever reaches the folder reads them, whoever may edit it draws, and a save over a newer one conflicts
	var arch, secret store.Diagram
	if code := k.call(ada, "POST", v+"/diagrams", map[string]any{"name": "Architecture", "folderId": shared.ID}, &arch); code != http.StatusCreated {
		t.Fatalf("a diagram: %d", code)
	}
	k.call(ada, "POST", v+"/diagrams", map[string]any{"name": "Secret network", "folderId": private.ID}, &secret)
	if code := k.call(rb, "POST", v+"/diagrams", map[string]any{"name": "x"}, nil); code != http.StatusForbidden {
		t.Errorf("a reader making a diagram: %d, want 403", code)
	}
	for _, c := range []struct {
		who          *http.Client
		what, method string
		path         string
		body         any
		want         int
	}{
		{rb, "a reader reading a diagram", "GET", v + "/diagrams/" + arch.ID, nil, http.StatusOK},
		{rb, "a reader drawing", "PUT", v + "/diagrams/" + arch.ID + "/doc", map[string]any{"version": 1, "doc": map[string]any{"nodes": []any{}}}, http.StatusForbidden},
		{gb, "a guest reading a diagram not shared", "GET", v + "/diagrams/" + secret.ID, nil, http.StatusNotFound},
		{gb, "a guest drawing in a shared folder", "PUT", v + "/diagrams/" + arch.ID + "/doc", map[string]any{"version": 1, "doc": map[string]any{"nodes": []any{}}}, http.StatusOK},
		{ada, "a save over a newer version", "PUT", v + "/diagrams/" + arch.ID + "/doc", map[string]any{"version": 1, "doc": map[string]any{}}, http.StatusConflict},
		{gb, "a guest renaming a diagram not shared", "PATCH", v + "/diagrams/" + secret.ID, map[string]any{"name": "Mine"}, http.StatusNotFound},
	} {
		if code := k.call(c.who, c.method, c.path, c.body, nil); code != c.want {
			t.Errorf("%s: %d, want %d", c.what, code, c.want)
		}
	}
	// Its earlier drawings are for the vault's owners
	k.call(ada, "PUT", v+"/diagrams/"+arch.ID+"/doc", map[string]any{"version": 2, "doc": map[string]any{"shapes": []any{}}}, nil)
	if code := k.call(rb, "GET", v+"/diagrams/"+arch.ID+"/versions", nil, nil); code != http.StatusForbidden {
		t.Errorf("a reader looking at a diagram's versions: %d, want 403", code)
	}
	var versions []store.DiagramVersion
	if code := k.call(ada, "GET", v+"/diagrams/"+arch.ID+"/versions", nil, &versions); code != http.StatusOK || len(versions) != 1 {
		t.Fatalf("the owner's versions of the diagram: %d, %+v", code, versions)
	}
	if code := k.call(ada, "POST", v+"/diagrams/"+arch.ID+"/versions/"+strconv.FormatInt(versions[0].ID, 10)+"/restore", nil, nil); code != http.StatusOK {
		t.Errorf("restoring a version: %d", code)
	}

	var diagrams []store.Diagram
	k.call(gb, "GET", v+"/diagrams", nil, &diagrams)
	if len(diagrams) != 1 || diagrams[0].ID != arch.ID || diagrams[0].Version != 4 {
		t.Errorf("the guest's diagrams: %+v, want the one shared, saved twice and restored once", diagrams)
	}

	var tree treeResponse
	k.call(gb, "GET", v+"/tree", nil, &tree)
	if len(tree.Boards) != 1 || len(tree.Calendars) != 1 || len(tree.Diagrams) != 1 {
		t.Errorf("the guest's tree: %d boards, %d calendars, %d diagrams", len(tree.Boards), len(tree.Calendars), len(tree.Diagrams))
	}

	// Only who made an event takes it off the calendar, into their own
	if code := k.call(gb, "PATCH", v+"/events/"+launch.ID, map[string]any{"calendarId": nil}, nil); code != http.StatusForbidden {
		t.Errorf("the guest taking ada's event off the calendar: %d, want 403", code)
	}
	if code := k.call(ada, "PATCH", v+"/events/"+launch.ID, map[string]any{"calendarId": nil}, nil); code != http.StatusOK {
		t.Errorf("ada taking her event off the calendar: %d", code)
	}

	// Deleting a folder moves its pages to the root, where the guest no longer reaches them
	k.call(ada, "DELETE", v+"/folders/"+shared.ID, nil, nil)
	k.call(ada, "GET", v+"/tree", nil, &tree)
	for _, b := range tree.Boards {
		if b.ID == page.ID && b.FolderID != nil {
			t.Errorf("the board of a deleted folder is in %v, want the root", *b.FolderID)
		}
	}
	if len(tree.Boards) != 2 || len(tree.Calendars) != 1 {
		t.Errorf("after deleting the folder: %d boards, %d calendars, want both pages kept", len(tree.Boards), len(tree.Calendars))
	}
	if code := k.call(gb, "GET", v+"/boards/"+page.ID, nil, nil); code != http.StatusNotFound {
		t.Errorf("the guest opening the board moved to the root: %d, want 404", code)
	}
}
