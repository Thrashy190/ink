package live

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf16"
)

// Documents are kept as UTF-16 code units, because CodeMirror counts positions in them (JavaScript strings).

func toUnits(s string) []uint16 { return utf16.Encode([]rune(s)) }

func fromUnits(u []uint16) string { return string(utf16.Decode(u)) }

var errBadChanges = errors.New("the changes do not fit the document")

// applyChanges applies a CodeMirror ChangeSet in its JSON form (ChangeSet.toJSON) to doc and returns the new document.
// Each part is either a number, a stretch of text kept as it is, or an array [deleted, ...inserted lines]: deleted
// units are replaced by the lines joined with "\n". The parts together must cover the whole document.
func applyChanges(doc []uint16, raw json.RawMessage) ([]uint16, error) {
	var parts []json.RawMessage
	if err := json.Unmarshal(raw, &parts); err != nil {
		return nil, errBadChanges
	}
	out := make([]uint16, 0, len(doc))
	pos := 0
	for _, part := range parts {
		var keep int
		if err := json.Unmarshal(part, &keep); err == nil {
			if keep < 0 || pos+keep > len(doc) {
				return nil, errBadChanges
			}
			out = append(out, doc[pos:pos+keep]...)
			pos += keep
			continue
		}
		var replace []json.RawMessage
		if err := json.Unmarshal(part, &replace); err != nil || len(replace) == 0 {
			return nil, errBadChanges
		}
		var deleted int
		if err := json.Unmarshal(replace[0], &deleted); err != nil || deleted < 0 || pos+deleted > len(doc) {
			return nil, errBadChanges
		}
		pos += deleted
		lines := make([]string, len(replace)-1)
		for i, l := range replace[1:] {
			if err := json.Unmarshal(l, &lines[i]); err != nil {
				return nil, errBadChanges
			}
		}
		if len(lines) > 0 {
			out = append(out, toUnits(strings.Join(lines, "\n"))...)
		}
	}
	if pos != len(doc) {
		return nil, fmt.Errorf("%w: they cover %d of %d", errBadChanges, pos, len(doc))
	}
	return out, nil
}

// diffChanges is the ChangeSet, in JSON, that turns a into b with a single replacement: the shortest one between what
// the two share at the start and at the end. ok is false when they are the same.
func diffChanges(a, b []uint16) (changes json.RawMessage, ok bool) {
	start := 0
	for start < len(a) && start < len(b) && a[start] == b[start] {
		start++
	}
	endA, endB := len(a), len(b)
	for endA > start && endB > start && a[endA-1] == b[endB-1] {
		endA--
		endB--
	}
	// Never cut a character written with two units (a surrogate pair, such as most emoji) in half
	if start > 0 && utf16.IsSurrogate(rune(a[start-1])) && a[start-1] < 0xdc00 {
		start--
	}
	if endA < len(a) && utf16.IsSurrogate(rune(a[endA])) && a[endA] >= 0xdc00 {
		endA++
		endB++
	}
	if start == endA && start == endB {
		return nil, false
	}
	parts := []any{}
	if start > 0 {
		parts = append(parts, start)
	}
	replace := []any{endA - start}
	if endB > start {
		for _, line := range strings.Split(fromUnits(b[start:endB]), "\n") {
			replace = append(replace, line)
		}
	}
	parts = append(parts, replace)
	if rest := len(a) - endA; rest > 0 {
		parts = append(parts, rest)
	}
	out, _ := json.Marshal(parts)
	return out, true
}
