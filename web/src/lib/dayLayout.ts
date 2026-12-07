// Where the timed events of one day go in its column, as Google Calendar lays them out: events that start close together
// share the width side by side; one that starts later, inside another, is drawn over it, moved a little to the right,
// so a short meeting in the middle of a work day leaves the work day its width.

/** What the layout needs of an event: its id and minutes from midnight. */
export interface Span {
  id: string;
  start: number;
  end: number;
}

/** Where an event goes: its nesting level (each moves it INDENT pixels right), its place among the events beside it
 * (index of count), and its stacking order. */
export interface Place {
  level: number;
  index: number;
  count: number;
  z: number;
}

/** Events that start less than this many minutes apart go side by side; later ones are drawn over. */
export const SIDE_BY_SIDE = 30;
/** How far right each level of nesting moves an event, in pixels. */
export const INDENT = 14;
/** The deepest nesting drawn: more would leave no room for the title. */
const MAX_LEVEL = 4;

interface Box extends Span {
  level: number;
  group: Box[];
}

export function layoutDay(events: Span[]): Map<string, Place> {
  // Earlier first; of two that start together, the longer first, so it sits on the left
  const sorted = [...events].sort((a, b) => a.start - b.start || b.end - a.end);
  const placed: Box[] = [];
  for (const e of sorted) {
    const over = placed.filter((p) => p.start < e.end && e.start < p.end);
    const peers = over.filter((p) => e.start - p.start < SIDE_BY_SIDE).sort((a, b) => b.level - a.level);
    const box: Box = { ...e, level: 0, group: [] };
    if (peers.length > 0) {
      box.level = peers[0].level;
      box.group = peers[0].group;
    } else {
      box.level = over.length ? Math.min(Math.max(...over.map((p) => p.level)) + 1, MAX_LEVEL) : 0;
      box.group = [];
    }
    box.group.push(box);
    placed.push(box);
  }
  return new Map(placed.map((b, i) => [b.id, { level: b.level, index: b.group.indexOf(b), count: b.group.length, z: i + 1 }]));
}

/** The CSS left and width of a place in the day's column, leaving gap pixels between events side by side. */
export function placeStyle({ level, index, count }: Place, gap = 2): { left: string; width: string } {
  const indent = level * INDENT;
  return {
    left: `calc(${indent}px + (100% - ${indent}px) * ${index / count} + 1px)`,
    width: `calc((100% - ${indent}px) / ${count} - ${gap + 1}px)`,
  };
}
