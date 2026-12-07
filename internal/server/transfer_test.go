package server

import (
	"archive/zip"
	"bytes"
	"io"
	"mime/multipart"
	"net/http"
	"slices"
	"sort"
	"strings"
	"testing"

	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/store"
)

func zipOf(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	names := make([]string, 0, len(files))
	for n := range files {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		f, err := w.Create(n)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = io.WriteString(f, files[n])
	}
	_ = w.Close()
	return buf.Bytes()
}

func (k *ink) importZip(c *http.Client, vaultID, name string, data []byte, out any) int {
	k.t.Helper()
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	part, _ := w.CreateFormFile("file", name)
	_, _ = part.Write(data)
	_ = w.Close()
	req, _ := http.NewRequest("POST", k.srv.URL+"/api/vaults/"+vaultID+"/import", &body)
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

// An Obsidian vault comes in from a zip into a folder of its own: titles taken get " (2)" and the links follow them;
// what is not a note or an image or PDF, and what would climb out, stays out. The notes go out again as a zip.
func TestImportAndExport(t *testing.T) {
	k := startInk(t, config.Config{Auth: config.Auth{Mode: "local"}, UploadMax: 10 << 20})
	k.addUser("ada", "correct horse battery", true)
	reader := k.addUser("rita", "a reading horse battery", false)
	ada, rc := k.web, newBrowser(t)
	k.login(ada, "ada", "correct horse battery")
	k.login(rc, "rita", "a reading horse battery")
	var team store.Vault
	k.call(ada, "POST", "/api/vaults", map[string]string{"name": "Team"}, &team)
	v := "/api/vaults/" + team.ID
	k.call(ada, "PUT", v+"/members/"+reader.ID, map[string]string{"role": "reader"}, nil)
	k.call(ada, "POST", v+"/notes", map[string]string{"title": "Plan", "content": "Ink's own plan"}, nil)

	vault := zipOf(t, map[string]string{
		"My vault/Plan.md":                "\ufeffSee [[Ideas/Later]], [[Later#Why|why]] and ![[map.png]]",
		"My vault/Ideas/Later.md":         "Back to [[Plan]]",
		"My vault/Ideas/map.png":          string(pngBytes),
		"My vault/.obsidian/app.json":     "{}",
		"My vault/Board.canvas":           "{}",
		"My vault/../escape.md":           "out",
		"My vault/Daily/2026-12-07.md":    "- [ ] Water the plants 📅 2026-12-08",
		"My vault/Ideas/fake.png":         "not an image",
		"My vault/__MACOSX/._Plan.md":     "junk",
		"My vault/Ideas/Deeper/Plan 2.md": "",
	})
	if code := k.importZip(rc, team.ID, "My vault.zip", vault, nil); code != http.StatusForbidden {
		t.Errorf("a reader importing: %d, want 403", code)
	}
	var res importResponse
	if code := k.importZip(ada, team.ID, "My vault.zip", vault, &res); code != http.StatusCreated {
		t.Fatalf("importing: %d %+v", code, res)
	}
	if res.Folder.Name != "My vault" || res.Notes != 4 || res.Attachments != 1 {
		t.Errorf("imported %+v", res.ImportResult)
	}
	if len(res.Renamed) != 1 || res.Renamed[0].To != "Plan (2)" {
		t.Errorf("renamed %+v, want Plan to Plan (2)", res.Renamed)
	}
	slices.Sort(res.Left)
	if want := []string{"Board.canvas", "Ideas/fake.png"}; !slices.Equal(res.Left, want) {
		t.Errorf("left out %v, want %v", res.Left, want)
	}

	var tree treeResponse
	k.call(ada, "GET", v+"/tree", nil, &tree)
	content := map[string]string{}
	for _, n := range tree.Notes {
		content[n.Title] = n.Content
	}
	if got := content["Plan (2)"]; got != "See [[Later]], [[Later#Why|why]] and ![[map.png]]" {
		t.Errorf("the imported plan reads %q", got)
	}
	if got := content["Later"]; got != "Back to [[Plan (2)]]" {
		t.Errorf("the imported note links %q, want its own plan", got)
	}
	if content["Plan"] != "Ink's own plan" {
		t.Error("the vault's own Plan changed")
	}

	// Out again: every note the person sees, in its folders, with the image
	req, _ := http.NewRequest("GET", k.srv.URL+v+"/export", nil)
	out, err := rc.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := io.ReadAll(out.Body)
	out.Body.Close()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("the export is not a zip: %v", err)
	}
	var names []string
	for _, f := range zr.File {
		if !strings.HasSuffix(f.Name, "/") {
			names = append(names, f.Name)
		}
	}
	slices.Sort(names)
	want := []string{"My vault/Daily/2026-12-07.md", "My vault/Ideas/Deeper/Plan 2.md", "My vault/Ideas/Later.md", "My vault/Ideas/map.png", "My vault/Plan (2).md", "Plan.md"}
	if !slices.Equal(names, want) {
		t.Errorf("exported %v\nwant %v", names, want)
	}
}

// What a title or a folder's name holds never makes a path that climbs out of the export's folder when unpacked.
func TestExportPathsStayInside(t *testing.T) {
	for name, want := range map[string]string{"Q1/Q2 plan": "Q1-Q2 plan", "..": "_..", ".": "_.", "a\\..\\b": "a-..-b", " ": "_", "Plan": "Plan"} {
		if got := segment(name); got != want {
			t.Errorf("segment(%q) = %q, want %q", name, got, want)
		}
	}
}
