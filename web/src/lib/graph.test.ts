import { describe, expect, it } from "vitest";
import { type GraphNode, groupColors } from "./graph";
import type { Folder, Note } from "./types";

const folder = (id: string, name: string, parentId: string | null): Folder => ({ id, name, parentId, createdAt: "", updatedAt: "" });
const note = (id: string, title: string, folderId: string | null) => ({ id, title, folderId, content: "", createdAt: "", updatedAt: "" }) as Note;
const node = (id: string, kind: GraphNode["kind"]): GraphNode => ({ id, label: id, kind, group: null, degree: 0 });

describe("groupColors", () => {
  const folders = { p: folder("p", "Projects", null), a: folder("a", "Atlas", "p"), h: folder("h", "Home", null) };
  const notes = { n1: note("n1", "Atlas kickoff", "a"), n2: note("n2", "Groceries", "h"), n3: note("n3", "Kickoff ideas", null) };
  const nodes = [node("n1", "note"), node("n2", "note"), node("n3", "note"), node("a", "folder"), node("tag:x", "tag")];

  it("colours what a folder holds, and what is inside its folders, and titles by their words", () => {
    const colors = groupColors(nodes, notes, folders, [
      { query: "folder:Projects", color: "#4aaeaf" },
      { query: "kickoff", color: "#d4707f" },
    ]);
    // The first group a note matches wins
    expect(colors.get("n1")).toBe("#4aaeaf");
    expect(colors.get("a")).toBe("#4aaeaf");
    expect(colors.get("n3")).toBe("#d4707f");
    expect(colors.has("n2")).toBe(false);
    expect(colors.has("tag:x")).toBe(false);
  });

  it("reads folder paths with either case and slashes around them", () => {
    expect(groupColors(nodes, notes, folders, [{ query: "folder: /projects/atlas/ ", color: "#c9a66e" }]).get("n1")).toBe("#c9a66e");
    expect(groupColors(nodes, notes, folders, [{ query: "folder:Proj", color: "#c9a66e" }]).has("n1")).toBe(false);
  });
});
