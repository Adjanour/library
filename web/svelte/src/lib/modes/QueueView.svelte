<script lang="ts">
  import { createMutation, createQuery } from "@tanstack/svelte-query";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import Skeleton from "$lib/components/Skeleton.svelte";
  import { api, type ReadingQueueItem } from "$lib/api";
  import { invalidate } from "$lib/queryInvalidation";
  import { runtimeQueries } from "$lib/runtimeQueries";
  import { toast } from "$lib/toast.svelte";

  let { returnTo = "/library?mode=find&rail=queue" }: { returnTo?: string } = $props();

  const queueQuery = createQuery(runtimeQueries.queue());
  const queue = $derived($queueQuery.data ?? []);
  const loading = $derived($queueQuery.isPending);
  const error = $derived($queueQuery.error?.message ?? "");
  const removeMutation = createMutation<void, Error, number>({
    mutationFn: async (id) => { await api.removeFromQueue(id); },
    onSuccess: () => invalidate.queue(),
  });
  const reorderMutation = createMutation<void, Error, number[]>({
    mutationFn: async (ids) => { await api.reorderQueue(ids); },
    onSuccess: () => invalidate.queue(),
  });
  function remove(item: ReadingQueueItem) {
    $removeMutation.mutate(item.id, { onSuccess: () => toast(`Removed “${item.title}” from the queue`) });
  }
  async function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= queue.length) return;
    const next = [...queue];
    [next[index], next[target]] = [next[target], next[index]];
    try { await $reorderMutation.mutateAsync(next.map((item) => item.id)); }
    catch { await $queueQuery.refetch(); }
  }
</script>

{#if error}
  <EmptyState title="Queue unavailable" message={error} actionLabel="Retry" actionHref={returnTo} />
{:else if loading}
  <div class="space-y-2" aria-hidden="true">
    {#each [0, 1, 2, 3] as _}
      <div class="flex items-center gap-3 rounded-lg border border-border bg-surface-1 p-4">
        <Skeleton className="h-4 w-4 rounded" />
        <div class="min-w-0 flex-1 space-y-1.5"><Skeleton className="h-3 w-1/3 rounded" /><Skeleton className="h-2 w-1/4 rounded" /></div>
      </div>
    {/each}
  </div>
{:else if queue.length === 0}
  <EmptyState title="Your queue is empty" message="Add books from All Library to build your next reading list." actionHref="/library" />
{:else}
  <ol class="space-y-2" aria-label="Reading queue">
    {#each queue as item, index (item.id)}
      <li class="flex items-center gap-3 rounded-lg border border-border bg-surface-1 p-4">
        <span class="w-6 text-center text-sm tabular-nums text-text-secondary">{index + 1}</span>
        <div class="min-w-0 flex-1">
          {#if item.item_id}
            <a class="block truncate text-sm font-medium text-text-primary hover:text-accent" href={`/reader/${item.item_id}?returnTo=${encodeURIComponent(returnTo)}`}>{item.title}</a>
          {:else}
            <span class="block truncate text-sm">{item.title}</span>
          {/if}
          <p class="truncate text-xs text-text-secondary">{item.author || "Unknown author"}</p>
        </div>
        <div class="flex shrink-0 gap-1">
          <button class="ui-button px-2 py-1 text-xs" aria-label="Move up" disabled={index === 0} onclick={() => void move(index, -1)}>↑</button>
          <button class="ui-button px-2 py-1 text-xs" aria-label="Move down" disabled={index === queue.length - 1} onclick={() => void move(index, 1)}>↓</button>
          <button class="ui-danger rounded-md px-2 py-1 text-xs font-medium" aria-label={`Remove ${item.title}`} onclick={() => void remove(item)}>Remove</button>
        </div>
      </li>
    {/each}
  </ol>
{/if}
