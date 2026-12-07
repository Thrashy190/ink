import { useDeferredValue } from "react";
import { buildLinkIndex, buildTitleIndex, type LinkIndex } from "../lib/links";
import type { Attachment, Note } from "../lib/types";
import { cardLabel, eventName } from "../lib/plannerLinks";
import { plannerTarget } from "./linkables";
import { type PageKind, useVault } from "./vault";

let linkCache: { notes: Record<string, Note>; index: LinkIndex } | null = null;

/** The link index for a notes object, built once per change and shared by every caller. */
export function getLinkIndex(notes: Record<string, Note>): LinkIndex {
  if (linkCache?.notes !== notes) linkCache = { notes, index: buildLinkIndex(Object.values(notes)) };
  return linkCache.index;
}

/** Links, backlinks and tags. Lags a little behind typing so the editor stays responsive. */
export function useLinkIndex(): { index: LinkIndex; notes: Record<string, Note> } {
  const notes = useDeferredValue(useVault((s) => s.notes));
  return { index: getLinkIndex(notes), notes };
}

let titleCache: { version: number; titles: Map<string, Note> } | null = null;

/** Title → note, rebuilt only when notes are created, renamed or deleted. Used by the editor while typing. */
let fileCache: { version: number; files: Map<string, Attachment> } | null = null;

/** The open vault's attachments by name, in lower case: what ![[name]] finds. */
export function currentFiles(): Map<string, Attachment> {
  const { structureVersion, attachments } = useVault.getState();
  if (fileCache?.version !== structureVersion) fileCache = { version: structureVersion, files: new Map(Object.values(attachments).map((a) => [a.name.toLowerCase(), a])) };
  return fileCache.files;
}

let pageCache: { version: number; pages: Map<string, PageRef> } | null = null;

/** A board, calendar or diagram of the tree, as ![[its name]] finds it. */
export interface PageRef {
  kind: PageKind;
  id: string;
  name: string;
}

/** The open vault's boards, calendars and diagrams in the tree by name, in lower case (a board first, then a calendar,
 * when they share one). */
export function currentPages(): Map<string, PageRef> {
  const { structureVersion, boardPages, calendars, diagrams } = useVault.getState();
  if (pageCache?.version !== structureVersion) {
    const pages = new Map<string, PageRef>();
    for (const d of Object.values(diagrams)) pages.set(d.name.toLowerCase(), { kind: "diagram", id: d.id, name: d.name });
    for (const c of Object.values(calendars)) pages.set(c.name.toLowerCase(), { kind: "calendar", id: c.id, name: c.name });
    for (const b of Object.values(boardPages)) pages.set(b.name.toLowerCase(), { kind: "board", id: b.id, name: b.name });
    pageCache = { version: structureVersion, pages };
  }
  return pageCache.pages;
}

/** Where a link that is not to a note or an attachment leads, as a node of the graph: a page of the tree, a card or an
 * event (one of a routine's days, or the routine). */
export function graphDestination(target: string): { id: string; label: string } | null {
  const page = currentPages().get(target.toLowerCase());
  if (page) return { id: `${page.kind}:${page.id}`, label: page.name };
  const p = plannerTarget(target);
  if (p?.kind === "card") return { id: `card:${p.card.id}`, label: cardLabel(p.card) };
  if (p?.kind === "event") return p.day ? { id: `event:${p.event.id}:${p.day}`, label: eventName(p.event.title, p.day) } : { id: `event:${p.event.id}`, label: p.event.title };
  return null;
}

export function currentTitles(): Map<string, Note> {
  const { structureVersion, notes } = useVault.getState();
  if (titleCache?.version !== structureVersion) titleCache = { version: structureVersion, titles: buildTitleIndex(Object.values(notes)) };
  return titleCache.titles;
}

export function useActiveNote(): Note | null {
  return useVault((s) => (s.activeNoteId ? (s.notes[s.activeNoteId] ?? null) : null));
}
