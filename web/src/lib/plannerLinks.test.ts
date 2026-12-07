import { describe, expect, it } from "vitest";
import { buildPlannerIndex, resolvePlanner } from "./plannerLinks";
import type { EventRef } from "./types";

const event = (over: Partial<EventRef>): EventRef => ({
  id: "e",
  title: "Team sync",
  day: "2026-12-08",
  lastDay: null,
  repeat: "",
  until: null,
  skips: [],
  seriesId: null,
  seriesDay: null,
  calendarId: null,
  ...over,
});

const index = buildPlannerIndex({
  cards: [
    { id: "s", boardId: "b", key: "WEB-12", title: "Sign-in page", kind: "story", done: false },
    { id: "p", boardId: "b", key: "WEB-3", title: "Accounts", kind: "epic", done: false },
  ],
  events: [
    event({ id: "sync" }),
    event({ id: "gym", title: "Gym", day: "2026-12-01", repeat: "weekly:1,3", skips: ["2026-12-09"] }),
    // The 9th of the routine, changed alone
    event({ id: "gym-9", title: "Gym", day: "2026-12-10", seriesId: "gym", seriesDay: "2026-12-09" }),
  ],
});

describe("links to cards and events", () => {
  it("name cards by their keys, in any case", () => {
    expect(resolvePlanner("WEB-12", index)).toMatchObject({ kind: "card", card: { id: "s" } });
    expect(resolvePlanner(" web-3 ", index)).toMatchObject({ kind: "card", card: { kind: "epic" } });
    expect(resolvePlanner("WEB-4", index)).toBeNull();
  });

  it("name events by their titles and days, and routines by their titles", () => {
    expect(resolvePlanner("Team sync 2026-12-08", index)).toMatchObject({ kind: "event", event: { id: "sync" }, day: "2026-12-08" });
    expect(resolvePlanner("team sync 2026-12-09", index)).toBeNull();
    expect(resolvePlanner("Team sync", index)).toBeNull(); // a one-off event needs its day
    expect(resolvePlanner("Gym", index)).toMatchObject({ event: { id: "gym" }, day: null });
    expect(resolvePlanner("Gym 2026-12-14", index)).toMatchObject({ event: { id: "gym" }, day: "2026-12-14" }); // a Monday
    expect(resolvePlanner("Gym 2026-12-15", index)).toBeNull(); // a Tuesday
    // The day changed alone is its own event, on the day it moved to
    expect(resolvePlanner("Gym 2026-12-09", index)).toBeNull();
    expect(resolvePlanner("Gym 2026-12-10", index)).toMatchObject({ event: { id: "gym-9" } });
  });
});
