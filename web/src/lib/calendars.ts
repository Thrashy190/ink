import { textOn } from "./palette";
import type { Area, Calendar, CalendarEvent } from "./types";

/** The key the calendars hidden in the vault store use for a person's own events, outside any calendar page. */
export const MY_EVENTS = "mine";

/** Whether an event shows: on a calendar page, only that calendar's; elsewhere, unless its calendar is hidden. */
export function shownEvent(e: CalendarEvent, page: string | null, hidden: Record<string, true>): boolean {
  return page ? e.calendarId === page : !hidden[e.calendarId ?? MY_EVENTS];
}

/** An event's colour: its own, or else its calendar's, or its area's for one of a person's own. */
export function eventColor(e: CalendarEvent, areas: Area[], calendars: Record<string, Calendar>, fallback = "var(--ink-accent)"): string {
  return e.color ?? defaultColor(e, areas, calendars) ?? fallback;
}

/** The colour an event takes without one of its own: its calendar's, or its area's; none without either. */
export function defaultColor(e: Pick<CalendarEvent, "calendarId" | "areaId">, areas: Area[], calendars: Record<string, Calendar>): string | undefined {
  if (e.calendarId) return calendars[e.calendarId]?.color;
  return areas.find((a) => a.id === e.areaId)?.color;
}

/** How an event's card is filled, whole, and the text on it: with its colour, or the brand's without one. */
export function eventFill(e: CalendarEvent, areas: Area[], calendars: Record<string, Calendar>): { background: string; color: string } {
  const color = eventColor(e, areas, calendars, "");
  return color ? { background: color, color: textOn(color) } : { background: "var(--ink-brand)", color: "white" };
}
