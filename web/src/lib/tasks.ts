// What a task means on a given day: whether it happens, whether it is done, and what Today shows.
import { weekday } from "./dates";
import { occurs } from "./recurrence";
import type { Area, Day, Task } from "./types";

export const repeats = (task: Task) => task.repeat !== "";

/** Whether a repeating task happens on day (until its last day, when it has one). A one-off task "happens" on the day
 * it is planned for. */
export const occursOn = (task: Task, day: Day): boolean => occurs(task, day);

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

/** "weekly" on its own means: every week on the weekday of the task's day. */
export const repeatRule = (choice: string, day: Day) => (choice === "weekly" ? `weekly:${weekday(day)}` : choice);

export { describeRepeat } from "./recurrence";
