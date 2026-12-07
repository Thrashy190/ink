// What a task means on a given day: whether it happens, whether it is done, and what Today shows.
import { fromDay, weekday } from "./dates";
import type { Area, Day, Task } from "./types";

export const repeats = (task: Task) => task.repeat !== "";

/** Whether a repeating task happens on day. A one-off task "happens" on the day it is planned for. */
export function occursOn(task: Task, day: Day): boolean {
  if (day < task.day) return false;
  if (!repeats(task)) return day === task.day;
  if (task.repeat === "daily") return true;
  if (task.repeat === "monthly") {
    // The 31st of a month happens on the last day of shorter months
    const want = Number(task.day.slice(8));
    const date = fromDay(day);
    const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    return date.getDate() === Math.min(want, last);
  }
  if (task.repeat.startsWith("weekly:")) return task.repeat.slice(7).split(",").map(Number).includes(weekday(day));
  return false;
}

export const doneOn = (task: Task, day: Day) => (repeats(task) ? task.checks.includes(day) : task.doneOn !== null);

/** A one-off task from before `day` that is still not done: it carries over until it is. */
export const isOverdue = (task: Task, day: Day) => !repeats(task) && task.doneOn === null && task.day < day;

/** Whether a task belongs on a day's list: planned for it, carried over to it (only to today), or done on it. */
export function onDay(task: Task, day: Day, today: Day): boolean {
  if (repeats(task)) return occursOn(task, day);
  if (task.doneOn !== null) return task.doneOn === day;
  return task.day === day || (day === today && task.day < today);
}

export interface AreaGroup {
  area: Area | null;
  tasks: Task[];
}

/**
 * A day's tasks grouped by area, in the areas' order, with tasks that have no area last. Within each group: what is
 * still to do first (carried-over ones before the rest), then what is done.
 */
export function groupByArea(tasks: Task[], areas: Area[], day: Day): AreaGroup[] {
  const rank = (t: Task) => (doneOn(t, day) ? 2 : isOverdue(t, day) ? 0 : 1);
  const sorted = [...tasks].sort((a, b) => rank(a) - rank(b) || a.position - b.position);
  const known = new Set(areas.map((a) => a.id));
  const groups: AreaGroup[] = areas.map((area) => ({ area, tasks: sorted.filter((t) => t.areaId === area.id) }));
  groups.push({ area: null, tasks: sorted.filter((t) => !t.areaId || !known.has(t.areaId)) });
  return groups;
}

export const REPEAT_CHOICES: { value: string; label: string }[] = [
  { value: "", label: "Does not repeat" },
  { value: "daily", label: "Every day" },
  { value: "weekly:1,2,3,4,5", label: "Every weekday" },
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
];

/** "weekly" on its own means: every week on the weekday of the task's day. */
export const repeatRule = (choice: string, day: Day) => (choice === "weekly" ? `weekly:${weekday(day)}` : choice);

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function describeRepeat(rule: string): string {
  if (rule === "daily") return "Every day";
  if (rule === "monthly") return "Every month";
  if (rule === "weekly:1,2,3,4,5") return "Weekdays";
  if (rule.startsWith("weekly:")) return `Every ${rule.slice(7).split(",").map((d) => WEEKDAYS[Number(d) - 1]).join(", ")}`;
  return "";
}
