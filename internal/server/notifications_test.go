package server

import (
	"net/http"
	"testing"
	"time"

	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/store"
)

type notificationList struct {
	Notifications []store.Notification `json:"notifications"`
	Unread        int                  `json:"unread"`
}

// Someone @mentioned in a note they can read hears of it, once the mention has stayed a moment; someone who cannot
// read the note does not.
func TestMentions(t *testing.T) {
	mentionDelay = 100 * time.Millisecond
	t.Cleanup(func() { mentionDelay = 20 * time.Second })
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}})
	k.addUser("ada", "correct horse battery", true)
	grace := k.addUser("grace", "another horse battery", false)
	grac := k.addUser("grac", "yet another battery", false)
	k.addUser("alan", "and one more battery", false)
	ada, other, outsider := k.web, newBrowser(t), newBrowser(t)
	k.login(ada, "ada", "correct horse battery")
	k.login(other, "grace", "another horse battery")
	k.login(outsider, "alan", "and one more battery")

	var team store.Vault
	k.call(ada, "POST", "/api/vaults", map[string]string{"name": "Team"}, &team)
	for _, u := range []store.User{grace, grac} {
		if code := k.call(ada, "PUT", "/api/vaults/"+team.ID+"/members/"+u.ID, map[string]string{"role": "reader"}, nil); code != http.StatusOK {
			t.Fatal(code)
		}
	}
	var note store.Note
	k.call(ada, "POST", "/api/vaults/"+team.ID+"/notes", map[string]string{"title": "Plans", "content": "draft"}, &note)
	// "@grac" on the way to "@grace" must not reach the user called grac; alan is not in the vault
	k.call(ada, "PATCH", "/api/vaults/"+team.ID+"/notes/"+note.ID, map[string]string{"content": "ask @grac"}, nil)
	k.call(ada, "PATCH", "/api/vaults/"+team.ID+"/notes/"+note.ID, map[string]string{"content": "ask @grace and @alan, cc @ada"}, nil)

	var list notificationList
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		k.call(other, "GET", "/api/notifications", nil, &list)
		if len(list.Notifications) >= 2 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	// grace was added to the vault (one notification) and mentioned (another)
	if len(list.Notifications) != 2 || list.Unread != 2 {
		t.Fatalf("grace's notifications: %+v", list)
	}
	m := list.Notifications[0]
	if m.Kind != "mention" || m.Title != "Plans" || m.NoteID == nil || *m.NoteID != note.ID || m.Actor == nil || m.Actor.Username != "ada" || m.VaultName != "Team" {
		t.Errorf("the mention: %+v", m)
	}
	if list.Notifications[1].Kind != "member" || list.Notifications[1].Detail != "reader" {
		t.Errorf("being added: %+v", list.Notifications[1])
	}
	almost := newBrowser(t)
	k.login(almost, "grac", "yet another battery")
	for _, who := range []*http.Client{outsider, ada} {
		var l notificationList
		k.call(who, "GET", "/api/notifications", nil, &l)
		if len(l.Notifications) != 0 {
			t.Errorf("notified wrongly: %+v", l.Notifications)
		}
	}

	var l notificationList
	k.call(almost, "GET", "/api/notifications", nil, &l)
	if len(l.Notifications) != 1 || l.Notifications[0].Kind != "member" {
		t.Errorf("grac, mentioned only on the way to @grace: %+v", l.Notifications)
	}

	k.call(other, "POST", "/api/notifications/read", map[string][]string{"ids": {m.ID}}, nil)
	k.call(other, "GET", "/api/notifications", nil, &list)
	if list.Unread != 1 || list.Notifications[0].ReadAt == nil {
		t.Errorf("after reading one: %+v", list)
	}
	k.call(other, "POST", "/api/notifications/read", map[string][]string{}, nil)
	k.call(other, "GET", "/api/notifications", nil, &list)
	if list.Unread != 0 {
		t.Errorf("after reading all: %d unread", list.Unread)
	}
}
