package store

import (
	"context"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// Snippets mark matches with these two private-use characters, which never appear in normal text.
// The web app turns them into highlights, so no HTML travels in the response.
const (
	MarkStart = ""
	MarkEnd   = ""
)

type SearchHit struct {
	ID       string  `json:"id"`
	Title    string  `json:"title"`
	FolderID *string `json:"folderId"`
	Snippet  string  `json:"snippet"`
}

var headlineOptions = "StartSel=" + MarkStart + ", StopSel=" + MarkEnd +
	`, MaxWords=24, MinWords=10, MaxFragments=2, FragmentDelimiter=" … "`

// Search looks for query in titles and content. Full-text search ranks the results; a substring
// match catches what it splits apart, such as "#tags" or code.
func (s *Store) Search(ctx context.Context, sc Scope, query string, limit int) ([]SearchHit, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return []SearchHit{}, nil
	}
	rows, err := s.pool.Query(ctx, `
		WITH q AS (SELECT CASE WHEN $1 = '' THEN NULL ELSE to_tsquery('simple', $1) END AS query)
		SELECT n.id::text, n.title, n.folder_id::text, n.content,
		       COALESCE(ts_headline('simple', n.content, q.query, $3), '')
		FROM notes n, q
		WHERE n.vault_id = $5 AND ((q.query IS NOT NULL AND n.search @@ q.query) OR n.title ILIKE $2 OR n.content ILIKE $2)
		ORDER BY (n.title ILIKE $2) DESC, COALESCE(ts_rank(n.search, q.query), 0) DESC, n.updated_at DESC
		LIMIT $4`,
		prefixQuery(query), "%"+escapeLike(query)+"%", headlineOptions, limit, sc.VaultID)
	if err != nil {
		return nil, err
	}
	hits, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (SearchHit, error) {
		var h SearchHit
		var content, headline string
		if err := row.Scan(&h.ID, &h.Title, &h.FolderID, &content, &headline); err != nil {
			return h, err
		}
		h.Snippet = oneLine(headline)
		if !strings.Contains(headline, MarkStart) {
			h.Snippet = substringSnippet(content, query)
		}
		return h, nil
	})
	if hits == nil {
		hits = []SearchHit{}
	}
	return hits, err
}

// prefixQuery turns "foo ba" into "foo:* & ba:*", so results show up while a word is still being typed.
// Only letters and digits are kept, so the result is always valid tsquery syntax.
func prefixQuery(query string) string {
	words := strings.FieldsFunc(strings.ToLower(query), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
	for i, w := range words {
		words[i] = w + ":*"
	}
	return strings.Join(words, " & ")
}

var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

func escapeLike(s string) string { return likeEscaper.Replace(s) }

// substringSnippet cuts a piece of content around the first case-insensitive match of query.
// Without a match it returns the start of the note.
func substringSnippet(content, query string) string {
	const before, after = 60, 120
	loc := regexp.MustCompile(`(?i)` + regexp.QuoteMeta(query)).FindStringIndex(content)
	if loc == nil {
		return oneLine(clip(content, 0, min(len(content), after+before)))
	}
	start := max(0, loc[0]-before)
	end := min(len(content), loc[1]+after)
	snippet := clip(content, start, loc[0]) + MarkStart + content[loc[0]:loc[1]] + MarkEnd + clip(content, loc[1], end)
	if start > 0 {
		snippet = "…" + snippet
	}
	if end < len(content) {
		snippet += "…"
	}
	return oneLine(snippet)
}

// clip returns s[from:to], moving both ends inward to rune boundaries.
func clip(s string, from, to int) string {
	for from < to && !utf8.RuneStart(s[from]) {
		from++
	}
	for to < len(s) && to > from && !utf8.RuneStart(s[to]) {
		to--
	}
	return s[from:to]
}

func oneLine(s string) string { return strings.Join(strings.Fields(s), " ") }
