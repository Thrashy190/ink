package store

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestDiagrams(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	sc := newScope(t, st, "ada")
	cloud := must[Diagram](t)(st.CreateDiagram(ctx, sc, NewDiagram{Name: "  AWS  ", Doc: json.RawMessage(`{"nodes": [{"id": "vpc"}]}`)}))
	if cloud.Name != "AWS" || cloud.Version != 1 {
		t.Errorf("a new diagram: %+v", cloud)
	}
	if _, err := st.CreateDiagram(ctx, sc, NewDiagram{Name: "aws"}); !errors.Is(err, ErrConflict) {
		t.Errorf("a second diagram with the same name: %v", err)
	}
	for name, doc := range map[string]string{"a list": `[1]`, "not JSON": `{"nodes": `, "too big": `{"x": "` + strings.Repeat("a", MaxDiagram) + `"}`} {
		if _, err := st.CreateDiagram(ctx, sc, NewDiagram{Name: name, Doc: json.RawMessage(doc)}); !errors.Is(err, ErrInvalid) {
			t.Errorf("a drawing that is %s: %v", name, err)
		}
	}
	empty := must[Diagram](t)(st.CreateDiagram(ctx, sc, NewDiagram{Name: "Blank"}))
	if d := must[DiagramDoc](t)(st.DiagramDoc(ctx, sc, empty.ID)); string(d.Doc) != "{}" {
		t.Errorf("a diagram made without a drawing has %s", d.Doc)
	}

	// Saving from the version it was changed from; a save from an older one is a conflict and changes nothing
	saved := must[Diagram](t)(st.SaveDiagram(ctx, sc, cloud.ID, 1, json.RawMessage(`{"nodes": [{"id": "vpc"}, {"id": "db"}]}`)))
	if saved.Version != 2 {
		t.Errorf("version %d after a save, want 2", saved.Version)
	}
	if _, err := st.SaveDiagram(ctx, sc, cloud.ID, 1, json.RawMessage(`{"nodes": []}`)); !errors.Is(err, ErrConflict) {
		t.Errorf("saving over someone else's save: %v", err)
	}
	if d := must[DiagramDoc](t)(st.DiagramDoc(ctx, sc, cloud.ID)); d.Version != 2 || !strings.Contains(string(d.Doc), `"db"`) {
		t.Errorf("after the conflict: version %d, %s", d.Version, d.Doc)
	}
	if _, err := st.SaveDiagram(ctx, sc, "6f1c2a3e-8b4d-4c5e-9f60-718293a4b5c6", 1, json.RawMessage(`{}`)); !errors.Is(err, ErrNotFound) {
		t.Errorf("saving a diagram that doesn't exist: %v", err)
	}

	// Renaming rewrites the links and embeds that name it; moving puts it in a folder
	note := must[Note](t)(st.CreateNote(ctx, sc, NewNote{Title: "Infra", Content: "![[AWS]] and [[aws|the cloud]]"}))
	folder := must[Folder](t)(st.CreateFolder(ctx, sc, NewFolder{Name: "Architecture"}))
	name := "Cloud"
	renamed, changed, err := st.UpdateDiagram(ctx, sc, cloud.ID, DiagramPatch{Name: &name, Move: true, FolderID: &folder.ID})
	if err != nil || renamed.Name != "Cloud" || *renamed.FolderID != folder.ID || len(changed) != 1 {
		t.Fatalf("rename and move: %v, %+v, %d notes changed", err, renamed, len(changed))
	}
	if got := must[Note](t)(st.Note(ctx, sc, note.ID)).Content; got != "![[Cloud]] and [[Cloud|the cloud]]" {
		t.Errorf("the note reads %q", got)
	}
	if tree := must[Tree](t)(st.Tree(ctx, sc)); len(tree.Diagrams) != 2 {
		t.Errorf("the tree has %d diagrams", len(tree.Diagrams))
	}

	// Another vault doesn't reach it
	bob := newScope(t, st, "bob")
	if _, err := st.DiagramDoc(ctx, bob, cloud.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("another vault reading the diagram: %v", err)
	}
	if err := st.DeleteDiagram(ctx, bob, cloud.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("another vault deleting the diagram: %v", err)
	}
	if err := st.DeleteDiagram(ctx, sc, cloud.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DiagramDoc(ctx, sc, cloud.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("a deleted diagram: %v", err)
	}
}
