package server

import (
	"archive/zip"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"path"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/Thrashy190/ink/internal/files"
	"github.com/Thrashy190/ink/internal/store"
)

// Notes in and out of Ink as Markdown files: an Obsidian vault (or any folder of .md files) imported from a zip, and
// the notes the person sees exported as one.

const (
	// importMax is the largest zip taken; importUnzipped, how much may come out of it, counted as it is read (a zip
	// can say less than it holds), of it importText at most in notes, held in memory until they are in; and
	// importEntries how many files. A small zip that unpacks into a great deal (a zip bomb) is refused.
	importMax      = 256 << 20
	importUnzipped = 1 << 30
	importText     = 128 << 20
	importEntries  = 20000
	// noteMax is the longest note taken, in bytes
	noteMax = 4 << 20
)

// skipped says whether a file of what is imported is left out: the app's own (.obsidian, .trash), hidden ones, a Mac's
// leftovers, and anything that would climb out of the folder.
func skipped(name string) bool {
	if name == "" || strings.HasPrefix(name, "/") || strings.Contains(name, "\\") {
		return true
	}
	for _, part := range strings.Split(name, "/") {
		if part == ".." || strings.HasPrefix(part, ".") || part == "__MACOSX" {
			return true
		}
	}
	return false
}

// importNotes takes a zip (multipart field "file") of Markdown notes and their images and PDFs, as an Obsidian vault
// is, into a new folder at the root named after the zip.
func (h *handlers) importNotes(c *gin.Context) {
	// Into a new folder at the root: the vault's owners' and editors', not a guest's
	if guestAccess(c) != nil {
		c.JSON(http.StatusForbidden, gin.H{"error": "only the vault's owners and editors can import notes"})
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": fmt.Sprintf("a zip to import can be up to %d MB", importMax>>20)})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": "send the zip in the field \"file\""})
		return
	}
	defer file.Close()
	zr, err := zip.NewReader(file, header.Size)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "that is not a zip file"})
		return
	}
	if len(zr.File) > importEntries {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": fmt.Sprintf("a zip to import can hold up to %d files", importEntries)})
		return
	}

	sc := scopeOf(c)
	var notes []store.ImportNote
	var attached []store.ImportFile
	var left []string
	var unzipped, text int64
	tooMuch := func() {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": fmt.Sprintf("what is in the zip comes to more than %d MB", importUnzipped>>20)})
	}
	// The files saved for attachments go if the import does not happen
	keep := false
	defer func() {
		if keep {
			return
		}
		for _, f := range attached {
			_ = h.files.Remove(sc.VaultID, f.ID)
		}
	}()
	// A zip of a folder has the folder at its top: what is inside it is what is imported
	top := commonTop(zr.File)
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		name := strings.TrimPrefix(f.Name, top)
		if skipped(name) {
			continue
		}
		// What it says it holds first, then what came out of it
		if unzipped+int64(f.UncompressedSize64) > importUnzipped {
			tooMuch()
			return
		}
		switch ext := strings.ToLower(path.Ext(name)); {
		case ext == ".md" || ext == ".markdown":
			body, err := readAtMost(f, noteMax)
			unzipped += int64(len(body))
			text += int64(len(body))
			if text > importText {
				c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": fmt.Sprintf("the notes in the zip come to more than %d MB", importText>>20)})
				return
			}
			if err != nil || !utf8.Valid(body) {
				left = append(left, name)
				continue
			}
			notes = append(notes, store.ImportNote{Path: name, Content: strings.TrimPrefix(string(body), "\ufeff")})
		case ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".gif" || ext == ".webp" || ext == ".pdf":
			r, err := f.Open()
			if err != nil {
				left = append(left, name)
				continue
			}
			id := uuid.NewString()
			size, mime, err := h.files.Save(sc.VaultID, id, r, h.uploadMax)
			r.Close()
			if err != nil {
				// Too large, or not what its name says
				left = append(left, name)
				continue
			}
			unzipped += size
			if unzipped > importUnzipped {
				_ = h.files.Remove(sc.VaultID, id)
				tooMuch()
				return
			}
			attached = append(attached, store.ImportFile{Path: name, ID: id, Mime: mime, Ext: files.Allowed[mime], Size: size})
		default:
			left = append(left, name)
		}
	}
	if len(notes) == 0 && len(attached) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "there are no Markdown notes, images or PDFs in that zip"})
		return
	}
	name := strings.TrimSuffix(path.Base(strings.ReplaceAll(header.Filename, "\\", "/")), path.Ext(header.Filename))
	res, err := h.store.Import(c.Request.Context(), sc, name, notes, attached)
	if err != nil {
		fail(c, err)
		return
	}
	keep = true
	h.treeChanged(c)
	h.record(c, store.NewActivity{Action: "folder.import", FolderID: &res.Folder.ID, Title: res.Folder.Name, Detail: fmt.Sprint(res.Notes)})
	c.JSON(http.StatusCreated, importResponse{ImportResult: res, Left: emptyIfNil(left)})
}

type importResponse struct {
	store.ImportResult
	// Left are the files of the zip not imported: of other kinds, too large, or unreadable
	Left []string `json:"left"`
}

// segment is a name as a part of a path in a zip: one part, which no tool unpacking it can read as climbing out of
// its folder. A title can hold a slash ("Q1/Q2 plan"), and a folder be named "..".
func segment(name string) string {
	name = strings.NewReplacer("/", "-", "\\", "-").Replace(strings.TrimSpace(name))
	if name == "" || name == "." || name == ".." {
		return "_" + name
	}
	return name
}

// commonTop is the folder every file of the zip is in ("My vault/"), when there is one.
func commonTop(fs []*zip.File) string {
	top := ""
	for i, f := range fs {
		first, _, found := strings.Cut(f.Name, "/")
		if !found {
			return ""
		}
		if i == 0 {
			top = first
		} else if first != top {
			return ""
		}
	}
	if top == "" {
		return ""
	}
	return top + "/"
}

func readAtMost(f *zip.File, max int64) ([]byte, error) {
	r, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer r.Close()
	b, err := io.ReadAll(io.LimitReader(r, max+1))
	if err == nil && int64(len(b)) > max {
		err = errors.New("too long")
	}
	return b, err
}

// exportNotes answers with a zip of the notes the person sees, as Markdown files in their folders, with the
// attachments beside them. What is being typed is saved first.
func (h *handlers) exportNotes(c *gin.Context) {
	ctx, sc := c.Request.Context(), scopeOf(c)
	if err := h.hub.Rename(ctx, sc.VaultID, func() ([]store.Note, error) { return nil, nil }); err != nil {
		fail(c, err)
		return
	}
	t, err := h.store.Tree(ctx, sc)
	if err != nil {
		fail(c, err)
		return
	}
	if a := guestAccess(c); a != nil {
		t = a.Filter(t)
	}
	folders := map[string]store.Folder{}
	for _, f := range t.Folders {
		folders[f.ID] = f
	}
	dir := func(id *string) string {
		var parts []string
		for seen := 0; id != nil && seen < 100; seen++ {
			f, ok := folders[*id]
			if !ok {
				break
			}
			parts = append([]string{segment(f.Name)}, parts...)
			id = f.ParentID
		}
		if len(parts) == 0 {
			return ""
		}
		return strings.Join(parts, "/") + "/"
	}

	name := strings.Map(func(r rune) rune {
		if strings.ContainsRune(`\/:*?"<>|`, r) || r < 32 {
			return -1
		}
		return r
	}, vaultOf(c).Name)
	if name == "" {
		name = "Ink"
	}
	// Written as it is made: a vault with its images can be large. A failure now can only cut the zip short.
	c.Header("Content-Type", "application/zip")
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.zip"`, name))
	c.Header("Cache-Control", "no-store")
	c.Status(http.StatusOK)
	zw := zip.NewWriter(c.Writer)
	defer zw.Close()
	now := time.Now()
	stop := func(err error) { slog.Error("exporting notes", "vault", sc.VaultID, "err", err) }
	for _, f := range t.Folders {
		if _, err := zw.CreateHeader(&zip.FileHeader{Name: dir(&f.ID), Modified: now}); err != nil {
			stop(err)
			return
		}
	}
	for _, n := range t.Notes {
		w, err := zw.CreateHeader(&zip.FileHeader{Name: dir(n.FolderID) + segment(n.Title) + ".md", Method: zip.Deflate, Modified: n.UpdatedAt})
		if err == nil {
			_, err = io.WriteString(w, n.Content)
		}
		if err != nil {
			stop(err)
			return
		}
	}
	for _, a := range t.Attachments {
		file, err := h.files.File(sc.VaultID, a.ID)
		if err != nil {
			slog.Warn("exporting an attachment whose file is missing", "id", a.ID)
			continue
		}
		w, err := zw.CreateHeader(&zip.FileHeader{Name: dir(a.FolderID) + segment(a.Name), Method: zip.Store, Modified: a.CreatedAt})
		if err == nil {
			_, err = io.Copy(w, file)
		}
		file.Close()
		if err != nil {
			stop(err)
			return
		}
	}
}
