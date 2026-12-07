// Package markdown holds the little Markdown knowledge the API needs: finding [[wikilinks]]
// outside code, rewriting them when a note is renamed, and cleaning up titles and folder names.
package markdown

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

var (
	wikiLinkRe   = regexp.MustCompile(`\[\[([^\[\]\n]+)\]\]`)
	inlineCodeRe = regexp.MustCompile("`[^`\n]*`")
	fenceRe      = regexp.MustCompile("^ {0,3}(`{3,}|~{3,})(.*)$")
)

// WikiLink is a [[target#heading|alias]] link found in a note. Start and End are byte offsets.
type WikiLink struct {
	Target  string
	Heading string
	Alias   string
	Start   int
	End     int
}

// MaskCode replaces fenced code blocks and inline code spans with spaces. Byte offsets in the
// result match the original, so matches found in the masked text can be applied to the original.
func MaskCode(content string) string {
	var b strings.Builder
	b.Grow(len(content))
	inFence := false
	fence := ""
	for _, line := range strings.SplitAfter(content, "\n") {
		body := strings.TrimSuffix(line, "\n")
		m := fenceRe.FindStringSubmatch(body)
		// A backtick fence's info string can't contain backticks: "```a```" is inline code.
		if m != nil && m[1][0] == '`' && strings.Contains(m[2], "`") {
			m = nil
		}
		switch {
		case !inFence && m != nil:
			inFence, fence = true, m[1]
			b.WriteString(blank(line))
		case inFence:
			if m != nil && m[1][0] == fence[0] && len(m[1]) >= len(fence) && strings.TrimSpace(m[2]) == "" {
				inFence = false
			}
			b.WriteString(blank(line))
		default:
			b.WriteString(inlineCodeRe.ReplaceAllStringFunc(line, blank))
		}
	}
	return b.String()
}

func blank(s string) string {
	out := []byte(s)
	for i, c := range out {
		if c != '\n' {
			out[i] = ' '
		}
	}
	return string(out)
}

// ParseWikiLinkInner splits the text between [[ and ]] into its target, heading and alias.
func ParseWikiLinkInner(inner string) (target, heading, alias string) {
	ref := inner
	if pipe := strings.IndexByte(inner, '|'); pipe >= 0 {
		ref, alias = inner[:pipe], strings.TrimSpace(inner[pipe+1:])
	}
	target = ref
	if hash := strings.IndexByte(ref, '#'); hash >= 0 {
		target, heading = ref[:hash], strings.TrimSpace(ref[hash+1:])
	}
	return strings.TrimSpace(target), heading, alias
}

// WikiLinks returns every wikilink in content that isn't inside code.
func WikiLinks(content string) []WikiLink {
	masked := MaskCode(content)
	var links []WikiLink
	for _, m := range wikiLinkRe.FindAllStringSubmatchIndex(masked, -1) {
		target, heading, alias := ParseWikiLinkInner(masked[m[2]:m[3]])
		if target == "" {
			continue
		}
		links = append(links, WikiLink{Target: target, Heading: heading, Alias: alias, Start: m[0], End: m[1]})
	}
	return links
}

// TitleKey is how titles are compared: links resolve case-insensitively, like the unique index on notes.
func TitleKey(s string) string {
	return strings.ToLower(strings.TrimSpace(s))
}

// RenameLinks points every link to oldTitle at newTitle, keeping headings and aliases.
// It returns content unchanged when nothing links to oldTitle.
func RenameLinks(content, oldTitle, newTitle string) string {
	key := TitleKey(oldTitle)
	var b strings.Builder
	last, changed := 0, false
	for _, l := range WikiLinks(content) {
		if TitleKey(l.Target) != key {
			continue
		}
		changed = true
		b.WriteString(content[last:l.Start])
		b.WriteString("[[")
		b.WriteString(newTitle)
		if l.Heading != "" {
			b.WriteString("#" + l.Heading)
		}
		if l.Alias != "" {
			b.WriteString("|" + l.Alias)
		}
		b.WriteString("]]")
		last = l.End
	}
	if !changed {
		return content
	}
	b.WriteString(content[last:])
	return b.String()
}

const (
	maxTitleLen      = 200
	maxFolderNameLen = 100
)

var titleForbidden = strings.NewReplacer("[", "", "]", "", "|", "", "#", "", "^", "")

// CleanTitle removes the characters that would break a [[link]] to the note and collapses whitespace.
// The web app applies the same rules, so a title never changes after it is saved.
func CleanTitle(s string) string {
	return truncate(strings.Join(strings.Fields(titleForbidden.Replace(s)), " "), maxTitleLen)
}

var folderForbidden = strings.NewReplacer("/", "", "\\", "")

// CleanFolderName removes path separators and collapses whitespace.
func CleanFolderName(s string) string {
	return truncate(strings.Join(strings.Fields(folderForbidden.Replace(s)), " "), maxFolderNameLen)
}

func truncate(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	return strings.TrimSpace(string([]rune(s)[:max]))
}

// mentionRe finds @username after the start of a line, a space or "(": not in an email address. A username has the
// shape the users table allows; one ending in a dot ("@ana.") leaves the dot out.
var mentionRe = regexp.MustCompile(`(?i)(?:^|[\s(])@([a-z0-9](?:[a-z0-9._-]{0,38}[a-z0-9])?)`)

// Mentions lists the usernames @mentioned in content outside code, in lower case, once each.
func Mentions(content string) []string {
	seen := map[string]bool{}
	var names []string
	for _, m := range mentionRe.FindAllStringSubmatch(MaskCode(content), -1) {
		name := strings.ToLower(m[1])
		if !seen[name] {
			seen[name] = true
			names = append(names, name)
		}
	}
	return names
}
