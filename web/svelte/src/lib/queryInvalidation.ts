import { queryClient } from "$lib/queryClient";
import { queryKeys } from "$lib/queryKeys";

export const invalidate = {
  queue: () => Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.queue }),
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
  ]),
  reading: (itemId: number) => Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
    queryClient.invalidateQueries({ queryKey: queryKeys.item(itemId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.readingProgress(itemId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.readingSessions(itemId) }),
  ]),
  collection: (collectionId: number) => Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.collections }),
    queryClient.invalidateQueries({ queryKey: queryKeys.collection(collectionId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.collectionItems(collectionId) }),
  ]),
  item: (itemId: number) => Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.item(itemId) }),
    queryClient.invalidateQueries({ queryKey: ["catalog"] }),
    queryClient.invalidateQueries({ queryKey: queryKeys.metadataReview }),
    queryClient.invalidateQueries({ queryKey: queryKeys.metadataReviewCount }),
  ]),
  scan: () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["catalog"] }),
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
    queryClient.invalidateQueries({ queryKey: queryKeys.collections }),
    queryClient.invalidateQueries({ queryKey: queryKeys.metadataReview }),
  ]),
};
