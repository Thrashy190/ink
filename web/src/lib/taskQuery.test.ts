import { describe, expect, it } from "vitest";
import { inFolder, parseTaskQuery } from "./taskQuery";

describe("task lists in notes", () => {
  const monday = "2026-12-07";
  it("read their filters, a line each", () => {
    const q = parseTaskQuery("area: Work, Home\nday: this week\nfolder: /Projects/Atlas/\n", monday);
    expect(q).toMatchObject({ areas: ["Work", "Home"], from: "2026-12-07", to: "2026-12-13", days: "this week", folder: "Projects/Atlas", problems: [] });
  });

  it("show today's when no day is given, and say which lines they don't know", () => {
    const q = parseTaskQuery("Area: work\nwhen: soon\nday: someday", monday);
    expect(q).toMatchObject({ areas: ["work"], from: monday, to: monday, problems: ["when: soon", "day: someday"] });
  });

  it("know days and weeks, starting the week as the person does", () => {
    expect(parseTaskQuery("day: tomorrow", monday)).toMatchObject({ from: "2026-12-08", to: "2026-12-08" });
    expect(parseTaskQuery("day: 2026-12-24", monday)).toMatchObject({ from: "2026-12-24", to: "2026-12-24" });
    expect(parseTaskQuery("day: next week", monday)).toMatchObject({ from: "2026-12-14", to: "2026-12-20" });
    expect(parseTaskQuery("day: this week", monday, 7)).toMatchObject({ from: "2026-12-06", to: "2026-12-12" });
  });

  it("find a folder by its path or its name", () => {
    expect(inFolder(["Projects", "Atlas"], "Projects")).toBe(true);
    expect(inFolder(["Projects", "Atlas"], "atlas")).toBe(true);
    expect(inFolder(["Projects", "Atlas"], "Projects/Atlas")).toBe(true);
    expect(inFolder(["Archive", "Atlas"], "Projects/Atlas")).toBe(false);
    expect(inFolder(["Journal"], "Projects")).toBe(false);
  });
});
