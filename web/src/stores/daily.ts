// Daily notes: one ordinary note per day, titled with the date ("2026-12-05") and kept in the "Daily notes" folder.
// Being ordinary notes, they can be linked ([[2026-12-05]]), searched and seen in the graph.
import { titleKey } from "../lib/markdown";
import type { Day, Note } from "../lib/types";
import { useVault } from "./vault";

export const DAILY_FOLDER = "Daily notes";

export function findDailyNote(notes: Record<string, Note>, day: Day): Note | undefined {
  const key = titleKey(day);
  return Object.values(notes).find((n) => titleKey(n.title) === key);
}

/** Opens the note for day, creating it (and the folder) the first time. */
export async function openDailyNote(day: Day) {
  const s = useVault.getState();
  const existing = findDailyNote(s.notes, day);
  if (existing) return s.openNote(existing.id);
  let folder = Object.values(s.folders).find((f) => f.parentId === null && titleKey(f.name) === titleKey(DAILY_FOLDER));
  folder ??= (await s.createFolder(DAILY_FOLDER, null)) ?? undefined;
  await s.createNote({ title: day, folderId: folder?.id ?? null, focus: "editor" });
}
