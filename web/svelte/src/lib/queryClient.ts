import { QueryClient } from "@tanstack/svelte-query";

/**
 * Runtime data changes through explicit commands, so queries remain fresh until
 * a command invalidates them. This avoids focus-driven churn in the desktop app.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Infinity,
      gcTime: 15 * 60 * 1_000,
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
  },
});
