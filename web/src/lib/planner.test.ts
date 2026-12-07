import { describe, expect, it } from "vitest";
import { addDays, addMonths, formatDays, monthGrid, parseTime, relativeDay, showHour, showSpan, showTime, startOfWeek, weekday, weekDays, weekOrder } from "./dates";
import { occurs } from "./recurrence";
import { doneOn, groupByArea, isOverdue, occursOn, onDay } from "./tasks";
import type { Area, Task } from "./types";

const task = (over: Partial<Task>): Task => ({
  id: over.title ?? "t",
  title: "t",
  areaId: null,
  day: "2026-12-07",
  repeat: "",
  doneOn: null,
  until: null,
  items: [],
  checks: [],
  position: 0,
  createdAt: "",
  updatedAt: "",
  ...over,
});

describe("dates", () => {
  it("counts weeks from Monday", () => {
    expect(weekday("2026-12-07")).toBe(1); // a Monday
    expect(weekday("2026-12-13")).toBe(7);
    expect(startOfWeek("2026-12-13")).toBe("2026-12-07");
  });

  it("crosses months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
  });

  it("shows whole weeks in a month", () => {
    const grid = monthGrid("2026-12-15");
    expect(grid[0]).toBe("2026-11-30");
    expect(grid.at(-1)).toBe("2027-01-03");
    expect(grid.length % 7).toBe(0);
  });

  it("starts weeks on the day each person chooses", () => {
    expect(startOfWeek("2026-12-13", 7)).toBe("2026-12-13"); // a Sunday starts its own week
    expect(startOfWeek("2026-12-12", 7)).toBe("2026-12-06");
    expect(startOfWeek("2026-12-12", 6)).toBe("2026-12-12");
    expect(weekDays("2026-12-09", 7)).toEqual(["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"]);
    expect(weekOrder(7)).toEqual([7, 1, 2, 3, 4, 5, 6]);
    expect(weekOrder(6)).toEqual([6, 7, 1, 2, 3, 4, 5]);
    // December 2026 begins on a Tuesday and ends on a Thursday
    const sundays = monthGrid("2026-12-15", 7);
    expect(sundays[0]).toBe("2026-11-29");
    expect(sundays.at(-1)).toBe("2027-01-02");
    expect(sundays.length % 7).toBe(0);
  });

  it("reads times on a 24- or 12-hour clock", () => {
    expect(showTime("00:15", "12h")).toBe("12:15 AM");
    expect(showTime("12:00", "12h")).toBe("12:00 PM");
    expect(showTime("14:30", "12h")).toBe("2:30 PM");
    expect(showTime("14:30", "24h")).toBe("14:30");
    expect(showSpan("09:00", "10:30", "12h")).toBe("9:00–10:30 AM");
    expect(showSpan("11:30", "13:00", "12h")).toBe("11:30 AM–1:00 PM");
    expect(showSpan("09:00", "10:30", "24h")).toBe("09:00–10:30");
    expect(showHour(0, "12h")).toBe("12 AM");
    expect(showHour(13, "12h")).toBe("1 PM");
    expect(showHour(13, "24h")).toBe("13:00");
  });

  it("names nearby days", () => {
    expect(relativeDay("2026-12-07", "2026-12-07")).toBe("Today");
    expect(relativeDay("2026-12-06", "2026-12-07")).toBe("Yesterday");
    expect(relativeDay("2026-12-01", "2026-12-07")).toBe("Dec 1");
  });

  it("reads times as they are typed, on either clock", () => {
    const read = (text: string) => parseTime(text);
    expect(["9", "09", "9:00", "900", "9am", "9 AM", "9:00 a.m."].map(read)).toEqual(Array(7).fill("09:00"));
    expect(["21:30", "2130", "9:30 pm", "9:30p"].map(read)).toEqual(Array(4).fill("21:30"));
    expect(read("12am")).toBe("00:00");
    expect(read("12 pm")).toBe("12:00");
    expect(read("0:15")).toBe("00:15");
    expect(["", "24:00", "9:60", "13pm", "0am", "noon", "9:5"].map(read)).toEqual(Array(7).fill(null));
  });

  it("names a week as shortly as it reads", () => {
    const plain = (s: string) => s.replace(/\s+/g, " ");
    expect(plain(formatDays("2026-12-07", "2026-12-13"))).toBe("Dec 7 – 13, 2026");
    expect(plain(formatDays("2026-11-30", "2026-12-06"))).toBe("Nov 30 – Dec 6, 2026");
    expect(plain(formatDays("2026-12-28", "2027-01-03"))).toBe("Dec 28, 2026 – Jan 3, 2027");
  });
});

describe("tasks", () => {
  it("repeats by rule", () => {
    const weekdays = task({ day: "2026-12-01", repeat: "weekly:1,2,3,4,5" });
    expect(occursOn(weekdays, "2026-12-07")).toBe(true);
    expect(occursOn(weekdays, "2026-12-12")).toBe(false); // Saturday
    expect(occursOn(weekdays, "2026-11-30")).toBe(false); // before it started
    const monthly = task({ day: "2026-01-31", repeat: "monthly" });
    expect(occursOn(monthly, "2026-02-28")).toBe(true);
    expect(occursOn(monthly, "2026-03-28")).toBe(false);
    expect(occursOn(monthly, "2026-03-31")).toBe(true);
    // Holidays from the 14th to the 18th
    expect(occurs({ day: "2026-12-14", repeat: "", lastDay: "2026-12-18" }, "2026-12-16")).toBe(true);
    expect(occurs({ day: "2026-12-14", repeat: "", lastDay: "2026-12-18" }, "2026-12-19")).toBe(false);
    // A routine's day deleted alone
    expect(occurs({ day: "2026-12-01", repeat: "weekly:1,2,3,4,5", skips: ["2026-12-07"] }, "2026-12-07")).toBe(false);
    expect(occurs({ day: "2026-12-01", repeat: "weekly:1,2,3,4,5", skips: ["2026-12-07"] }, "2026-12-08")).toBe(true);
  });

  // Five tasks on Monday, two done: on Tuesday the other three are still there, the two done ones are not,
  // and a daily task shows once, not once per missed day.
  it("carries unfinished one-off tasks to today, not repeating ones", () => {
    const tasks = [
      task({ title: "a", doneOn: "2026-12-07" }),
      task({ title: "b", doneOn: "2026-12-07" }),
      task({ title: "c" }),
      task({ title: "d" }),
      task({ title: "e" }),
      task({ title: "daily", day: "2026-12-01", repeat: "daily", checks: ["2026-12-07"] }),
    ];
    const tuesday = "2026-12-08";
    const shown = tasks.filter((t) => onDay(t, tuesday, tuesday));
    expect(shown.map((t) => t.title)).toEqual(["c", "d", "e", "daily"]);
    expect(isOverdue(tasks[2], tuesday)).toBe(true);
    expect(doneOn(tasks[5], tuesday)).toBe(false);
    // Looking back at Monday in the calendar: everything planned for it, done or not
    expect(tasks.filter((t) => onDay(t, "2026-12-07", tuesday)).length).toBe(6);
    // A future day does not collect what is overdue
    expect(tasks.filter((t) => onDay(t, "2026-12-09", tuesday)).map((t) => t.title)).toEqual(["daily"]);
  });

  it("groups by area: what is overdue first, what is done last, no area at the end", () => {
    const areas: Area[] = [{ id: "w", name: "Work", color: "#05696b", position: 1 }];
    const day = "2026-12-08";
    const groups = groupByArea(
      [
        task({ title: "done", areaId: "w", day, doneOn: day, position: 1 }),
        task({ title: "today", areaId: "w", day, position: 2 }),
        task({ title: "late", areaId: "w", day: "2026-12-07", position: 3 }),
        task({ title: "loose", day, position: 4 }),
      ],
      areas,
      day,
    );
    expect(groups.map((g) => g.area?.name ?? null)).toEqual(["Work", null]);
    expect(groups[0].tasks.map((t) => t.title)).toEqual(["late", "today", "done"]);
    expect(groups[1].tasks.map((t) => t.title)).toEqual(["loose"]);
  });
});

describe("hierarchy", () => {
  const folders = {
    p: { id: "p", name: "Projects", parentId: null, createdAt: "", updatedAt: "" },
    a: { id: "a", name: "Atlas", parentId: "p", createdAt: "", updatedAt: "" },
  };
  const note = (id: string, title: string, folderId: string | null, content = "") => ({ id, title, folderId, content, createdAt: "", updatedAt: "" });
  const notes = [note("1", "Kickoff", "a", "Agenda in [[Welcome]], see [[Budget]] #meeting"), note("2", "Project Atlas", "p"), note("3", "Welcome", null)];

  it("links every folder and note to what holds it, folders before notes", async () => {
    const { buildHierarchy, ROOT_ID } = await import("./graph");
    const { nodes, links } = buildHierarchy(notes, folders);
    expect(nodes.map((n) => n.label)).toEqual(["Vault", "Projects", "Atlas", "Kickoff", "Project Atlas", "Welcome"]);
    expect(links).toContainEqual({ source: ROOT_ID, target: "p", kind: "folder" });
    expect(links).toContainEqual({ source: "a", target: "1", kind: "folder" });
    expect(links.every((l) => l.kind === "folder")).toBe(true);
    expect(nodes.find((n) => n.id === "p")!.degree).toBe(3); // the root, Atlas and Project Atlas
  });

  it("keeps the way to a match, and hides what a folded folder holds", async () => {
    const { buildHierarchy } = await import("./graph");
    // The root is named after the vault
    expect(buildHierarchy(notes, folders, { search: "kick", root: "Personal" }).nodes.map((n) => n.label)).toEqual(["Personal", "Projects", "Atlas", "Kickoff"]);
    const folded = buildHierarchy(notes, folders, { collapsed: new Set(["p"]) });
    expect(folded.nodes.map((n) => n.label)).toEqual(["Vault", "Projects", "Welcome"]);
    expect(folded.nodes.find((n) => n.id === "p")!.collapsed).toBe(3);
  });

  const options = { showUnresolved: false, showOrphans: true, showTags: false };

  it("draws both graphs together, telling the two kinds of links apart", async () => {
    const { buildCombined } = await import("./graph");
    const { buildLinkIndex } = await import("./links");
    const { nodes, links } = buildCombined(notes, folders, buildLinkIndex(notes), options);
    expect(nodes.filter((n) => n.kind === "folder").map((n) => n.label)).toEqual(["Projects", "Atlas"]);
    expect(links.filter((l) => l.kind === "mention")).toEqual([{ source: "1", target: "3", kind: "mention" }]);
    expect(links.filter((l) => l.kind === "folder").length).toBe(5);
    const extras = buildCombined(notes, folders, buildLinkIndex(notes), { ...options, showUnresolved: true, showTags: true });
    expect(extras.nodes.filter((n) => n.kind === "unresolved" || n.kind === "tag").map((n) => n.label)).toEqual(["Budget", "#meeting"]);
  });

  it("hands the links of a folded folder's notes to the folder", async () => {
    const { buildCombined } = await import("./graph");
    const { buildLinkIndex } = await import("./links");
    const index = buildLinkIndex(notes);
    const folded = buildCombined(notes, folders, index, { ...options, collapsed: new Set(["p"]) });
    expect(folded.links.filter((l) => l.kind === "mention")).toEqual([{ source: "p", target: "3", kind: "mention" }]);
    // A search hides notes without folding anything: their links are left out, not given to the folder
    const searched = buildCombined(notes, folders, index, { ...options, search: "atlas" });
    expect(searched.nodes.map((n) => n.label)).toEqual(["Vault", "Projects", "Atlas", "Project Atlas"]);
    expect(searched.links.some((l) => l.kind === "mention")).toBe(false);
  });
});

describe("recurrence", () => {
  it("knows each rule's days, and stops at the last", async () => {
    const { occurs, describeRepeat } = await import("./recurrence");
    const every3 = { day: "2026-12-01", repeat: "every:3", until: "2026-12-10" };
    const days = ["2026-12-01", "2026-12-02", "2026-12-04", "2026-12-07", "2026-12-10", "2026-12-13"].filter((d) => occurs(every3, d));
    expect(days).toEqual(["2026-12-01", "2026-12-04", "2026-12-07", "2026-12-10"]);
    const weekdays = { day: "2026-12-01", repeat: "weekly:1,2,3,4,5" };
    expect(occurs(weekdays, "2026-12-05")).toBe(false); // a Saturday
    expect(occurs(weekdays, "2026-12-07")).toBe(true); // a Monday
    expect(occurs({ day: "2026-12-05", repeat: "" }, "2026-12-05")).toBe(true);
    expect(describeRepeat("every:3", "2026-12-10")).toBe("Every 3 days, until 2026-12-10");
    expect(describeRepeat("weekly:1,2,3,4,5")).toBe("Monday to Friday");
  });
});
