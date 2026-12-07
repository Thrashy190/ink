package markdown

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func targets(links []WikiLink) []string {
	out := make([]string, 0, len(links))
	for _, l := range links {
		out = append(out, l.Target)
	}
	return out
}

func TestWikiLinks(t *testing.T) {
	tests := []struct {
		name    string
		content string
		want    []string
	}{
		{"plain", "See [[Alpha]] and [[Beta]].", []string{"Alpha", "Beta"}},
		{"alias and heading", "[[Alpha#Intro|the intro]]", []string{"Alpha"}},
		{"inline code is ignored", "`[[Hidden]]` but [[Shown]]", []string{"Shown"}},
		{"fenced code is ignored", "```\n[[Hidden]]\n```\n[[Shown]]", []string{"Shown"}},
		{"tilde fence", "~~~md\n[[Hidden]]\n~~~\n[[Shown]]", []string{"Shown"}},
		{"unclosed fence hides the rest", "```\n[[Hidden]]", []string{}},
		{"self heading link has no target", "[[#Heading]]", []string{}},
		{"no line breaks inside", "[[Al\npha]]", []string{}},
		{"multibyte text keeps offsets", "Ñandú `código` [[Canción]]", []string{"Canción"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := targets(WikiLinks(tt.content)); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("WikiLinks(%q) = %v, want %v", tt.content, got, tt.want)
			}
		})
	}
}

func TestWikiLinkOffsets(t *testing.T) {
	content := "Ñandú `x` [[Canción|alias]] end"
	links := WikiLinks(content)
	if len(links) != 1 {
		t.Fatalf("got %d links, want 1", len(links))
	}
	if got := content[links[0].Start:links[0].End]; got != "[[Canción|alias]]" {
		t.Errorf("offsets point at %q", got)
	}
}

func TestRenameLinks(t *testing.T) {
	tests := []struct {
		name, content, want string
	}{
		{"simple", "Go to [[Old]].", "Go to [[New]]."},
		{"case insensitive", "[[old]] and [[OLD]]", "[[New]] and [[New]]"},
		{"keeps heading and alias", "[[Old#Part two|read this]]", "[[New#Part two|read this]]"},
		{"leaves other links", "[[Older]] [[Old]]", "[[Older]] [[New]]"},
		{"leaves code alone", "`[[Old]]` [[Old]]", "`[[Old]]` [[New]]"},
		{"no links", "nothing here", "nothing here"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := RenameLinks(tt.content, "Old", "New"); got != tt.want {
				t.Errorf("RenameLinks(%q) = %q, want %q", tt.content, got, tt.want)
			}
		})
	}
}

func TestCleanTitle(t *testing.T) {
	tests := map[string]string{
		"  Hello   world ": "Hello world",
		"A [[b]] | #c ^d":  "A b c d",
		"line\nbreak":      "line break",
		"":                 "",
	}
	for in, want := range tests {
		if got := CleanTitle(in); got != want {
			t.Errorf("CleanTitle(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestCleanFolderName(t *testing.T) {
	if got := CleanFolderName(" a/b\\c "); got != "abc" {
		t.Errorf("CleanFolderName = %q", got)
	}
}

func TestMentions(t *testing.T) {
	got := Mentions("Hi @ana and @Grace.\n(@bob) mail ana@example.com `@code` @ana again\n```\n@fenced\n```\n@x")
	want := []string{"ana", "grace", "bob", "x"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("Mentions = %v, want %v", got, want)
	}
}

func TestCardKey(t *testing.T) {
	for target, want := range map[string]string{"WEB-12": "WEB 12", "web-3": "WEB 3", " APP2-1 ": "APP2 1", "W-1": "", "WEB-": "", "WEB-1a": "", "2WEB-1": "", "TOOLONG-1": ""} {
		key, n, ok := CardKey(target)
		got := ""
		if ok {
			got = fmt.Sprintf("%s %d", key, n)
		}
		if got != want {
			t.Errorf("CardKey(%q) = %q, want %q", target, got, want)
		}
	}
}

func TestRenameKeyLinks(t *testing.T) {
	in := "See [[WEB-12]], [[web-3#Why|the why]] and ![[WEB-7]], not [[WEBSITE-1]], `[[WEB-1]]` or [[WEB-9]], a note's."
	got := RenameKeyLinks(in, "WEB", "APP", func(target string) bool { return target == "WEB-9" })
	want := "See [[APP-12]], [[APP-3#Why|the why]] and ![[APP-7]], not [[WEBSITE-1]], `[[WEB-1]]` or [[WEB-9]], a note's."
	if got != want {
		t.Errorf("got  %q\nwant %q", got, want)
	}
	if same := "Nothing of [[OTHER-1]]"; RenameKeyLinks(same, "WEB", "APP", nil) != same {
		t.Error("changed a note with no links to the board's cards")
	}
}
