import { describe, expect, it } from "vitest";
import { DAILY_FORMATS, dailyDayOf, dailyTitle, fillTemplate, templateFor } from "./templates";
import type { Folder, VaultSettings } from "./types";

const folder = (id: string, parentId: string | null): Folder => ({ id, name: id, parentId, createdAt: "", updatedAt: "" });

describe("templates", () => {
  const folders = { work: folder("work", null), meetings: folder("meetings", "work"), weekly: folder("weekly", "meetings"), home: folder("home", null) };
  const settings = { attachments: { where: "root" }, templates: [{ folderId: "meetings", content: "## Attendees" }] } as VaultSettings;

  it("come from the note's folder, or the nearest one above it", () => {
    expect(templateFor("meetings", settings, folders)).toBe("## Attendees");
    expect(templateFor("weekly", settings, folders)).toBe("## Attendees");
    expect(templateFor("work", settings, folders)).toBeNull();
    expect(templateFor(null, settings, folders)).toBeNull();
  });

  it("fill in the title, the date and the time", () => {
    const text = fillTemplate("# {{title}}\n{{ date }} at {{time}}", "Standup", new Date(2026, 11, 7, 9, 5));
    expect(text).toMatch(/^# Standup\n\d{4}-\d{2}-\d{2} at 09:05$/);
  });

  it("title daily notes in the vault's format", () => {
    expect(dailyTitle("2026-12-07", "YYYY-MM-DD")).toBe("2026-12-07");
    expect(dailyTitle("2026-12-07", "DD-MM-YYYY")).toBe("07-12-2026");
    expect(dailyTitle("2026-12-07", "MM-DD-YYYY")).toBe("12-07-2026");
    expect(dailyTitle("2026-12-07", "D MMMM YYYY")).toBe("7 December 2026");
    expect(dailyTitle("2026-12-07", "MMMM D, YYYY")).toBe("December 7, 2026");
  });
});

describe("daily notes' days", () => {
  it("are read back from their titles, in the vault's format", () => {
    for (const format of DAILY_FORMATS) expect(dailyDayOf(dailyTitle("2026-12-07", format), format)).toBe("2026-12-07");
    expect(dailyDayOf("2026-12-07", "D MMMM YYYY")).toBe("2026-12-07"); // as they all were once
    expect(dailyDayOf("2026-02-30", "YYYY-MM-DD")).toBeNull();
    expect(dailyDayOf("7 Decembre 2026", "D MMMM YYYY")).toBeNull();
    expect(dailyDayOf("Meeting notes", "YYYY-MM-DD")).toBeNull();
  });
});
