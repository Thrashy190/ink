package store

import (
	"strings"
	"testing"
)

// Postgres 14 stopped Ink at 0002_planner with "syntax error at or near "("" instead of saying it was too old.
func TestCheckServerVersion(t *testing.T) {
	cases := []struct {
		num     int
		version string
		ok      bool
	}{
		{140010, "14.10", false},
		{150000, "15.0", true},
		{180001, "18.1", true},
	}
	for _, c := range cases {
		err := checkServerVersion(c.num, c.version)
		if c.ok && err != nil {
			t.Errorf("Postgres %s: %v", c.version, err)
		}
		if !c.ok && (err == nil || !strings.Contains(err.Error(), "Postgres 15 or later") || !strings.Contains(err.Error(), c.version)) {
			t.Errorf("Postgres %s: got %v, want an error naming 15 and %s", c.version, err, c.version)
		}
	}
}
