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

/** The Monday of the week day is in. */
export const startOfWeek = (day: Day) => addDays(day, 1 - weekday(day));

export const startOfMonth = (day: Day) => `${day.slice(0, 8)}01`;

/** The days a month view shows: whole weeks, Monday first, from the week of the 1st to the week of the last day. */
export function monthGrid(day: Day): Day[] {
  const first = startOfMonth(day);
  const last = addDays(addMonths(first, 1), -1);
  const days: Day[] = [];
  for (let d = startOfWeek(first); d <= last || weekday(d) !== 1; d = addDays(d, 1)) days.push(d);
  return days;
}

export const weekDays = (day: Day): Day[] => Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(day), i));

export const daysBetween = (from: Day, to: Day) => Math.round((fromDay(to).getTime() - fromDay(from).getTime()) / 86_400_000);

const formats = {
  long: new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" }),
  short: new Intl.DateTimeFormat("en", { weekday: "short", month: "short", day: "numeric" }),
  month: new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }),
  weekdayShort: new Intl.DateTimeFormat("en", { weekday: "short" }),
  dayMonth: new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }),
};

export const formatDay = (day: Day, style: keyof typeof formats = "long") => formats[style].format(fromDay(day));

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
