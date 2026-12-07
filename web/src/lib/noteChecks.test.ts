import { describe, expect, it } from "vitest";
import { checkFor, checkOnDay, noteChecks, setDatedCheck } from "./noteChecks";

const note = "Plan\n- [ ] Send the report 📅 2026-12-08\n  * [ ] Call  Ana 📅 2026-12-09 @ana\n```\n- [ ] In code 📅 2026-12-08\n```\n- [x] Book the room 📅 2026-12-03 ✅ 2026-12-04\n- [ ] No date\n";

describe("dated checkboxes", () => {
  it("are read from notes, outside code", () => {
    const checks = noteChecks({ id: "n", content: note });
    expect(checks.map((c) => [c.text, c.due, c.done, c.doneOn, c.mentions])).toEqual([
      ["Send the report", "2026-12-08", false, null, []],
      ["Call Ana @ana", "2026-12-09", false, null, ["ana"]],
      ["Book the room", "2026-12-03", true, "2026-12-04", []],
    ]);
    expect(note.slice(checks[1].from).startsWith("  * [ ] Call")).toBe(true);
  });

  it("are the mentioned person's, or everyone's", () => {
    const [send, call] = noteChecks({ id: "n", content: note });
    expect([checkFor(send, "bo"), checkFor(call, "bo"), checkFor(call, "Ana")]).toEqual([true, false, true]);
  });

  it("carry over to today until done, and stay on the day they were done", () => {
    const [send, , booked] = noteChecks({ id: "n", content: note });
    expect(checkOnDay(send, "2026-12-08", "2026-12-07")).toBe(true);
    expect(checkOnDay(send, "2026-12-10", "2026-12-10")).toBe(true); // overdue, today
    expect(checkOnDay(send, "2026-12-09", "2026-12-10")).toBe(false);
    expect(checkOnDay(booked, "2026-12-04", "2026-12-07")).toBe(true);
    expect(checkOnDay(booked, "2026-12-07", "2026-12-07")).toBe(false);
  });

  it("are checked as the server checks them", () => {
    const checked = setDatedCheck(note, "Send the report", "2026-12-08", true, "2026-12-07")!;
    expect(checked.split("\n")[1]).toBe("- [x] Send the report 📅 2026-12-08 ✅ 2026-12-07");
    expect(setDatedCheck(checked, "Send the report", "2026-12-08", false, "2026-12-07")).toBe(note);
    expect(setDatedCheck(note, "In code", "2026-12-08", true, "2026-12-07")).toBeNull();
    expect(setDatedCheck(note, "Book the room", "2026-12-03", true, "2026-12-07")).toBeNull();
  });
});
