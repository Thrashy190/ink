// [[Links]] to what is not a note: the cards of boards by their keys (WEB-12), and events by their titles and days
// ("Team sync 2026-12-08"), a routine by its title alone. A link finds a note first, then an attachment or a page of
// the tree, then these: a note named WEB-12 wins.
import { occurs } from "./recurrence";
import type { CardRef, Day, EventRef, Linkables } from "./types";

export type PlannerTarget = { kind: "card"; card: CardRef } | { kind: "event"; event: EventRef; day: Day | null };

export interface PlannerIndex {
  /** Lower-cased key (web-12) → card. */
  cards: Map<string, CardRef>;
  /** Lower-cased "title day" → the one-off event, or the day of a routine changed alone, that day. */
  days: Map<string, EventRef>;
  /** Lower-cased title → the routines of that title. */
  routines: Map<string, EventRef[]>;
  /** Every card and event by its id, those whose names others share too. */
  byId: Map<string, CardRef | EventRef>;
}

export const emptyPlannerIndex = (): PlannerIndex => ({ cards: new Map(), days: new Map(), routines: new Map(), byId: new Map() });

export function buildPlannerIndex(l: Linkables): PlannerIndex {
  const index = emptyPlannerIndex();
  for (const c of l.cards) index.cards.set(c.key.toLowerCase(), c);
  for (const x of [...l.cards, ...l.events]) index.byId.set(x.id, x);
  for (const e of l.events) {
    if (e.repeat) {
      const key = e.title.toLowerCase();
      index.routines.set(key, [...(index.routines.get(key) ?? []), e]);
    } else {
      const key = eventName(e.title, e.day).toLowerCase();
      if (!index.days.has(key)) index.days.set(key, e);
    }
  }
  return index;
}

/** How a link names an event on a day. */
export const eventName = (title: string, day: Day) => `${title} ${day}`;

const DAY_AT_END = /^(.*\S)\s+(\d{4}-\d{2}-\d{2})$/;

/** What a link's target names among cards and events, if anything. */
export function resolvePlanner(target: string, index: PlannerIndex): PlannerTarget | null {
  const key = target.trim().toLowerCase();
  const card = index.cards.get(key);
  if (card) return { kind: "card", card };
  const once = index.days.get(key);
  if (once) return { kind: "event", event: once, day: once.day };
  const m = DAY_AT_END.exec(key);
  if (m) {
    // A day of a routine: the routine, when it happens that day
    const routine = index.routines.get(m[1])?.find((r) => occurs(r, m[2]));
    return routine ? { kind: "event", event: routine, day: m[2] } : null;
  }
  const routine = index.routines.get(key)?.[0];
  return routine ? { kind: "event", event: routine, day: null } : null;
}

/** What a link to a card shows: its key, then its title. */
export const cardLabel = (card: CardRef) => `${card.key} · ${card.title}`;
