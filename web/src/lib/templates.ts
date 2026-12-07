// What new notes start with: the template of their folder (or of the nearest folder above with one), and each day's
// note as the vault's owners chose. {{title}}, {{date}} and {{time}} become the note's title and the moment it is made.
import { fromDay, today } from "./dates";
import type { Day, Folder, VaultSettings } from "./types";

const pad = (n: number) => String(n).padStart(2, "0");

/** A template's text with its placeholders filled in. */
export function fillTemplate(text: string, title: string, now = new Date()): string {
  const date = today();
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return text.replace(/\{\{\s*(title|date|time)\s*\}\}/g, (_, name: string) => (name === "title" ? title : name === "date" ? date : time));
}

/** The template for a new note in a folder: its own, or the nearest folder's above it; none at the root. */
export function templateFor(folderId: string | null, settings: VaultSettings, folders: Record<string, Folder>): string | null {
  const templates = new Map((settings.templates ?? []).map((t) => [t.folderId, t.content]));
  for (let id = folderId, depth = 0; id && depth < 100; id = folders[id]?.parentId ?? null, depth++) {
    const t = templates.get(id);
    if (t !== undefined) return t;
  }
  return null;
}

export const DAILY_FORMATS = ["YYYY-MM-DD", "DD-MM-YYYY", "MM-DD-YYYY", "D MMMM YYYY", "MMMM D, YYYY"] as const;
export type DailyFormat = (typeof DAILY_FORMATS)[number];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The day a note's title names in a daily notes' format, or as an ISO date (as they all were once); null for none. */
export function dailyDayOf(title: string, format: string): Day | null {
  const t = title.trim();
  const iso = (y: string, m: string, d: string) => {
    const day = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    const date = new Date(Number(y), Number(m) - 1, Number(d));
    return date.getFullYear() === Number(y) && date.getMonth() === Number(m) - 1 && date.getDate() === Number(d) ? day : null;
  };
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return iso(m[1], m[2], m[3]);
  const month = (name: string) => String(MONTHS.findIndex((x) => x.toLowerCase() === name.toLowerCase()) + 1);
  switch (format) {
    case "DD-MM-YYYY":
      if ((m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(t))) return iso(m[3], m[2], m[1]);
      break;
    case "MM-DD-YYYY":
      if ((m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(t))) return iso(m[3], m[1], m[2]);
      break;
    case "D MMMM YYYY":
      if ((m = /^(\d{1,2}) ([A-Za-z]+) (\d{4})$/.exec(t)) && month(m[2]) !== "0") return iso(m[3], month(m[2]), m[1]);
      break;
    case "MMMM D, YYYY":
      if ((m = /^([A-Za-z]+) (\d{1,2}), (\d{4})$/.exec(t)) && month(m[1]) !== "0") return iso(m[3], month(m[1]), m[2]);
      break;
  }
  return null;
}

/** A day's note title in a format: 2026-12-07, 07-12-2026, 12-07-2026, 7 December 2026 or December 7, 2026. */
export function dailyTitle(day: Day, format: string): string {
  const [y, m, d] = day.split("-");
  const month = MONTHS[fromDay(day).getMonth()];
  switch (format) {
    case "DD-MM-YYYY":
      return `${d}-${m}-${y}`;
    case "MM-DD-YYYY":
      return `${m}-${d}-${y}`;
    case "D MMMM YYYY":
      return `${Number(d)} ${month} ${y}`;
    case "MMMM D, YYYY":
      return `${month} ${Number(d)}, ${y}`;
    default:
      return day;
  }
}
