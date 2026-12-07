package markdown

import "testing"

func TestSetDatedCheck(t *testing.T) {
	note := "Plan\n- [ ] Send the report 📅 2026-12-08\n  * [ ] Call  Ana 📅 2026-12-09 @ana\n```\n- [ ] In code 📅 2026-12-08\n```\n- [ ] Send the report 📅 2026-12-10\n"

	got, ok := SetDatedCheck(note, "Send the report", "2026-12-08", true, "2026-12-07")
	want := "Plan\n- [x] Send the report 📅 2026-12-08 ✅ 2026-12-07\n  * [ ] Call  Ana 📅 2026-12-09 @ana\n```\n- [ ] In code 📅 2026-12-08\n```\n- [ ] Send the report 📅 2026-12-10\n"
	if !ok || got != want {
		t.Fatalf("checking:\n%q\nwant\n%q", got, want)
	}
	back, ok := SetDatedCheck(got, "Send the report", "2026-12-08", false, "2026-12-07")
	if !ok || back != note {
		t.Errorf("unchecking:\n%q\nwant\n%q", back, note)
	}
	// The text as Ink shows it, spaces and mentions and all; the same text on another day is another box
	if got, ok := SetDatedCheck(note, "Call Ana @ana", "2026-12-09", true, "2026-12-09"); !ok || got == note {
		t.Error("the indented box with two spaces and a mention was not found")
	}
	if _, ok := SetDatedCheck(note, "In code", "2026-12-08", true, "2026-12-07"); ok {
		t.Error("checked a box inside code")
	}
	if _, ok := SetDatedCheck(note, "Send the report", "2026-12-08", false, "2026-12-07"); ok {
		t.Error("unchecked a box that was not checked")
	}
}
