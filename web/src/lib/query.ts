import { QueryClient } from "@tanstack/react-query";

/** Server data for the planner (areas, tasks, events, boards). Notes live in stores/vault.ts instead. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 15_000, refetchOnWindowFocus: true },
  },
});
