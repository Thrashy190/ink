package files

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/google/uuid"
)

var png = append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 100)...)

func TestSave(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	vault, id := uuid.NewString(), uuid.NewString()
	size, mime, err := s.Save(vault, id, bytes.NewReader(png), 1000)
	if err != nil || size != int64(len(png)) || mime != "image/png" {
		t.Fatalf("saving a PNG: %d %q %v", size, mime, err)
	}
	f, err := s.File(vault, id)
	if err != nil {
		t.Fatal(err)
	}
	f.Close()

	// Too large, another type (whatever it is called), or a path instead of an id: refused, and nothing left
	if _, _, err := s.Save(vault, uuid.NewString(), bytes.NewReader(png), 50); !errors.Is(err, ErrTooLarge) {
		t.Errorf("a file too large: %v", err)
	}
	if _, _, err := s.Save(vault, uuid.NewString(), bytes.NewReader([]byte("<svg onload=alert(1)>")), 1000); !errors.Is(err, ErrType) {
		t.Errorf("an SVG: %v", err)
	}
	if _, _, err := s.Save("../..", "etc", bytes.NewReader(png), 1000); err == nil {
		t.Error("a path was accepted as a vault")
	}
	entries, _ := os.ReadDir(filepath.Join(s.dir, "attachments", vault))
	if len(entries) != 1 {
		t.Errorf("%d files in the vault's folder, want the one saved", len(entries))
	}

	// Sweeping removes what the database no longer knows
	s.Sweep(t.Context(), func(string, string) (bool, error) { return false, nil })
	if _, err := s.File(vault, id); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("after sweeping: %v", err)
	}
}
