// The cards and events [[links]] can name, kept for the editor and the graph, which read them as they draw: loaded
// with the vault, and again whenever boards or events change, here or elsewhere (their react-query keys are
// invalidated then). Each load redraws what depends on the tree's structure.
import { QueryObserver } from "@tanstack/react-query";
import { api } from "../lib/api";
import { buildPlannerIndex, emptyPlannerIndex, type PlannerIndex, type PlannerTarget, resolvePlanner } from "../lib/plannerLinks";
import { queryClient } from "../lib/query";
import type { Linkables } from "../lib/types";
import { useVault } from "./vault";

const KEY = ["linkables"] as const;
/** What changes the cards and events links can name. */
const SOURCES = new Set(["board", "boards", "events", "calendars"]);

let index: PlannerIndex = emptyPlannerIndex();
let observer: QueryObserver<Linkables> | null = null;
let stop: (() => void) | null = null;
let soon: ReturnType<typeof setTimeout> | undefined;

queryClient.getQueryCache().subscribe((e) => {
  if (e.type !== "updated" || e.action.type !== "invalidate" || !SOURCES.has(String(e.query.queryKey[0]))) return;
  // Several changes in a row load it once
  clearTimeout(soon);
  soon = setTimeout(() => void queryClient.invalidateQueries({ queryKey: KEY }), 250);
});

function start() {
  if (observer) return;
  observer = new QueryObserver<Linkables>(queryClient, { queryKey: KEY, queryFn: api.linkables, staleTime: 60_000 });
  stop = observer.subscribe((result) => {
    if (!result.data) return;
    index = buildPlannerIndex(result.data);
    // Links that start or stop resolving redraw, as when a note is made or renamed
    useVault.setState((s) => ({ structureVersion: s.structureVersion + 1 }));
  });
}

/** Forgets the open vault's, when another opens: the next call loads that one's. */
export function resetLinkables() {
  stop?.();
  stop = observer = null;
  index = emptyPlannerIndex();
}

/** The cards and events links can name, as last loaded; loading starts with the first call. */
export function plannerIndex(): PlannerIndex {
  start();
  return index;
}

/** What a link's target names among the cards and events, if anything. */
export const plannerTarget = (target: string): PlannerTarget | null => resolvePlanner(target, plannerIndex());
