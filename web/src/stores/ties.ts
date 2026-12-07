// Notes tied to a card or an event: a story's notes, a meeting's. One for each story or epic, and one for each day of
// an event. The first opened is made: beside its board or calendar in the tree (in its folder), or with the daily
// notes for one's own board or event.
import type { CardRef, Day, EventRef, Note, NoteTie } from "../lib/types";
import { daily, folderAt } from "./daily";
import { plannerIndex } from "./linkables";
import { useVault } from "./vault";

export const sameTie = (a: NoteTie | undefined, b: NoteTie) => !!a && a.kind === b.kind && a.id === b.id && (b.kind !== "event" || a.day === b.day);

export const tiedNote = (notes: Record<string, Note>, tie: NoteTie): Note | undefined => Object.values(notes).find((n) => sameTie(n.tie, tie));

/** Opens the notes of a card or of an event's day, making them the first time with the title given, in the folder
 * given ({ id: null } is the root) or, for one's own board or event, with the daily notes. */
export async function openTiedNote(tie: NoteTie, title: string, folder: { id: string | null } | "daily") {
  const s = useVault.getState();
  const existing = tiedNote(s.notes, tie);
  if (existing) return s.openNote(existing.id);
  const where = folder === "daily" ? ((await folderAt(daily().folder))?.id ?? null) : folder.id;
  await s.createNote({ title, folderId: where, tie, focus: "editor" });
}

/** What a tie names, from what links can name: a card, or an event (with its day). */
export function tieTarget(tie: NoteTie): { card: CardRef } | { event: EventRef; day: Day } | null {
  const found = plannerIndex().byId.get(tie.id);
  if (!found) return null;
  if (tie.kind === "event") return "day" in found ? { event: found, day: tie.day } : null;
  return "key" in found ? { card: found } : null;
}
