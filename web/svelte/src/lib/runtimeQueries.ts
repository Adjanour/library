import { api } from "$lib/api";
import { queryKeys } from "$lib/queryKeys";

export const runtimeQueries = {
  bootstrap: () => ({
    queryKey: queryKeys.bootstrap,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.bootstrap(signal),
  }),
  settings: () => ({
    queryKey: queryKeys.settings,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.settings(signal),
  }),
  dashboard: () => ({
    queryKey: queryKeys.dashboard,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.readingDashboard(signal),
  }),
  queue: () => ({
    queryKey: queryKeys.queue,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.readingQueue(signal),
  }),
  collections: () => ({
    queryKey: queryKeys.collections,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.collections(signal),
  }),
  collection: (id: number) => ({
    queryKey: queryKeys.collection(id),
    queryFn: ({ signal }: { signal: AbortSignal }) => api.collection(id, signal),
  }),
  collectionItems: (id: number) => ({
    queryKey: queryKeys.collectionItems(id),
    queryFn: ({ signal }: { signal: AbortSignal }) => api.collectionItems(id, signal),
  }),
  item: (id: number) => ({ queryKey: queryKeys.item(id), queryFn: ({ signal }: { signal: AbortSignal }) => api.item(id, signal) }),
  itemEvidence: (id: number) => ({ queryKey: queryKeys.itemEvidence(id), queryFn: ({ signal }: { signal: AbortSignal }) => api.metadataEvidence(id, signal) }),
  itemSuggestions: (id: number) => ({ queryKey: queryKeys.itemSuggestions(id), queryFn: ({ signal }: { signal: AbortSignal }) => api.metadataSuggestions(id, signal) }),
  itemContentIndex: (id: number) => ({ queryKey: queryKeys.itemContentIndex(id), queryFn: ({ signal }: { signal: AbortSignal }) => api.contentIndexState(id, signal) }),
  itemRelated: (id: number) => ({ queryKey: queryKeys.itemRelated(id), queryFn: ({ signal }: { signal: AbortSignal }) => api.relatedCopies(id, signal) }),
  readingProgress: (id: number) => ({ queryKey: queryKeys.readingProgress(id), queryFn: ({ signal }: { signal: AbortSignal }) => api.readingProgress(id, signal) }),
  readingSessions: (id: number) => ({ queryKey: queryKeys.readingSessions(id), queryFn: ({ signal }: { signal: AbortSignal }) => api.readingSessions(id, signal) }),
  catalog: (query: { q: string; type: string; category: string; tag: string; purpose: string; sort: string; page: number; limit: number }) => ({
    queryKey: queryKeys.catalog(query), queryFn: ({ signal }: { signal: AbortSignal }) => api.search(query.q, query, signal), staleTime: 30_000, gcTime: 120_000,
  }),
  catalogContent: (query: string) => ({
    queryKey: queryKeys.catalogContent(query), queryFn: ({ signal }: { signal: AbortSignal }) => api.searchContent(query, 6, signal), staleTime: 30_000, gcTime: 60_000,
  }),
  metadataReview: () => ({
    queryKey: queryKeys.metadataReview,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.pendingMetadataSuggestions(signal),
  }),
  metadataReviewCount: () => ({
    queryKey: queryKeys.metadataReviewCount,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.pendingMetadataSuggestionCount(signal),
  }),
  stats: () => ({
    queryKey: queryKeys.stats,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.stats(signal),
  }),
  contentIndexStats: () => ({
    queryKey: queryKeys.contentIndexStats,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.contentIndexStats(signal),
  }),
  diagnostics: () => ({
    queryKey: queryKeys.diagnostics,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const [health, startup, epub, content] = await Promise.all([
        api.health(signal),
        api.startupDiagnostics(signal),
        api.epubDiagnostics(signal),
        api.contentIndexStats(signal),
      ]);
      return { health, startup, epub, content };
    },
  }),
};
