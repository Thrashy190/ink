// Days as the person sees them: "2026-12-05", in their own time zone. Everything here works on local dates, never on
// UTC, so a task planned for today stays today late at night.
import type { Day } from "./types";

const pad = (n: number) => String(n).padStart(2, "0");

export const toDay = (d: Date): Day => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Noon avoids the hour that daylight saving time adds or removes around midnight. */
export const fromDay = (day: Day): Date => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
};

export const today = (): Day => toDay(new Date());

export const addDays = (day: Day, n: number): Day => {
  const d = fromDay(day);
  d.setDate(d.getDate() + n);
  return toDay(d);
};

export const addMonths = (day: Day, n: number): Day => {
  const d = fromDay(day);
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1, 12);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d.getDate(), last));
  return toDay(target);
};

/** ISO weekday: Monday is 1, Sunday is 7. */
export const weekday = (day: Day) => fromDay(day).getDay() || 7;

/** The ISO weekday weeks start on, as each person chooses: Monday (1), Saturday (6) or Sunday (7). */
export type WeekStart = 1 | 6 | 7;

/** The first day of the week day is in. */
export const startOfWeek = (day: Day, first: WeekStart = 1) => addDays(day, -((weekday(day) - first + 7) % 7));

/** The ISO weekdays in the order a week shows them: [7, 1, 2, 3, 4, 5, 6] when it starts on Sunday. */
export const weekOrder = (first: WeekStart = 1) => Array.from({ length: 7 }, (_, i) => ((first - 1 + i) % 7) + 1);

export const startOfMonth = (day: Day) => `${day.slice(0, 8)}01`;

/** The days a month view shows: whole weeks, from the week of the 1st to the week of the last day. */
export function monthGrid(day: Day, first: WeekStart = 1): Day[] {
  const start = startOfMonth(day);
  const last = addDays(addMonths(start, 1), -1);
  const days: Day[] = [];
  for (let d = startOfWeek(start, first); d <= last || weekday(d) !== first; d = addDays(d, 1)) days.push(d);
  return days;
}

export const weekDays = (day: Day, first: WeekStart = 1): Day[] => Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(day, first), i));

export const daysBetween = (from: Day, to: Day) => Math.round((fromDay(to).getTime() - fromDay(from).getTime()) / 86_400_000);

const formats = {
  long: new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" }),
  short: new Intl.DateTimeFormat("en", { weekday: "short", month: "short", day: "numeric" }),
  month: new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }),
  weekdayShort: new Intl.DateTimeFormat("en", { weekday: "short" }),
  dayMonth: new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }),
  dayMonthYear: new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }),
};

export const formatDay = (day: Day, style: keyof typeof formats = "long") => formats[style].format(fromDay(day));

/** Some days, as short as they read: "Dec 7 – 13, 2026", "Dec 28, 2026 – Jan 3, 2027". */
export const formatDays = (from: Day, to: Day) => formats.dayMonthYear.formatRange(fromDay(from), fromDay(to));

/** "Today", "Yesterday", "Tomorrow", "Mon" within a week, or "Dec 5". */
export function relativeDay(day: Day, now: Day = today()): string {
  const diff = daysBetween(now, day);
  if (diff === 0) return "Today";
  if (diff === -1) return "Yesterday";
  if (diff === 1) return "Tomorrow";
  if (diff > 1 && diff < 7) return formats.weekdayShort.format(fromDay(day));
  return formats.dayMonth.format(fromDay(day));
}

/** Minutes since midnight of "09:30". */
export const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

export const clock = (mins: number) => `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`;

/** How each person reads times: "14:30", or "2:30 PM". */
export type ClockStyle = "24h" | "12h";

const half = (clock: string) => (Number(clock.slice(0, 2)) < 12 ? "AM" : "PM");
const twelve = (clock: string) => `${Number(clock.slice(0, 2)) % 12 || 12}:${clock.slice(3, 5)}`;

/** A wall-clock time ("14:30") as the person reads it. */
export const showTime = (clock: string, style: ClockStyle) => (style === "24h" ? clock : `${twelve(clock)} ${half(clock)}`);

/** From one time to another: "09:00–10:30", "9:00–10:30 AM" or "11:30 AM–1:00 PM". */
export function showSpan(from: string, to: string, style: ClockStyle): string {
  if (style === "24h") return `${from}–${to}`;
  return half(from) === half(to) ? `${twelve(from)}–${twelve(to)} ${half(to)}` : `${showTime(from, style)}–${showTime(to, style)}`;
}

/** A time as someone types it, on either clock: "9", "930", "9:30", "21:30", "9:30 pm", "9p", "12am". Null when it
 * is not one. */
export function parseTime(text: string): string | null {
  const m = /^(\d{1,2})(?::?(\d{2}))?\s*(a|am|p|pm)?$/.exec(text.trim().toLowerCase().replace(/\./g, ""));
  if (!m) return null;
  let hour = Number(m[1]);
  const mins = m[2] ? Number(m[2]) : 0;
  if (mins > 59) return null;
  if (m[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (m[3].startsWith("p") ? 12 : 0);
  } else if (hour > 23) return null;
  return clock(hour * 60 + mins);
}

/** The mark of an hour on a day's grid: "13:00", or "1 PM". */
export const showHour = (hour: number, style: ClockStyle) => (style === "24h" ? clock(hour * 60) : `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`);
