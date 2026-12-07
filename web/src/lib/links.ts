import type { Note } from "./types";
import { parseTags, parseWikiLinks, titleKey } from "./markdown";

export interface LinkIndex {
  /** Lower-cased title → note. */
  titles: Map<string, Note>;
  /** Note id → ids of the notes it links to. */
  outgoing: Map<string, Set<string>>;
  /** Note id → links to notes that don't exist yet (title key → title as written). */
  unresolved: Map<string, Map<string, string>>;
  /** Note id → ids of the notes that link to it. */
  backlinks: Map<string, Set<string>>;
  /** Note id → its tags (tag key → tag as written). */
  tags: Map<string, Map<string, string>>;
}

export function buildTitleIndex(notes: Iterable<Note>): Map<string, Note> {
  const titles = new Map<string, Note>();
  for (const note of notes) {
    const key = titleKey(note.title);
    if (!titles.has(key)) titles.set(key, note);
  }
  return titles;
}

export function buildLinkIndex(notes: Note[]): LinkIndex {
  const titles = buildTitleIndex(notes);
  const outgoing = new Map<string, Set<string>>();
  const unresolved = new Map<string, Map<string, string>>();
  const backlinks = new Map<string, Set<string>>();
  const tags = new Map<string, Map<string, string>>();

  for (const note of notes) {
    const out = new Set<string>();
    const missing = new Map<string, string>();
    for (const link of parseWikiLinks(note.content)) {
      const key = titleKey(link.target);
      const target = titles.get(key);
      if (!target) {
        if (!missing.has(key)) missing.set(key, link.target);
        continue;
      }
      if (target.id === note.id) continue;
      out.add(target.id);
      let back = backlinks.get(target.id);
      if (!back) backlinks.set(target.id, (back = new Set()));
      back.add(note.id);
    }
    outgoing.set(note.id, out);
    unresolved.set(note.id, missing);
    tags.set(note.id, new Map(parseTags(note.content).map((tag) => [tag.toLowerCase(), tag])));
  }
  return { titles, outgoing, unresolved, backlinks, tags };
}

/** The places in `source` that link to the note titled `targetTitle`. */
export function linksTo(source: Note, targetTitle: string) {
  const key = titleKey(targetTitle);
  return parseWikiLinks(source.content).filter((link) => titleKey(link.target) === key);
}
