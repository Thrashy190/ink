// Package files keeps attachments, and the icons people upload for diagrams, on disk, never in Postgres: each in
// attachments/<vault>/<id> under the data directory. The names are ids Ink makes, never what the person called the
// file, so no request can reach a path of its choosing.
package files

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"

	"github.com/google/uuid"
)

// Allowed lists what can be attached, by the type found in the file's first bytes (not its name, nor what the browser
// says): images browsers show, and PDF. SVG is left out: it can carry scripts.
var Allowed = map[string]string{
	"image/png":       ".png",
	"image/jpeg":      ".jpg",
	"image/gif":       ".gif",
	"image/webp":      ".webp",
	"application/pdf": ".pdf",
}

var (
	ErrTooLarge = errors.New("the file is larger than this Ink accepts")
	ErrType     = errors.New("only images (PNG, JPEG, GIF, WebP) and PDF can be attached")
)

type Store struct {
	dir string
}

// Open prepares the data directory.
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(filepath.Join(dir, "attachments"), 0o750); err != nil {
		return nil, fmt.Errorf("data directory %s: %w", dir, err)
	}
	return &Store{dir: dir}, nil
}

func (s *Store) path(vault, id string) (string, error) {
	if uuid.Validate(vault) != nil || uuid.Validate(id) != nil {
		return "", errors.New("not an attachment")
	}
	return filepath.Join(s.dir, "attachments", vault, id), nil
}

// Save writes r as the attachment id of vault, up to max bytes, and returns its size and type. A file of another type
// or too large is refused, and nothing is left behind.
func (s *Store) Save(vault, id string, r io.Reader, max int64) (size int64, mime string, err error) {
	path, err := s.path(vault, id)
	if err != nil {
		return 0, "", err
	}
	head := make([]byte, 512)
	n, err := io.ReadFull(r, head)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF) {
		return 0, "", err
	}
	head = head[:n]
	mime = http.DetectContentType(head)
	if _, ok := Allowed[mime]; !ok {
		return 0, "", ErrType
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
		return 0, "", err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".upload-*")
	if err != nil {
		return 0, "", err
	}
	defer os.Remove(tmp.Name()) //nolint:errcheck // gone already once renamed
	size, err = io.Copy(tmp, io.LimitReader(io.MultiReader(bytes.NewReader(head), r), max+1))
	if err == nil && size > max {
		err = ErrTooLarge
	}
	if err == nil {
		err = tmp.Sync()
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return 0, "", err
	}
	return size, mime, os.Rename(tmp.Name(), path)
}

// File opens an attachment for reading.
func (s *Store) File(vault, id string) (*os.File, error) {
	path, err := s.path(vault, id)
	if err != nil {
		return nil, err
	}
	return os.Open(path)
}

// Remove deletes an attachment's file; one already gone is not an error.
func (s *Store) Remove(vault, id string) error {
	path, err := s.path(vault, id)
	if err != nil {
		return err
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// Sweep deletes the files whose attachment is gone from the database: deleted with its folder or its vault, which
// the database does on its own. known says whether an attachment still exists.
func (s *Store) Sweep(ctx context.Context, known func(vault, id string) (bool, error)) {
	root := filepath.Join(s.dir, "attachments")
	vaults, err := os.ReadDir(root)
	if err != nil {
		return
	}
	for _, v := range vaults {
		entries, _ := os.ReadDir(filepath.Join(root, v.Name()))
		for _, e := range entries {
			if ctx.Err() != nil {
				return
			}
			if e.IsDir() || uuid.Validate(e.Name()) != nil {
				continue
			}
			ok, err := known(v.Name(), e.Name())
			if err == nil && !ok {
				if err := s.Remove(v.Name(), e.Name()); err != nil {
					slog.Error("removing an attachment's file", "id", e.Name(), "err", err)
				}
			}
		}
		_ = os.Remove(filepath.Join(root, v.Name())) // only when empty
	}
}
