<script lang="ts">
  import { goto } from '$app/navigation';
  import { onMount } from 'svelte';
  import { createQuery } from '@tanstack/svelte-query';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import Skeleton from '$lib/components/Skeleton.svelte';
  import { runtimeQueries } from '$lib/runtimeQueries';
  const dashboardQuery = createQuery(runtimeQueries.dashboard());
  const settingsQuery = createQuery(runtimeQueries.settings());
  const dashboard = $derived($dashboardQuery.data ?? null);
  const error = $derived($dashboardQuery.error?.message ?? $settingsQuery.error?.message ?? '');
  // Progress bars spring to their value shortly after the cards mount.
  let barsMounted = $state(false);
  onMount(() => requestAnimationFrame(() => (barsMounted = true)));
  $effect(() => {
    if ($settingsQuery.data?.smoke_item_id) void goto(`/reader/${$settingsQuery.data.smoke_item_id}`);
  });

  function metaLine(entry: NonNullable<typeof dashboard>['currently_reading'][number]) {
    return [`${Math.round(entry.progress.progress_percent)}%`, entry.item.authors || ''].filter(Boolean).join(' · ');
  }
</script>

{#if error}
  <EmptyState title="Library runtime unavailable" message={error} actionLabel="Retry" actionHref="/continue" />
{:else if !dashboard}
  <div class="grid gap-4 md:grid-cols-2" aria-hidden="true">
    {#each [0, 1] as _}
      <div class="flex gap-4 rounded-xl border border-border bg-surface-1 p-6">
        <Skeleton className="h-24 w-16 shrink-0 rounded" />
        <div class="min-w-0 flex-1">
          <Skeleton className="h-2.5 w-16 rounded" />
          <Skeleton className="mt-3 h-5 w-2/3 rounded" />
          <Skeleton className="mt-2 h-3 w-1/3 rounded" />
          <Skeleton className="mt-4 h-1 w-full rounded" />
        </div>
      </div>
    {/each}
  </div>
{:else if dashboard.currently_reading.length === 0}
  <EmptyState title="Nothing in progress" message="Choose a book from your library or add one to the queue when you are ready." />
{:else}
  <div class="grid gap-4 md:grid-cols-2">
    {#each dashboard.currently_reading as entry}
      <a
        class="library-fade-in clickable-card group flex gap-4 rounded-xl border border-border bg-surface-1 p-5 transition-colors hover:bg-surface-2"
        href={`/reader/${entry.item.id}?returnTo=${encodeURIComponent('/continue')}`}
      >
        <span class="block h-24 w-16 shrink-0 overflow-hidden rounded-md border border-border {entry.item.filename?.toLowerCase().endsWith('.pdf') ? 'bg-[#f7f5f0]' : 'bg-surface-2'}">
          <img src={`/api/thumbnail/${entry.item.id}`} alt="" loading="lazy" decoding="async" class="h-full w-full object-contain" onerror={(event) => ((event.currentTarget as HTMLImageElement).style.visibility = 'hidden')} />
        </span>
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="text-xs uppercase tracking-wide text-text-secondary">{entry.progress.progress_percent >= 100 ? 'Finished' : 'Continue'}</span>
          <span class="mt-2 text-lg font-medium tracking-[-0.015em] text-text-primary">{entry.item.title}</span>
          <span class="mt-2 text-sm text-text-secondary">{metaLine(entry)}</span>
          <span class="progress-track mt-auto block h-1 pt-0" role="progressbar" aria-valuenow={Math.round(entry.progress.progress_percent)} aria-valuemin="0" aria-valuemax="100" aria-label={`Progress in ${entry.item.title}`}>
            <span class="progress-fill block h-full" style:transform={barsMounted ? `scaleX(${Math.min(100, Math.max(2, entry.progress.progress_percent)) / 100})` : 'scaleX(0)'}></span>
          </span>
        </span>
      </a>
    {/each}
  </div>
{/if}
