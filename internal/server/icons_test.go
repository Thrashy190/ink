package server

import (
	"bytes"
	"io"
	"mime/multipart"
	"net/http"
	"testing"

	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/store"
)

// uploadIcon sends an image as the web app does when someone adds an icon for diagrams.
func (k *ink) uploadIcon(c *http.Client, vaultID, name string, data []byte, out any) int {
	k.t.Helper()
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	part, _ := w.CreateFormFile("file", name)
	_, _ = part.Write(data)
	_ = w.Close()
	req, _ := http.NewRequest("POST", k.srv.URL+"/api/vaults/"+vaultID+"/icons", &body)
	req.Header.Set("Content-Type", w.FormDataContentType())
	res, err := c.Do(req)
	if err != nil {
		k.t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil {
		decodeJSON(res.Body, out)
	}
	return res.StatusCode
}

func TestDiagramIcons(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}, UploadMax: 10 << 20})
	k.addUser("ada", "correct horse battery", true)
	linus := k.addUser("linus", "a third horse battery", false)
	grace := k.addUser("grace", "another horse battery", false)
	reader := k.addUser("rita", "a reading horse battery", false)
	ada, editor, guest, readerC := k.web, newBrowser(t), newBrowser(t), newBrowser(t)
	k.login(ada, "ada", "correct horse battery")
	k.login(editor, "linus", "a third horse battery")
	k.login(guest, "grace", "another horse battery")
	k.login(readerC, "rita", "a reading horse battery")

	var team store.Vault
	k.call(ada, "POST", "/api/vaults", map[string]string{"name": "Team"}, &team)
	v := "/api/vaults/" + team.ID
	k.call(ada, "PUT", v+"/members/"+linus.ID, map[string]string{"role": "editor"}, nil)
	k.call(ada, "PUT", v+"/members/"+reader.ID, map[string]string{"role": "reader"}, nil)
	var shared store.Folder
	k.call(ada, "POST", v+"/folders", map[string]string{"name": "Shared"}, &shared)
	k.call(ada, "PUT", v+"/shares", map[string]any{"folderId": shared.ID, "userId": grace.ID, "role": "editor"}, nil)

	var ec2 store.DiagramIcon
	if code := k.uploadIcon(editor, team.ID, "../Arch_Amazon-EC2_64.png", pngBytes, &ec2); code != http.StatusCreated {
		t.Fatalf("an editor adding an icon: %d", code)
	}
	if ec2.Name != "Arch_Amazon-EC2_64" || ec2.Mime != "image/png" || ec2.CreatedBy == nil || *ec2.CreatedBy != linus.ID {
		t.Errorf("the icon: %+v", ec2)
	}
	var mine store.DiagramIcon
	k.uploadIcon(ada, team.ID, "logo.png", pngBytes, &mine)

	// Only images, small ones, and never an SVG as it is
	if code := k.uploadIcon(editor, team.ID, "x.png", []byte(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>`), nil); code != http.StatusUnsupportedMediaType {
		t.Errorf("an SVG: %d, want 415", code)
	}
	if code := k.uploadIcon(editor, team.ID, "doc.pdf", []byte("%PDF-1.4\n%âãÏÓ\n1 0 obj\n"), nil); code != http.StatusUnsupportedMediaType {
		t.Errorf("a PDF: %d, want 415", code)
	}
	if code := k.uploadIcon(editor, team.ID, "big.png", append(pngBytes, make([]byte, 2<<20)...), nil); code != http.StatusRequestEntityTooLarge {
		t.Errorf("an icon over 1 MB: %d, want 413", code)
	}

	// Readers and guests draw with them but add none; guests don't see the list
	if code := k.uploadIcon(readerC, team.ID, "r.png", pngBytes, nil); code != http.StatusForbidden {
		t.Errorf("a reader adding an icon: %d", code)
	}
	if code := k.uploadIcon(guest, team.ID, "g.png", pngBytes, nil); code != http.StatusForbidden {
		t.Errorf("a guest adding an icon: %d", code)
	}
	var list []store.DiagramIcon
	if code := k.call(readerC, "GET", v+"/icons", nil, &list); code != http.StatusOK || len(list) != 2 || list[0].ID != ec2.ID {
		t.Errorf("a reader's list: %d %+v", code, list)
	}
	if code := k.call(guest, "GET", v+"/icons", nil, nil); code != http.StatusForbidden {
		t.Errorf("a guest's list: %d", code)
	}
	res, err := guest.Get(k.srv.URL + v + "/icons/" + ec2.ID + "/file")
	if err != nil {
		t.Fatal(err)
	}
	got, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "image/png" || !bytes.Equal(got, pngBytes) || res.Header.Get("Content-Security-Policy") == "" {
		t.Errorf("a guest drawing an icon: %d %q", res.StatusCode, res.Header.Get("Content-Type"))
	}

	// Each vault's own
	var home []store.Vault
	k.call(ada, "GET", "/api/vaults", nil, &home)
	if code := k.call(ada, "GET", "/api/vaults/"+home[0].ID+"/icons/"+ec2.ID+"/file", nil, nil); code != http.StatusNotFound {
		t.Errorf("an icon through another vault: %d", code)
	}

	// Whoever added it, or an owner, deletes it
	if code := k.call(editor, "DELETE", v+"/icons/"+mine.ID, nil, nil); code != http.StatusForbidden {
		t.Errorf("an editor deleting someone else's icon: %d", code)
	}
	if code := k.call(editor, "DELETE", v+"/icons/"+ec2.ID, nil, nil); code != http.StatusNoContent {
		t.Errorf("deleting one's own icon: %d", code)
	}
	if code := k.call(ada, "DELETE", v+"/icons/"+mine.ID, nil, nil); code != http.StatusNoContent {
		t.Errorf("an owner deleting an icon: %d", code)
	}
	if code := k.call(ada, "GET", v+"/icons/"+ec2.ID+"/file", nil, nil); code != http.StatusNotFound {
		t.Errorf("a deleted icon's file: %d", code)
	}
	if ok, _ := k.st.FileExists(t.Context(), team.ID, ec2.ID); ok {
		t.Error("the sweeper still counts a deleted icon's file")
	}
}
