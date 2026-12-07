import { describe, expect, it } from "vitest";
import { type Drawing, fromFlow, parentsFirst, readDrawing, toFlow } from "./drawing";

const shape = (id: string, over: Partial<Drawing["shapes"][number]> = {}): Drawing["shapes"][number] => ({
  id,
  kind: "box",
  x: 0,
  y: 0,
  w: 160,
  h: 72,
  label: id,
  fill: null,
  stroke: null,
  dashed: false,
  size: "medium",
  ...over,
});

describe("drawings", () => {
  it("read back what they were, through React Flow and out again", () => {
    const drawing: Drawing = {
      version: 1,
      shapes: [shape("api", { parentId: "vpc", x: 40, y: 60 }), shape("vpc", { kind: "container", w: 400, h: 260, dashed: true, fill: "none" }), shape("db", { kind: "cylinder", icon: "database" })],
      lines: [{ id: "l", source: "api", target: "db", sourceSide: "r", targetSide: "l", route: "angled", arrows: "end", label: "SQL", stroke: "#d4707f", dashed: false }],
    };
    const { nodes, edges } = toFlow(drawing);
    // The container comes before what is in it, and goes behind the lines
    expect(nodes.map((n) => n.id)).toEqual(["vpc", "api", "db"]);
    expect(nodes[0].zIndex).toBeLessThan(0);
    const back = fromFlow(nodes, edges);
    expect(back.shapes.find((s) => s.id === "api")).toEqual(drawing.shapes[0]);
    expect(back.lines).toEqual(drawing.lines);
  });

  it("keep what can be read of one that is empty, broken or from a newer Ink", () => {
    expect(readDrawing({})).toEqual({ version: 1, shapes: [], lines: [] });
    const odd = readDrawing({
      shapes: [shape("a", { parentId: "gone" }), { id: "b", kind: "spaceship" }],
      lines: [{ id: "l", source: "a", target: "b" }],
    });
    expect(odd.shapes.map((s) => s.id)).toEqual(["a"]);
    expect(odd.shapes[0].parentId).toBeUndefined();
    expect(odd.lines).toEqual([]);
  });

  it("put parents first, even in a circle", () => {
    const order = parentsFirst([
      { id: "c", parentId: "b" },
      { id: "b", parentId: "a" },
      { id: "a" },
      { id: "x", parentId: "y" },
      { id: "y", parentId: "x" },
    ]).map((i) => i.id);
    expect(order.indexOf("a")).toBeLessThan(order.indexOf("b"));
    expect(order.indexOf("b")).toBeLessThan(order.indexOf("c"));
    expect(order).toHaveLength(5);
  });
});
