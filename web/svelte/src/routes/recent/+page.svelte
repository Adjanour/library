<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import Skeleton from '$lib/components/Skeleton.svelte';
  import { runtimeQueries } from '$lib/runtimeQueries';

  const dashboardQuery = createQuery(runtimeQueries.dashboard());
  const dashboard = $derived($dashboardQuery.data ?? null);
  const recent = $derived(dashboard ? (dashboard.recent ?? dashboard.currently_reading) : []);
  const error = $derived($dashboardQuery.error?.message ?? '');

  function relativeTime(iso?: string | null) {
    if (!iso) return '';
    const then = new Date(iso).getTime();
    if (!Number.isFinite(then)) return '';
    const seconds = Math.max(0, Math.floor((Date.now() - then) / 1000));
    if (seconds < 60) return 'just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}d ago`;
    return new Date(then).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function metaLine(entry: (typeof recent)[number]) {
    const parts = [
      entry.progress.status === 'finished' || entry.progress.progress_percent >= 100 ? 'Finished' : 'Reading',
      `${Math.round(entry.progress.progress_percent)}%`,
      entry.item.authors || '',
      relativeTime(entry.progress.last_read_at),
    ].filter(Boolean);
    return parts.join(' · ');
  }
</script>

{#if error}
  <EmptyState title="Library runtime unavailable" message={error} actionLabel="Retry" actionHref="/recent" />
{:else if !dashboard}
  <div class="space-y-3" aria-hidden="true">
    {#each [0, 1, 2] as _}
      <div class="flex items-center gap-4 rounded-xl border border-border bg-surface-1 p-4">
        <Skeleton className="h-14 w-10 rounded" />
        <div class="flex-1">
          <Skeleton className="h-4 w-1/2 rounded" />
          <Skeleton className="mt-2 h-3 w-1/3 rounded" />
        </div>
      </div>
    {/each}
  </div>
{:else if recent.length === 0}
  <EmptyState title="Nothing opened yet" message="Books and papers you open in the reader will show up here, most recent first." actionLabel="Browse library" actionHref="/library" />
{:else}
  <div class="space-y-6 pb-10">
    <header>
      <p class="ui-label text-text-muted">Your workspace</p>
      <h2 class="ui-title mt-1 text-2xl text-text-primary">Recent activity</h2>
      <p class="mt-2 text-sm text-text-secondary">Recently opened documents, most recent first.</p>
    </header>
    <div class="space-y-2">
      {#each recent as entry (entry.item.id)}
        <a
          class="group flex items-center gap-4 rounded-xl border border-border bg-surface-1 p-3 transition-colors hover:bg-surface-2"
          href={`/reader/${entry.item.id}?returnTo=${encodeURIComponent('/recent')}`}
        >
          <span class="block h-14 w-10 shrink-0 overflow-hidden rounded-md border border-border {entry.item.filename?.toLowerCase().endsWith('.pdf') ? 'bg-[#f7f5f0]' : 'bg-surface-2'}">
            <img src={`/api/thumbnail/${entry.item.id}`} alt="" loading="lazy" decoding="async" class="h-full w-full object-contain" onerror={(event) => ((event.currentTarget as HTMLImageElement).style.visibility = 'hidden')} />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium text-text-primary">{entry.item.title}</span>
            <span class="mt-0.5 block truncate text-xs text-text-secondary">{metaLine(entry)}</span>
            <span class="progress-track mt-2 block h-1 max-w-xs" role="progressbar" aria-valuenow={Math.round(entry.progress.progress_percent)} aria-valuemin="0" aria-valuemax="100" aria-label={`Progress in ${entry.item.title}`}>
              <span class="progress-fill block h-full" style:transform={`scaleX(${Math.min(100, Math.max(0, entry.progress.progress_percent)) / 100})`}></span>
            </span>
          </span>
          <span class="shrink-0 text-text-muted transition-transform group-hover:translate-x-0.5" aria-hidden="true">→</span>
        </a>
      {/each}
    </div>
  </div>
{/if}
