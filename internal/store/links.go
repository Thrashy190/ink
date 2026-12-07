package store

import (
	"context"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/Thrashy190/ink/internal/markdown"
)

// What [[links]] in notes can name besides notes, attachments and pages: the cards of boards, by their keys (WEB-12),
// and events, by their titles and days ("Team sync 2026-12-08"; a routine by its title alone). The browser finds them
// in what Linkables lists, after notes, attachments and pages: a note named WEB-12 wins.

// CardRef is a story, task, bug or epic as a link names it.
type CardRef struct {
	ID      string `json:"id"`
	BoardID string `json:"boardId"`
	// Key is the board's key and the card's number: WEB-12
	Key   string `json:"key"`
	Title string `json:"title"`
	// Kind is "story", "task", "bug" or "epic"
	Kind string `json:"kind"`
	// Done is a story in a done column
	Done bool `json:"done"`
}

// EventRef is an event as a link names it, with what a routine needs to say whether it happens on a day.
type EventRef struct {
	ID         string   `json:"id"`
	Title      string   `json:"title"`
	Day        string   `json:"day"`
	LastDay    *string  `json:"lastDay"`
	Repeat     string   `json:"repeat"`
	Until      *string  `json:"until"`
	Skips      []string `json:"skips"`
	SeriesID   *string  `json:"seriesId"`
	SeriesDay  *string  `json:"seriesDay"`
	CalendarID *string  `json:"calendarId"`
}

type Linkables struct {
	Cards  []CardRef  `json:"cards"`
	Events []EventRef `json:"events"`
}

// Linkables lists the cards and events the member reaches in the vault: those of their own boards and calendar, and
// of the pages of the tree (folders not nil, for a guest: those in the folders given), as Boards and Events do.
func (s *Store) Linkables(ctx context.Context, sc Scope, folders *[]string) (Linkables, error) {
	l := Linkables{Cards: []CardRef{}, Events: []EventRef{}}
	rows, err := s.pool.Query(ctx, `WITH b AS (
			SELECT id, key FROM boards WHERE vault_id = $1
			  AND ((place = 'personal' AND owner_id = $2) OR (place = 'tree' AND ($3::uuid[] IS NULL OR folder_id = ANY($3::uuid[])))))
		SELECT s.id::text, s.board_id::text, b.key || '-' || s.number, s.title, s.kind, c.category = 'done'
		FROM stories s JOIN b ON b.id = s.board_id JOIN board_columns c ON c.id = s.column_id
		UNION ALL
		SELECT e.id::text, e.board_id::text, b.key || '-' || e.number, e.title, 'epic', false FROM epics e JOIN b ON b.id = e.board_id`,
		sc.VaultID, sc.UserID, folders)
	if err != nil {
		return l, err
	}
	if l.Cards, err = pgx.CollectRows(rows, pgx.RowToStructByPos[CardRef]); err != nil {
		return l, err
	}
	rows, err = s.pool.Query(ctx, `SELECT id::text, title, day::text, last_day::text, repeat, until::text, skips::text[], series_id::text,
			series_day::text, calendar_id::text
		FROM events WHERE vault_id = $1
		  AND ((calendar_id IS NULL AND owner_id = $2)
		    OR calendar_id IN (SELECT c.id FROM calendars c WHERE c.vault_id = $1 AND ($3::uuid[] IS NULL OR c.folder_id = ANY($3::uuid[]))))
		ORDER BY day, lower(title)`, sc.VaultID, sc.UserID, folders)
	if err != nil {
		return l, err
	}
	l.Events, err = pgx.CollectRows(rows, pgx.RowToStructByPos[EventRef])
	return l, err
}

// rewriteNotes gives the notes of the vault whose text holds needle (in any case) the text rewrite makes of it, and
// returns those it changed, but renamedID's (a note renamed has its own copy).
func rewriteNotes(ctx context.Context, tx pgx.Tx, sc Scope, needle, renamedID string, rewrite func(string) string) ([]Note, error) {
	rows, err := tx.Query(ctx,
		`SELECT `+noteColumns+` FROM notes WHERE vault_id = $2 AND strpos(lower(content), lower($1)) > 0 FOR UPDATE`, needle, sc.VaultID)
	if err != nil {
		return nil, err
	}
	candidates, err := pgx.CollectRows(rows, collectNote)
	if err != nil {
		return nil, err
	}
	changed := []Note{}
	for _, n := range candidates {
		content := rewrite(n.Content)
		if content == n.Content {
			continue
		}
		updated, err := scanNote(tx.QueryRow(ctx,
			`UPDATE notes SET content = $2, updated_at = now() WHERE id = $1 RETURNING `+noteColumns, n.ID, content))
		if err != nil {
			return nil, err
		}
		if n.ID != renamedID {
			changed = append(changed, updated)
		}
	}
	return changed, nil
}

// namesTaken says which of the names that match pattern (a Postgres regular expression, in any case) a note, an
// attachment or a page of the tree answers to, in lower case: a link with one of those names was theirs.
func namesTaken(ctx context.Context, tx pgx.Tx, sc Scope, pattern string) (map[string]bool, error) {
	rows, err := tx.Query(ctx, `SELECT lower(title) FROM notes WHERE vault_id = $1 AND title ~* $2
		UNION SELECT lower(name) FROM attachments WHERE vault_id = $1 AND name ~* $2
		UNION SELECT lower(name) FROM boards WHERE vault_id = $1 AND place = 'tree' AND name ~* $2
		UNION SELECT lower(name) FROM calendars WHERE vault_id = $1 AND name ~* $2
		UNION SELECT lower(name) FROM diagrams WHERE vault_id = $1 AND name ~* $2`, sc.VaultID, pattern)
	if err != nil {
		return nil, err
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	taken := make(map[string]bool, len(names))
	for _, n := range names {
		taken[n] = true
	}
	return taken, err
}

// rewriteKeyLinks points the links to a board's cards at its new key: [[WEB-12]] becomes [[APP-12]], but where a note,
// an attachment or a page answers to the old name.
func rewriteKeyLinks(ctx context.Context, tx pgx.Tx, sc Scope, oldKey, newKey string) ([]Note, error) {
	// Keys are letters and digits: nothing in them means anything to a regular expression
	taken, err := namesTaken(ctx, tx, sc, "^"+oldKey+"-[0-9]+$")
	if err != nil {
		return nil, err
	}
	keep := func(target string) bool { return taken[markdown.TitleKey(target)] }
	return rewriteNotes(ctx, tx, sc, oldKey+"-", "", func(content string) string {
		return markdown.RenameKeyLinks(content, oldKey, newKey, keep)
	})
}

// EventName is how a link names an event on a day: its title and the day, "Team sync 2026-12-08".
func EventName(title, day string) string { return title + " " + day }

// rewriteEventLinks points the links to an event at it once its title or day changed: [[Old title 2026-12-08]] at
// [[New title 2026-12-09]]; for a routine renamed, [[Old title]] and each [[Old title <day>]] at its new title. A link
// another event, a note, an attachment or a page answers to stays: it was theirs.
func rewriteEventLinks(ctx context.Context, tx pgx.Tx, sc Scope, old, e Event) ([]Note, error) {
	if old.Title == e.Title && (old.Day == e.Day || old.Repeat != "") {
		return nil, nil
	}
	// Another event of the member's with the old title: on that day, for a one-off; any, for a routine
	var others bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM events WHERE vault_id = $1 AND id <> $2 AND lower(title) = lower($3)
			AND (series_id IS NULL OR series_id <> $2) AND ($4 = '' OR day = $5::date OR repeat <> ''))`,
		sc.VaultID, old.ID, old.Title, old.Repeat, old.Day).Scan(&others); err != nil || others {
		return nil, err
	}
	quoted := regexpQuote(old.Title)
	if old.Repeat == "" {
		taken, err := namesTaken(ctx, tx, sc, "^"+quoted+" "+old.Day+"$")
		if err != nil || len(taken) > 0 {
			return nil, err
		}
		from, to := markdown.TitleKey(EventName(old.Title, old.Day)), EventName(e.Title, e.Day)
		return rewriteNotes(ctx, tx, sc, old.Title, "", func(content string) string {
			return markdown.RewriteLinks(content, func(target string) (string, bool) { return to, markdown.TitleKey(target) == from })
		})
	}
	taken, err := namesTaken(ctx, tx, sc, "^"+quoted+"( [0-9]{4}-[0-9]{2}-[0-9]{2})?$")
	if err != nil {
		return nil, err
	}
	title := markdown.TitleKey(old.Title)
	return rewriteNotes(ctx, tx, sc, old.Title, "", func(content string) string {
		return markdown.RewriteLinks(content, func(target string) (string, bool) {
			key := markdown.TitleKey(target)
			if taken[key] {
				return "", false
			}
			if key == title {
				return e.Title, true
			}
			if day, ok := strings.CutPrefix(key, title+" "); ok && validDay(day) == nil {
				return EventName(e.Title, day), true
			}
			return "", false
		})
	})
}

// regexpQuote is s with what Postgres's regular expressions read as special escaped.
func regexpQuote(s string) string {
	var b strings.Builder
	for _, r := range s {
		if strings.ContainsRune(`\.^$|?*+()[]{}`, r) {
			b.WriteByte('\\')
		}
		b.WriteRune(r)
	}
	return b.String()
}
