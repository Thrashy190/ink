import { describe, expect, it } from "vitest";
import { layoutDay, rowLanes } from "./dayLayout";

const h = (hh: number, mm = 0) => hh * 60 + mm;

describe("layoutDay", () => {
  it("draws a meeting inside the work day over it, and leaves the work day its width", () => {
    const places = layoutDay([
      { id: "lunch", start: h(13), end: h(14) },
      { id: "work", start: h(9), end: h(16) },
    ]);
    expect(places.get("work")).toMatchObject({ level: 0, index: 0, count: 1 });
    expect(places.get("lunch")).toMatchObject({ level: 1, index: 0, count: 1 });
    expect(places.get("lunch")!.z).toBeGreaterThan(places.get("work")!.z);
  });

  it("puts events that start together side by side, the longer on the left", () => {
    const places = layoutDay([
      { id: "standup", start: h(9), end: h(9, 30) },
      { id: "work", start: h(9), end: h(16) },
      { id: "review", start: h(9, 15), end: h(10) },
    ]);
    expect(places.get("work")).toMatchObject({ level: 0, index: 0, count: 3 });
    expect(places.get("standup")).toMatchObject({ level: 0, index: 1, count: 3 });
    expect(places.get("review")).toMatchObject({ level: 0, index: 2, count: 3 });
  });

  it("gives events that do not overlap the whole width", () => {
    const places = layoutDay([
      { id: "a", start: h(9), end: h(10) },
      { id: "b", start: h(10), end: h(11) },
    ]);
    expect(places.get("a")).toMatchObject({ level: 0, count: 1 });
    expect(places.get("b")).toMatchObject({ level: 0, count: 1 });
  });

  it("nests deeper for each event inside the last", () => {
    const places = layoutDay([
      { id: "day", start: h(8), end: h(18) },
      { id: "block", start: h(10), end: h(14) },
      { id: "call", start: h(11), end: h(12) },
    ]);
    expect(["day", "block", "call"].map((id) => places.get(id)!.level)).toEqual([0, 1, 2]);
  });
});

describe("rowLanes", () => {
  it("keeps each span on one line, sharing lines where they do not meet", () => {
    const lanes = rowLanes([
      { id: "holidays", from: 1, to: 4 },
      { id: "trip", from: 0, to: 2 },
      { id: "fair", from: 3, to: 6 },
      { id: "move", from: 5, to: 6 },
    ]);
    expect(lanes.get("trip")).toBe(0);
    expect(lanes.get("holidays")).toBe(1);
    expect(lanes.get("fair")).toBe(0);
    expect(lanes.get("move")).toBe(1);
  });
});
