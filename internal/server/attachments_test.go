package server

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"testing"

	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/store"
)

var pngBytes = append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 64)...)

// upload sends a file as the web app does, into folder ("" for the root).
func (k *ink) upload(c *http.Client, vaultID, folder, name string, data []byte, out any) int {
	k.t.Helper()
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	if folder != "" {
		_ = w.WriteField("folderId", folder)
	}
	part, _ := w.CreateFormFile("file", name)
	_, _ = part.Write(data)
	_ = w.Close()
	req, _ := http.NewRequest("POST", k.srv.URL+"/api/vaults/"+vaultID+"/attachments", &body)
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

func TestAttachments(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}, UploadMax: 1 << 10})
	k.addUser("ada", "correct horse battery", true)
	grace := k.addUser("grace", "another horse battery", false)
	ada, guest := k.web, newBrowser(t)
	k.login(ada, "ada", "correct horse battery")
	k.login(guest, "grace", "another horse battery")

	var vaults []store.Vault
	k.call(ada, "GET", "/api/vaults", nil, &vaults)
	v := vaults[0].ID
	var shared, private store.Folder
	k.call(ada, "POST", "/api/vaults/"+v+"/folders", map[string]string{"name": "Shared"}, &shared)
	k.call(ada, "POST", "/api/vaults/"+v+"/folders", map[string]string{"name": "Private"}, &private)

	// The vault's settings come back whole: attachments, templates and daily notes, and the largest upload
	k.call(ada, "PUT", "/api/vaults/"+v+"/settings", map[string]any{
		"attachments": map[string]any{"where": "root"},
		"templates":   []map[string]string{{"folderId": shared.ID, "content": "## Agenda"}},
		"daily":       map[string]string{"folder": "Journal", "format": "D MMMM YYYY"},
	}, nil)
	var settings struct {
		store.VaultSettings
		UploadMaxMB int `json:"uploadMaxMB"`
	}
	k.call(ada, "GET", "/api/vaults/"+v+"/settings", nil, &settings)
	if len(settings.Templates) != 1 || settings.Daily.Folder != "Journal" || settings.Attachments.Where != "root" || settings.UploadMaxMB != 0 {
		t.Errorf("the vault's settings read back: %+v", settings)
	}

	var photo store.Attachment
	if code := k.upload(ada, v, private.ID, "../../etc/photo.PNG", pngBytes, &photo); code != http.StatusCreated {
		t.Fatalf("uploading a PNG: %d", code)
	}
	if photo.Name != "photo.png" || photo.Mime != "image/png" || photo.FolderID == nil || *photo.FolderID != private.ID {
		t.Errorf("the attachment: %+v", photo)
	}
	var again store.Attachment
	k.upload(ada, v, "", "photo.png", pngBytes, &again)
	if again.Name != "photo 2.png" {
		t.Errorf("a second photo.png is called %q", again.Name)
	}
	if code := k.upload(ada, v, "", "nice.png", []byte(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>`), nil); code != http.StatusUnsupportedMediaType {
		t.Errorf("an SVG called .png: %d, want 415", code)
	}
	if code := k.upload(ada, v, "", "big.png", append(pngBytes, make([]byte, 2<<10)...), nil); code != http.StatusRequestEntityTooLarge {
		t.Errorf("a file over INK_UPLOAD_MAX_MB: %d, want 413", code)
	}

	res, err := ada.Get(k.srv.URL + "/api/vaults/" + v + "/attachments/" + photo.ID + "/file")
	if err != nil {
		t.Fatal(err)
	}
	got, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "image/png" || !bytes.Equal(got, pngBytes) || res.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("serving it: %d %q, %d bytes", res.StatusCode, res.Header.Get("Content-Type"), len(got))
	}

	// A guest with another folder shared reaches neither the file nor the attachment
	k.call(ada, "PUT", "/api/vaults/"+v+"/shares", map[string]any{"folderId": shared.ID, "userId": grace.ID, "role": "editor"}, nil)
	res, _ = guest.Get(k.srv.URL + "/api/vaults/" + v + "/attachments/" + photo.ID + "/file")
	res.Body.Close()
	if res.StatusCode != http.StatusNotFound {
		t.Errorf("a guest fetching a file not shared: %d, want 404", res.StatusCode)
	}
	if code := k.upload(guest, v, private.ID, "mine.png", pngBytes, nil); code != http.StatusForbidden {
		t.Errorf("a guest uploading into a folder not shared: %d", code)
	}
	if code := k.upload(guest, v, shared.ID, "mine.png", pngBytes, nil); code != http.StatusCreated {
		t.Errorf("a guest uploading into the folder shared to edit: %d", code)
	}

	// Renaming rewrites the embeds that name it
	var note store.Note
	k.call(ada, "POST", "/api/vaults/"+v+"/notes", map[string]string{"title": "Trip", "content": "Look: ![[photo.png]]"}, &note)
	if code := k.call(ada, "PATCH", "/api/vaults/"+v+"/attachments/"+photo.ID, map[string]string{"name": "beach"}, nil); code != http.StatusOK {
		t.Fatalf("rename: %d", code)
	}
	if n, _ := k.st.Note(t.Context(), store.Scope{VaultID: v}, note.ID); n.Content != "Look: ![[beach.png]]" {
		t.Errorf("after renaming, the note says %q", n.Content)
	}

	if code := k.call(ada, "DELETE", "/api/vaults/"+v+"/attachments/"+photo.ID, nil, nil); code != http.StatusNoContent {
		t.Errorf("delete: %d", code)
	}
	res, _ = ada.Get(k.srv.URL + "/api/vaults/" + v + "/attachments/" + photo.ID + "/file")
	res.Body.Close()
	if res.StatusCode != http.StatusNotFound {
		t.Errorf("a deleted attachment's file: %d", res.StatusCode)
	}
}

func decodeJSON(r io.Reader, out any) { _ = json.NewDecoder(r).Decode(out) }
