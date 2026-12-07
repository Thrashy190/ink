// Daily notes: one ordinary note per day, in the folder and with the title the vault's owners chose (by default
// "2026-12-05" in "Daily notes"), starting with their template. Being ordinary notes, they can be linked
// ([[2026-12-05]]), searched and seen in the graph.
import { titleKey } from "../lib/markdown";
import { dailyTitle, fillTemplate } from "../lib/templates";
import type { Day, Folder, Note } from "../lib/types";
import { useVault } from "./vault";

/** The vault's choice of folder, title format and template for daily notes. */
export const daily = () => useVault.getState().settings.daily ?? { folder: "Daily notes", format: "YYYY-MM-DD", template: "" };

/** A day's note: titled as the vault titles them now, or as an ISO date (as they all were before). */
export function findDailyNote(notes: Record<string, Note>, day: Day): Note | undefined {
  const keys = new Set([titleKey(dailyTitle(day, daily().format)), titleKey(day)]);
  return Object.values(notes).find((n) => keys.has(titleKey(n.title)));
}

/** The folder at a path ("Journal/Days"), made where it is missing. */
export async function folderAt(path: string): Promise<Folder | null> {
  let parentId: string | null = null;
  let folder: Folder | null = null;
  for (const name of path.split("/").map((p) => p.trim()).filter(Boolean)) {
    const s = useVault.getState();
    const under: string | null = parentId;
    folder = Object.values(s.folders).find((f) => f.parentId === under && titleKey(f.name) === titleKey(name)) ?? (await s.createFolder(name, under));
    if (!folder) return null;
    parentId = folder.id;
  }
  return folder;
}

/** Opens the note for day, creating it (and its folder) the first time. */
export async function openDailyNote(day: Day) {
  const s = useVault.getState();
  const existing = findDailyNote(s.notes, day);
  if (existing) return s.openNote(existing.id);
  const { folder, format, template } = daily();
  const title = dailyTitle(day, format);
  const where = await folderAt(folder);
  await s.createNote({ title, folderId: where?.id ?? null, content: template ? fillTemplate(template, title) : "", focus: "editor" });
}
