// What the person pinned to the top of the sidebar in the open vault: their own, kept on the server.
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "../lib/api";
import { queryClient } from "../lib/query";
import type { Pin } from "../lib/types";
import { useVault } from "./vault";

export const usePins = () => useQuery({ queryKey: ["pins"], queryFn: api.pins });

const same = (a: Pin, b: Pin) => a.kind === b.kind && a.id === b.id;

export const isPinned = (pins: Pin[] | undefined, pin: Pin) => !!pins?.some((p) => same(p, pin));

/** Replaces the pins, on screen at once and then on the server. */
async function save(next: Pin[]) {
  const before = queryClient.getQueryData<Pin[]>(["pins"]);
  queryClient.setQueryData(["pins"], next);
  try {
    queryClient.setQueryData(["pins"], await api.setPins(next));
  } catch (err) {
    queryClient.setQueryData(["pins"], before);
    useVault.getState().toast(errorMessage(err));
  }
}

/** Pins something at the end of the list, or unpins it. */
export function togglePin(pin: Pin) {
  const pins = queryClient.getQueryData<Pin[]>(["pins"]) ?? [];
  void save(isPinned(pins, pin) ? pins.filter((p) => !same(p, pin)) : [...pins, pin]);
}

/** Moves a pin up (-1) or down (1). */
export function movePin(pin: Pin, by: -1 | 1) {
  const pins = [...(queryClient.getQueryData<Pin[]>(["pins"]) ?? [])];
  const i = pins.findIndex((p) => same(p, pin));
  const j = i + by;
  if (i < 0 || j < 0 || j >= pins.length) return;
  [pins[i], pins[j]] = [pins[j], pins[i]];
  void save(pins);
}
