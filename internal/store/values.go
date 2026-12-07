package store

import (
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
)

// Optional is a change to a field that may be set to null: Set says whether to change it at all.
type Optional[T any] struct {
	Set   bool
	Value *T
}

// cleanText collapses runs of whitespace into one space and keeps at most max characters.
func cleanText(s string, max int) string {
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) > max {
		s = string([]rune(s)[:max])
	}
	return s
}

func requireText(s string, max int, what string) (string, error) {
	s = cleanText(s, max)
	if s == "" {
		return "", invalid(what + " can't be empty")
	}
	return s, nil
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func newID(id string) string {
	if id == "" {
		return uuid.NewString()
	}
	return id
}

// A day is a calendar date as the person using Ink sees it, "2026-12-05", with no time zone.
func validDay(day string) error {
	if _, err := time.Parse(time.DateOnly, day); err != nil {
		return invalid(fmt.Sprintf("%q is not a date like 2026-12-31", day))
	}
	return nil
}

// checkUntil checks the last day of a repeating task or routine: on or after its first, and only when it repeats.
func checkUntil(repeat, day string, until *string) error {
	if until == nil {
		return nil
	}
	if repeat == "" {
		return invalid("only what repeats has a last day")
	}
	if err := validDay(*until); err != nil {
		return err
	}
	if *until < day {
		return invalid("the last day can't be before the first")
	}
	return nil
}

// dayOr checks day, or gives today's date on the server when day is "" (the web app sends the person's own).
func dayOr(day string) (string, error) {
	if day == "" {
		return time.Now().Format(time.DateOnly), nil
	}
	return day, validDay(day)
}

func validOptionalDay(day *string) error {
	if day == nil {
		return nil
	}
	return validDay(*day)
}

// A time of day, "09:30", in the person's own local time.
func validClock(t string) error {
	if _, err := time.Parse("15:04", t); err != nil {
		return invalid(fmt.Sprintf("%q is not a time like 09:30", t))
	}
	return nil
}

var colorPattern = regexp.MustCompile(`^#[0-9a-f]{6}$`)

func cleanColor(c string) (string, error) {
	c = strings.ToLower(strings.TrimSpace(c))
	if !colorPattern.MatchString(c) {
		return "", invalid(fmt.Sprintf("%q is not a colour like #05696b", c))
	}
	return c, nil
}

// optionalColor is cleanColor for a colour that may be left out (nil).
func optionalColor(c *string) (*string, error) {
	if c == nil {
		return nil, nil
	}
	clean, err := cleanColor(*c)
	return &clean, err
}

// CleanRepeat checks a repeat rule and writes it one way: "" (never), "daily", "monthly" (on the start day's date),
// "every:3" (every 3 days from the start, 2 to 365) or "weekly:1,3,5" (ISO weekdays, Monday is 1).
func CleanRepeat(rule string) (string, error) {
	rule = strings.TrimSpace(rule)
	switch {
	case rule == "" || rule == "daily" || rule == "monthly":
		return rule, nil
	case strings.HasPrefix(rule, "every:"):
		n, err := strconv.Atoi(strings.TrimPrefix(rule, "every:"))
		if err != nil || n < 1 || n > 365 {
			return "", invalid("repeat every 2 to 365 days")
		}
		if n == 1 {
			return "daily", nil
		}
		return fmt.Sprintf("every:%d", n), nil
	case strings.HasPrefix(rule, "weekly:"):
		var days []int
		for _, part := range strings.Split(strings.TrimPrefix(rule, "weekly:"), ",") {
			d, err := strconv.Atoi(strings.TrimSpace(part))
			if err != nil || d < 1 || d > 7 {
				return "", invalid(fmt.Sprintf("%q is not a weekday from 1 (Monday) to 7 (Sunday)", part))
			}
			if !slices.Contains(days, d) {
				days = append(days, d)
			}
		}
		slices.Sort(days)
		parts := make([]string, len(days))
		for i, d := range days {
			parts[i] = strconv.Itoa(d)
		}
		return "weekly:" + strings.Join(parts, ","), nil
	}
	return "", invalid(fmt.Sprintf("%q is not a repeat rule", rule))
}

// Personal rows (areas, tasks, events, boards) belong to one member in one vault; a board's columns, epics and
// stories go with their board. In the queries built below, $1 is the row's id, $2 the vault and $3 the member.
//
// A board or a calendar in the vault's tree (a page) is everyone's who reaches it: the store lets any request scoped
// to the vault at it, and the server checks first who may read or change each page (pages.go).
const (
	ownRow = `vault_id = $2 AND owner_id = $3`
	// pageBoard is a board of the member's own, or a page of the vault
	pageBoard = `vault_id = $2 AND (place = 'tree' OR owner_id = $3)`
	boardRow  = `board_id IN (SELECT id FROM boards WHERE ` + pageBoard + `)`
	// eventRow is an event of the member's own, or of a calendar of the vault
	eventRow = `vault_id = $2 AND (calendar_id IS NOT NULL OR owner_id = $3)`
)

// update builds "SET a = $4, b = $5" for the fields a patch changes; $1 to $3 are the row's id and its scope.
type update struct {
	sets []string
	args []any
}

// set adds "column = $n" and returns the placeholder, for a raw expression that needs the same value.
func (u *update) set(column string, value any) string {
	p := u.arg(value)
	u.sets = append(u.sets, column+" = "+p)
	return p
}

// arg adds a value to the query and returns its placeholder.
func (u *update) arg(value any) string {
	u.args = append(u.args, value)
	return fmt.Sprintf("$%d", len(u.args)+3)
}

func (u *update) raw(expr string) { u.sets = append(u.sets, expr) }

func (u *update) empty() bool { return len(u.sets) == 0 }

func (u *update) sql(table, scope, returning string) string {
	return "UPDATE " + table + " SET " + strings.Join(u.sets, ", ") + " WHERE id = $1 AND " + scope + " RETURNING " + returning
}

func (u *update) params(id string, sc Scope) []any {
	return append([]any{id, sc.VaultID, sc.UserID}, u.args...)
}

// selectRow is the query for one row in scope, with the same parameters as update.
func selectRow(table, scope, columns string) string {
	return "SELECT " + columns + " FROM " + table + " WHERE id = $1 AND " + scope
}
