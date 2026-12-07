package live

import (
	"encoding/json"
	"testing"
)

func TestApplyChanges(t *testing.T) {
	cases := []struct {
		doc, changes, want string
	}{
		{"hello world", `[6,[5,"there"]]`, "hello there"},
		{"", `[[0,"one","two"]]`, "one\ntwo"},
		{"a\nb", `[1,[1],1]`, "ab"},
		// Positions count UTF-16 units, as in JavaScript: the emoji is two
		{"😀x", `[2,[1,"y"]]`, "😀y"},
		{"ñandú", `[[1,"N"],4]`, "Nandú"},
	}
	for _, c := range cases {
		got, err := applyChanges(toUnits(c.doc), json.RawMessage(c.changes))
		if err != nil || fromUnits(got) != c.want {
			t.Errorf("%q with %s = %q (%v), want %q", c.doc, c.changes, fromUnits(got), err, c.want)
		}
	}
	for _, bad := range []string{`[3]`, `[20]`, `[[20]]`, `{"x":1}`, `[[1,2]]`, `[-1,12]`, `[[]]`} {
		if _, err := applyChanges(toUnits("hello world"), json.RawMessage(bad)); err == nil {
			t.Errorf("%s was accepted", bad)
		}
	}
}

func TestDiffChanges(t *testing.T) {
	pairs := [][2]string{
		{"See [[Alpha]] here", "See [[Gamma]] here"},
		{"", "new"},
		{"gone", ""},
		{"a😀b", "a😁b"},
		{"line one\nline two", "line one\nline 2\nline three"},
	}
	for _, p := range pairs {
		changes, ok := diffChanges(toUnits(p[0]), toUnits(p[1]))
		if !ok {
			t.Fatalf("%q → %q: no changes", p[0], p[1])
		}
		got, err := applyChanges(toUnits(p[0]), changes)
		if err != nil || fromUnits(got) != p[1] {
			t.Errorf("%q → %q: %s gives %q (%v)", p[0], p[1], changes, fromUnits(got), err)
		}
	}
	if _, ok := diffChanges(toUnits("same"), toUnits("same")); ok {
		t.Error("the same text has changes")
	}
}
