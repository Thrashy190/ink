package markdown

import (
	"regexp"
	"strings"
)

// Dated checkboxes: a task written in a note, "- [ ] Send the report 📅 2026-12-08", which Today and the calendar show
// on its day. Checked from there, it gets the day it was done: "- [x] Send the report 📅 2026-12-08 ✅ 2026-12-07".

// datedCheckRe is a checkbox of a list with a due date: its mark, then its text around the date.
var datedCheckRe = regexp.MustCompile(`^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*?📅\s*(\d{4}-\d{2}-\d{2}).*?)$`)

var (
	doneMarkRe = regexp.MustCompile(`\s*✅\s*\d{4}-\d{2}-\d{2}`)
	dueMarkRe  = regexp.MustCompile(`📅\s*\d{4}-\d{2}-\d{2}`)
)

// CheckText is what names a dated checkbox: its text with the marks of its dates taken out, its spaces as one.
func CheckText(text string) string {
	text = doneMarkRe.ReplaceAllString(text, "")
	text = dueMarkRe.ReplaceAllString(text, "")
	return strings.Join(strings.Fields(text), " ")
}

// SetDatedCheck checks (done) or unchecks the first checkbox outside code due on due whose text is text, and says
// whether it changed anything. A box checked gets " ✅ today"; unchecked, it loses it.
func SetDatedCheck(content, text, due string, done bool, today string) (string, bool) {
	masked := MaskCode(content)
	lines := strings.SplitAfter(content, "\n")
	maskedLines := strings.SplitAfter(masked, "\n")
	want := CheckText(text)
	for i, line := range lines {
		body := strings.TrimSuffix(line, "\n")
		m := datedCheckRe.FindStringSubmatch(strings.TrimSuffix(maskedLines[i], "\n"))
		if m == nil || m[5] != due || CheckText(m[4]) != want {
			continue
		}
		checked := m[2] != " "
		if checked == done {
			continue
		}
		rest := body[len(m[1])+1+len(m[3]):]
		mark := " "
		if done {
			mark = "x"
			rest = doneMarkRe.ReplaceAllString(rest, "") + " ✅ " + today
		} else {
			rest = doneMarkRe.ReplaceAllString(rest, "")
		}
		lines[i] = body[:len(m[1])] + mark + m[3] + rest + line[len(body):]
		return strings.Join(lines, ""), true
	}
	return content, false
}
