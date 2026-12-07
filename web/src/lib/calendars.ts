import type { Area, Calendar, CalendarEvent } from "./types";

/** The key the calendars hidden in the vault store use for a person's own events, outside any calendar page. */
export const MY_EVENTS = "mine";

/** Whether an event shows: on a calendar page, only that calendar's; elsewhere, unless its calendar is hidden. */
export function shownEvent(e: CalendarEvent, page: string | null, hidden: Record<string, true>): boolean {
  return page ? e.calendarId === page : !hidden[e.calendarId ?? MY_EVENTS];
}

/** An event's colour: its calendar's, or its area's for one of a person's own. */
export function eventColor(e: CalendarEvent, areas: Area[], calendars: Record<string, Calendar>, fallback = "var(--ink-accent)"): string {
  if (e.calendarId) return calendars[e.calendarId]?.color ?? fallback;
  return areas.find((a) => a.id === e.areaId)?.color ?? fallback;
}
