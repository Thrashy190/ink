// A list of tasks written in a note as a ```tasks block, one filter a line:
//
//   ```tasks
//   area: Work
//   day: this week
//   folder: Projects
//   ```
//
// area keeps the tasks of those areas (several, with commas); day, those of a day or a week (today when left out);
// folder, what lives in a folder of the notes tree and those inside it (tasks have none: the stories of its boards and
// the dated checkboxes of its notes). Each filter given must hold.
import { addDays, startOfWeek, type WeekStart } from "./dates";
import type { Day } from "./types";

export interface TaskQuery {
  /** Names of areas, as written; none: any. */
  areas: string[];
  from: Day;
  to: Day;
  /** How the days were written, to show: "today", "this week"… */
  days: string;
  /** A folder's path ("Projects/Atlas") or name; null: anywhere. */
  folder: string | null;
  /** The lines that say nothing it knows. */
  problems: string[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseTaskQuery(source: string, today: Day, weekStart: WeekStart = 1): TaskQuery {
  const q: TaskQuery = { areas: [], from: today, to: today, days: "today", folder: null, problems: [] };
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(\w+)\s*:\s*(.*)$/.exec(line);
    const key = m?.[1].toLowerCase();
    const value = m?.[2].trim() ?? "";
    if (key === "area" || key === "areas") {
      q.areas = value
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean);
    } else if (key === "folder") {
      q.folder = value.replace(/^\/+|\/+$/g, "") || null;
    } else if (key === "day" || key === "days") {
      const range = dayRange(value.toLowerCase(), today, weekStart);
      if (range) [q.from, q.to, q.days] = [range[0], range[1], value.toLowerCase()];
      else q.problems.push(line);
    } else q.problems.push(line);
  }
  return q;
}

/** The days a day filter says: one, or a week. */
function dayRange(value: string, today: Day, weekStart: WeekStart): [Day, Day] | null {
  if (value === "today") return [today, today];
  if (value === "tomorrow") return [addDays(today, 1), addDays(today, 1)];
  if (value === "yesterday") return [addDays(today, -1), addDays(today, -1)];
  if (value === "this week" || value === "next week") {
    const first = addDays(startOfWeek(today, weekStart), value === "next week" ? 7 : 0);
    return [first, addDays(first, 6)];
  }
  if (DATE.test(value)) return [value, value];
  return null;
}

/** Whether a folder's path ("Projects / Atlas", as the tree writes it) is the one asked for, or inside it. */
export function inFolder(path: string[], wanted: string): boolean {
  const want = wanted.split("/").map((p) => p.trim().toLowerCase()).filter(Boolean);
  const have = path.map((p) => p.toLowerCase());
  // A whole path from the root, or a folder's name anywhere along it
  if (want.length > 1) return want.every((p, i) => have[i] === p);
  return have.includes(want[0] ?? "");
}
