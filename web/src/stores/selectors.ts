import { useDeferredValue } from "react";
import { buildLinkIndex, buildTitleIndex, type LinkIndex } from "../lib/links";
import type { Note } from "../lib/types";
import { useVault } from "./vault";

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
export function currentTitles(): Map<string, Note> {
  const { structureVersion, notes } = useVault.getState();
  if (titleCache?.version !== structureVersion) titleCache = { version: structureVersion, titles: buildTitleIndex(Object.values(notes)) };
  return titleCache.titles;
}

export function useActiveNote(): Note | null {
  return useVault((s) => (s.activeNoteId ? (s.notes[s.activeNoteId] ?? null) : null));
}
