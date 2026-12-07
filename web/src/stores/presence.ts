// Who else has the vault open, and where: from the live connection (lib/live.ts).
import { useMemo } from "react";
import { create } from "zustand";
import { live, type Presence } from "../lib/live";
import { AREA_COLORS } from "./planner";
import { useSession } from "./session";

interface PresenceState {
  /** Everyone else's connections, by connection id. */
  people: Record<string, Presence>;
  /** Whether the live connection is up. */
  connected: boolean;
}

export const usePresence = create<PresenceState>()(() => ({ people: {}, connected: false }));

const me = () => useSession.getState().info?.user?.id;

live.on((m) => {
  switch (m.t) {
    case "hello":
      usePresence.setState({ connected: true, people: Object.fromEntries(m.people.map((p) => [p.conn, p])) });
      break;
    case "presence":
      usePresence.setState((s) => ({ people: { ...s.people, [m.presence.conn]: m.presence } }));
      break;
    case "left":
      usePresence.setState((s) => {
        const people = { ...s.people };
        delete people[m.conn];
        return { people };
      });
      break;
    case "disconnected":
      usePresence.setState({ connected: false, people: {} });
      break;
  }
});

/** Other people (not this person's other tabs) with a note open, one entry each. */
export function usePeopleIn(noteId: string | null): Presence[] {
  const people = usePresence((s) => s.people);
  return useMemo(() => {
    const byUser = new Map<string, Presence>();
    for (const p of Object.values(people)) if (noteId && p.note === noteId && p.user.id !== me()) byUser.set(p.user.id, p);
    return [...byUser.values()];
  }, [people, noteId]);
}

/** A colour for a person, from the areas' palette: the same person always gets the same one. */
export function colorFor(userId: string): string {
  let h = 0;
  for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AREA_COLORS[h % AREA_COLORS.length];
}
