import { describe, expect, it } from "vitest";
import type { Folder, Note } from "./types";
import { fuzzyFilter, fuzzyScore } from "./fuzzy";
import { buildGraphData } from "./graph";
import { buildLinkIndex } from "./links";
import { maskCode, parseHeadings, parseTags, parseWikiLinks, plainInline, plainLine, plainSnippet, sanitizeFolderName, sanitizeTitle } from "./markdown";

const note = (id: string, title: string, content = "", folderId: string | null = null): Note => ({
  id,
  title,
  content,
  folderId,
  createdAt: "",
  updatedAt: "",
});

describe("markdown", () => {
  it("masks code without moving offsets", () => {
    const src = "a `b` c\n```\n[[x]]\n```\nd";
    const masked = maskCode(src);
    expect(masked).toHaveLength(src.length);
    expect(masked).toBe("a     c\n   \n     \n   \nd");
  });

  it("finds wikilinks outside code, with headings and aliases", () => {
    const links = parseWikiLinks("[[A]] `[[B]]` [[C#Part|see C]]\n```\n[[D]]\n```");
    expect(links.map((l) => [l.target, l.heading, l.alias])).toEqual([
      ["A", null, null],
      ["C", "Part", "see C"],
    ]);
    expect(links[1].from).toBe(14);
  });

  it("finds tags but not headings, numbers or URL fragments", () => {
    expect(parseTags("# Heading\n#ideas and (#Ideas) #2024 #y2024 http://x.io/#frag #a/b")).toEqual(["ideas", "y2024", "a/b"]);
  });

  it("lists headings with their text cleaned up", () => {
    expect(parseHeadings("# One\ntext\n## **Two** [[Link|alias]]\n```\n# not\n```")).toEqual([
      { level: 1, text: "One", from: 0 },
      { level: 2, text: "Two alias", from: 11 },
    ]);
    expect(plainInline("*a* `b` [c](d) [[e]]")).toBe("a b c e");
    expect(plainLine("  - [x] see [[A|this]]")).toBe("see this");
    expect(plainLine("> 1. **one**")).toBe("one");
    expect(plainSnippet("projects ## Goals - [ ] Sketch the **data** > quote 2. next")).toBe("projects Goals Sketch the data quote next");
  });

  it("cleans titles and folder names like the API", () => {
    expect(sanitizeTitle("  A [[b]] | #c ^d  ")).toBe("A b c d");
    expect(sanitizeFolderName(" a/b\\c ")).toBe("abc");
  });
});

describe("links", () => {
  it("indexes outgoing links, backlinks, unresolved links and tags", () => {
    const index = buildLinkIndex([note("a", "Alpha", "[[beta]] [[Missing]] [[Alpha]] #tag"), note("b", "Beta", "[[Alpha]]")]);
    expect([...index.outgoing.get("a")!]).toEqual(["b"]);
    expect([...index.backlinks.get("a")!]).toEqual(["b"]);
    expect([...index.unresolved.get("a")!.values()]).toEqual(["Missing"]);
    expect([...index.tags.get("a")!.values()]).toEqual(["tag"]);
  });
});

describe("graph", () => {
  const folders: Record<string, Folder> = {};
  const notes = [note("a", "A", "[[B]] [[Ghost]]"), note("b", "B", "[[C]]"), note("c", "C"), note("d", "Lonely")];
  const index = buildLinkIndex(notes);
  const ids = (d: ReturnType<typeof buildGraphData>) => d.nodes.map((n) => n.id).sort();

  it("hides orphans and unresolved links when asked", () => {
    expect(ids(buildGraphData(notes, folders, index, { showOrphans: false, showUnresolved: false, showTags: false }))).toEqual(["a", "b", "c"]);
    expect(ids(buildGraphData(notes, folders, index, { showOrphans: true, showUnresolved: true, showTags: false }))).toEqual(["a", "b", "c", "d", "unresolved:ghost"]);
  });

  it("keeps the neighbourhood of a note for the local graph", () => {
    const local = buildGraphData(notes, folders, index, { showOrphans: true, showUnresolved: false, showTags: false, focusId: "a", depth: 1 });
    expect(ids(local)).toEqual(["a", "b"]);
    expect(local.links).toEqual([{ source: "a", target: "b", kind: "mention" }]);
  });
});

describe("fuzzy", () => {
  it("prefers contiguous and early matches", () => {
    expect(fuzzyScore("xyz", "Writing")).toBeNull();
    expect(fuzzyFilter(["Linking notes", "Welcome to Ink", "Ink basics"], "ink", (s) => s)).toEqual(["Ink basics", "Welcome to Ink", "Linking notes"]);
  });
});

describe("diffLines", () => {
  it("marks the lines added and removed between two versions", async () => {
    const { diffLines } = await import("./diff");
    const d = diffLines("# Plans\nfirst\nsecond\nend", "# Plans\nsecond\nthird\nend");
    expect(d.map((l) => `${l.kind[0]}${l.text}`)).toEqual(["s# Plans", "rfirst", "ssecond", "athird", "send"]);
  });
  it("says nothing changed when nothing did", async () => {
    const { diffLines } = await import("./diff");
    expect(diffLines("a\nb", "a\nb").every((l) => l.kind === "same")).toBe(true);
  });
});

describe("placeFor", () => {
  const folders: Record<string, Folder> = {
    p: { id: "p", name: "Projects", parentId: null, createdAt: "", updatedAt: "" },
    a: { id: "a", name: "Atlas", parentId: "p", createdAt: "", updatedAt: "" },
  };
  it("follows the vault's setting, or the rule of the nearest folder", async () => {
    const { placeFor } = await import("./attachments");
    const settings = { attachments: { where: "folder" as const, folder: "Assets / Images" } };
    expect(placeFor("a", settings, folders)).toEqual({ parentId: null, path: ["Assets", "Images"] });
    const ruled = { attachments: { ...settings.attachments, rules: [{ folderId: "p", where: "subfolder" as const, subfolder: "files" }] } };
    expect(placeFor("a", ruled, folders)).toEqual({ parentId: "a", path: ["files"] });
    expect(placeFor(null, ruled, folders)).toEqual({ parentId: null, path: ["Assets", "Images"] });
    expect(placeFor("a", { attachments: { where: "same" } }, folders)).toEqual({ parentId: "a", path: [] });
  });
});
