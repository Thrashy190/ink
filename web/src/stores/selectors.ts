import { useDeferredValue } from "react";
import { buildLinkIndex, buildTitleIndex, type LinkIndex } from "../lib/links";
import type { Attachment, Note } from "../lib/types";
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
let fileCache: { version: number; files: Map<string, Attachment> } | null = null;

/** The open vault's attachments by name, in lower case: what ![[name]] finds. */
export function currentFiles(): Map<string, Attachment> {
  const { structureVersion, attachments } = useVault.getState();
  if (fileCache?.version !== structureVersion) fileCache = { version: structureVersion, files: new Map(Object.values(attachments).map((a) => [a.name.toLowerCase(), a])) };
  return fileCache.files;
}

export function currentTitles(): Map<string, Note> {
  const { structureVersion, notes } = useVault.getState();
  if (titleCache?.version !== structureVersion) titleCache = { version: structureVersion, titles: buildTitleIndex(Object.values(notes)) };
  return titleCache.titles;
}

export function useActiveNote(): Note | null {
  return useVault((s) => (s.activeNoteId ? (s.notes[s.activeNoteId] ?? null) : null));
}
