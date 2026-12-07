// When something that repeats happens: a task or a routine (an event that repeats). A rule is "" (once), "daily",
// "every:3" (every 3 days from the first), "weekly:1,3,5" (ISO weekdays, Monday is 1) or "monthly" (on the first
// day's date; the 31st falls on the last day of shorter months). It starts on day and, with until, ends then.
import { fromDay, weekday } from "./dates";
import type { Day } from "./types";

export interface Repeating {
  day: Day;
  repeat: string;
  until?: Day | null;
  /** Days it does not happen after all (a routine's, deleted or changed alone). */
  skips?: Day[];
  /** The last of several days something that does not repeat lasts (an event's). */
  lastDay?: Day | null;
}

const DAY_MS = 86_400_000;
const daysBetween = (a: Day, b: Day) => Math.round((fromDay(b).getTime() - fromDay(a).getTime()) / DAY_MS);

/** Whether it happens on day. Something that does not repeat happens on its own day. */
export function occurs(r: Repeating, day: Day): boolean {
  if (day < r.day || (r.until && day > r.until) || r.skips?.includes(day)) return false;
  const rule = r.repeat;
  if (rule === "") return day <= (r.lastDay ?? r.day);
  if (rule === "daily") return true;
  if (rule.startsWith("every:")) return daysBetween(r.day, day) % Number(rule.slice(6)) === 0;
  if (rule.startsWith("weekly:")) return rule.slice(7).split(",").map(Number).includes(weekday(day));
  if (rule === "monthly") {
    const want = Number(r.day.slice(8));
    const date = fromDay(day);
    const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    return date.getDate() === Math.min(want, last);
  }
  return false;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** A rule in words: "Every 3 days", "Mon, Wed, Fri". */
export function describeRepeat(rule: string, until?: Day | null): string {
  let text = "";
  if (rule === "daily") text = "Every day";
  else if (rule === "monthly") text = "Every month";
  else if (rule === "weekly:1,2,3,4,5") text = "Monday to Friday";
  else if (rule.startsWith("every:")) text = `Every ${rule.slice(6)} days`;
  else if (rule.startsWith("weekly:")) {
    const days = rule.slice(7).split(",");
    text = days.length === 1 ? `Every ${WEEKDAY_NAMES[Number(days[0]) - 1]}` : days.map((d) => WEEKDAYS[Number(d) - 1]).join(", ");
  }
  return text && until ? `${text}, until ${until}` : text;
}

/** The kinds of rule a person picks from, and how a rule reads back into one. */
export type RepeatKind = "" | "daily" | "weekdays" | "weekly" | "every" | "days" | "monthly";

export function kindOf(rule: string): RepeatKind {
  if (rule === "" || rule === "daily" || rule === "monthly") return rule;
  if (rule === "weekly:1,2,3,4,5") return "weekdays";
  if (rule.startsWith("every:")) return "every";
  if (rule.startsWith("weekly:")) return rule.slice(7).includes(",") ? "days" : "weekly";
  return "";
}
