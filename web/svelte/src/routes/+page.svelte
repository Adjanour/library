<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { getDefaultView } from '$lib/settings/uiPrefs.svelte';
  import { createQuery } from '@tanstack/svelte-query';
  import { runtimeQueries } from '$lib/runtimeQueries';
  import { startPerformanceJourney } from '$lib/performanceTrace';
  import { api } from '$lib/api';
  import { describeApiError } from '$lib/apiError';
  import { warmEpub } from '$lib/epubCache';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import ErrorBanner from '$lib/components/ErrorBanner.svelte';

  // Default-view preference (Settings → General → Startup): applied once
  // per session on the dashboard landing, so later Dashboard clicks stick.
  if (typeof sessionStorage !== 'undefined' && !sessionStorage.getItem('library-booted')) {
    sessionStorage.setItem('library-booted', '1');
    const dv = getDefaultView();
    if (dv !== 'dashboard') void goto(`/library?mode=${dv}`, { replaceState: true });
  }

  const startup = startPerformanceJourney('startup');
  let startupReported = false;

  const settingsQuery = createQuery(runtimeQueries.settings());
  const dashboardQuery = createQuery(runtimeQueries.dashboard());
  const statsQuery = createQuery(runtimeQueries.stats());
  const indexQuery = createQuery(runtimeQueries.contentIndexStats());
  const reading = $derived($dashboardQuery.data ?? null);
  const stats = $derived($statsQuery.data ?? null);
  const index = $derived($indexQuery.data ?? null);
  const firstError = $derived(
    $settingsQuery.error ?? $dashboardQuery.error ?? $statsQuery.error ?? $indexQuery.error ?? null,
  );
  const errorInfo = $derived(
    firstError ? describeApiError(firstError, 'Some dashboard data could not be loaded.') : null,
  );
  const hasAnyData = $derived(!!reading || !!stats || !!index);
  const settled = $derived(
    !$dashboardQuery.isPending && !$statsQuery.isPending && !$indexQuery.isPending,
  );
  const retrying = $derived(
    $settingsQuery.isFetching || $dashboardQuery.isFetching || $statsQuery.isFetching || $indexQuery.isFetching,
  );
  async function retryAll() {
    await Promise.allSettled([
      $settingsQuery.refetch(),
      $dashboardQuery.refetch(),
      $statsQuery.refetch(),
      $indexQuery.refetch(),
    ]);
  }

  const typeCount = $derived(stats ? Object.values(stats.by_type).reduce((total, count) => total + count, 0) : 0);
  const indexedPercent = $derived(index && index.total > 0 ? Math.round((index.indexed / index.total) * 100) : 0);
  const indexLabel = $derived(!index ? 'Loading' : index.pending > 0 ? `${index.pending} awaiting index` : index.failed > 0 ? `${index.failed} need attention` : 'Up to date');
  const formatDate = (value: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(value));
  const fmtMins = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m` : `${Math.round(m)}m`);
  const weekday = (iso: string) => new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(new Date(`${iso}T12:00:00`)).slice(0, 2);
  let statsIn = $state(false);
  onMount(() => { const r = requestAnimationFrame(() => (statsIn = true)); return () => cancelAnimationFrame(r); });

  $effect(() => {
    if (startupReported || !reading || !stats || !index) return;
    startupReported = true;
    startup.stage('dashboard data ready');
    requestAnimationFrame(() => startup.stage('dashboard frame ready'));
  });

  $effect(() => {
    // The packaged EPUB smoke harness boots the app at the home route and
    // expects the seeded fixture to open in the reader without interaction.
    const smokeId = $settingsQuery.data?.smoke_item_id;
    if (!smokeId) return;
    void (async () => {
      if ($settingsQuery.data?.smoke_prewarm) {
        const item = await api.item(smokeId);
        if (item.filename.toLowerCase().endsWith('.epub')) {
          const warmed = await warmEpub(smokeId);
          await warmed.opening;
        }
      }
      await goto(`/reader/${smokeId}`);
    })();
  });
</script>

<div>
  <div class="space-y-7 pb-10">
    <header class="flex flex-wrap items-end justify-between gap-4">
      <div><p class="ui-label text-text-muted">Your workspace</p><h1 class="ui-title mt-1 text-2xl text-text-primary">Library Dashboard</h1><p class="mt-2 text-sm text-text-secondary">Pick up where you left off, or keep your catalog in shape.</p></div>
      <div class="flex flex-wrap gap-2"><a class="ui-button-primary px-3 py-2 text-xs" href="/library?mode=find">Browse library</a><a class="rounded-lg border border-border px-3 py-2 text-xs text-text-secondary hover:bg-surface-2" href="/review">Review metadata</a></div>
    </header>

    {#if errorInfo && hasAnyData}
      <ErrorBanner message={errorInfo.message} detail={errorInfo.detail} onRetry={() => void retryAll()} {retrying} />
    {/if}

    {#if errorInfo && !hasAnyData && settled}
      <EmptyState
        tone="error"
        title="Library unavailable"
        message={errorInfo.message}
        detail={errorInfo.detail}
        onRetry={() => void retryAll()}
        {retrying}
        secondaryHref="/diagnostics"
        secondaryLabel="Open diagnostics"
      />
    {:else}
      <p class="sr-only" role="status">{!settled && !hasAnyData ? 'Loading dashboard' : ''}</p>

      {#if stats && reading}
        <section class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <a class="ui-lift rounded-xl border border-border bg-surface-1 p-4 hover:bg-surface-2" href="/library"><p class="text-xs text-text-secondary">Catalog</p><p class="mt-2 text-2xl font-semibold tabular-nums">{stats.total_items.toLocaleString()}</p><p class="mt-1 text-xs text-text-muted">{typeCount.toLocaleString()} documents and books</p></a>
          <a class="ui-lift rounded-xl border border-border bg-surface-1 p-4 hover:bg-surface-2" href="/continue"><p class="text-xs text-text-secondary">In progress</p><p class="mt-2 text-2xl font-semibold tabular-nums">{reading.currently_reading.length.toLocaleString()}</p><p class="mt-1 text-xs text-text-muted">{reading.today_reading_minutes} minutes today</p></a>
          <a class="ui-lift rounded-xl border border-border bg-surface-1 p-4 hover:bg-surface-2" href="/queue"><p class="text-xs text-text-secondary">Up next</p><p class="mt-2 text-2xl font-semibold tabular-nums">{reading.queue.length.toLocaleString()}</p><p class="mt-1 text-xs text-text-muted">{reading.week_reading_minutes} minutes this week</p></a>
          <a class="ui-lift rounded-xl border border-border bg-surface-1 p-4 hover:bg-surface-2" href="/diagnostics"><div class="flex justify-between gap-2"><p class="text-xs text-text-secondary">Content index</p><span class="text-xs text-text-muted">{indexedPercent}%</span></div><div class="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-3"><div class="h-full rounded-full bg-ink" style:width={`${indexedPercent}%`}></div></div><p class="mt-3 text-xs text-text-muted">{indexLabel}</p></a>
        </section>
      {:else if !settled}
        <section class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true" inert aria-hidden="true">
          {#each [0, 1, 2, 3] as _}
            <div class="rounded-xl border border-border bg-surface-1 p-4">
              <div class="h-3 w-16 animate-pulse rounded bg-surface-2"></div>
              <div class="mt-2 h-7 w-20 animate-pulse rounded bg-surface-2"></div>
              <div class="mt-1 h-3 w-28 animate-pulse rounded bg-surface-2"></div>
            </div>
          {/each}
        </section>
      {/if}

      {#if reading}
        {@const daily = reading.daily_minutes ?? []}
        {@const maxDay = Math.max(0, ...daily.map((d) => d.minutes))}
        <section class="rounded-xl border border-border bg-surface-1 p-5 {statsIn ? 'stats-in' : ''}" aria-label="Reading statistics">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 class="font-semibold">Reading statistics</h2>
              <p class="mt-1 text-xs text-text-secondary">{fmtMins(reading.total_reading_minutes)} read all time</p>
            </div>
            <span class="text-xs text-text-muted">Last 7 days</span>
          </div>

          <div class="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div><p class="ui-label text-text-muted">Today</p><p class="mt-1.5 text-[22px] font-semibold leading-none tabular-nums">{fmtMins(reading.today_reading_minutes)}</p></div>
            <div><p class="ui-label text-text-muted">Week</p><p class="mt-1.5 text-[22px] font-semibold leading-none tabular-nums">{fmtMins(reading.week_reading_minutes)}</p></div>
            <div><p class="ui-label text-text-muted">Finished</p><p class="mt-1.5 text-[22px] font-semibold leading-none tabular-nums">{reading.total_read_books.toLocaleString()}</p></div>
            <div><p class="ui-label text-text-muted">In progress</p><p class="mt-1.5 text-[22px] font-semibold leading-none tabular-nums">{reading.currently_reading.length.toLocaleString()}</p></div>
          </div>

          <div class="mt-7 grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <div>
              <h3 class="ui-label text-text-muted">Minutes per day</h3>
              {#if maxDay === 0}
                <p class="mt-3 text-sm text-text-secondary">No reading in the last 7 days — open a book to start.</p>
                <div class="mt-4 h-px bg-border" aria-hidden="true"></div>
              {:else}
                <div class="mt-3 flex h-32 items-end gap-2" role="img" aria-label={`Reading minutes per day for the last 7 days. Today ${fmtMins(daily[daily.length - 1]?.minutes ?? 0)}.`}>
                  {#each daily as day, i (day.date)}
                    {@const isToday = i === daily.length - 1}
                    <div class="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
                      <span class="text-[11px] tabular-nums text-text-muted">{day.minutes > 0 ? fmtMins(day.minutes) : ''}</span>
                      <div class="flex w-full flex-1 items-end">
                        <div
                          class="stat-bar w-full max-w-12 rounded-t-md"
                          style={`height:${day.minutes > 0 ? Math.max(6, Math.round((day.minutes / maxDay) * 100)) : 0}%; background:${isToday ? 'var(--ink)' : 'var(--grey-6, var(--surface-4))'}; transition-delay:${i * 40}ms`}
                        ></div>
                      </div>
                      <span class="text-[11px] {isToday ? 'font-semibold text-text-primary' : 'text-text-muted'}">{weekday(day.date)}</span>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>

            <div>
              <h3 class="ui-label text-text-muted">Most active</h3>
              {#if reading.currently_reading.length === 0}
                <p class="mt-3 text-sm text-text-secondary">Nothing in progress yet.</p>
              {:else}
                <ul class="mt-3 space-y-3">
                  {#each reading.currently_reading.slice(0, 5) as entry (entry.item.id)}
                    <li>
                      <a class="block text-sm font-medium text-text-primary hover:text-accent" href={`/reader/${entry.item.id}?returnTo=${encodeURIComponent('/')}`}>{entry.item.title}</a>
                      <div class="mt-1.5 flex items-center gap-2.5">
                        <span class="progress-track h-1 flex-1" role="progressbar" aria-valuenow={Math.round(entry.progress.progress_percent)} aria-valuemin="0" aria-valuemax="100" aria-label={`Progress in ${entry.item.title}`}>
                          <span class="progress-fill block h-full" style:transform={`scaleX(${Math.min(100, Math.max(0, entry.progress.progress_percent)) / 100})`}></span>
                        </span>
                        <span class="shrink-0 text-xs tabular-nums text-text-secondary">{Math.round(entry.progress.progress_percent)}%{#if entry.today_minutes} · {fmtMins(entry.today_minutes)} today{/if}</span>
                      </div>
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          </div>
        </section>

        <section class="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(18rem,0.7fr)]">
          <article class="rounded-xl border border-border bg-surface-1 p-5"><div class="flex items-center justify-between gap-3"><div><h2 class="font-semibold">Continue reading</h2><p class="mt-1 text-xs text-text-secondary">Your active documents</p></div><a class="text-xs text-link" href="/continue">View all</a></div>
            {#if reading.currently_reading.length === 0}<div class="mt-6 rounded-lg border border-dashed border-border px-4 py-8 text-center"><p class="text-sm font-medium">Nothing in progress</p><p class="mt-1 text-xs text-text-secondary">Open a book from your library to start reading.</p><a class="mt-3 inline-block text-xs text-link" href="/library">Find something to read</a></div>
            {:else}<div class="mt-5 space-y-3">{#each reading.currently_reading.slice(0, 3) as entry (entry.item.id)}<a class="block rounded-lg border border-border p-3 transition-colors hover:bg-surface-2" href={`/reader/${entry.item.id}?returnTo=${encodeURIComponent('/')}`}><div class="flex justify-between gap-3"><div class="min-w-0"><div class="flex items-center gap-2"><span class="ui-stamp shrink-0">Reading</span><p class="truncate text-sm font-medium">{entry.item.title}</p></div><p class="mt-1 truncate text-xs text-text-secondary">{entry.item.authors || 'Unknown author'}</p></div><span class="shrink-0 text-xs tabular-nums text-text-secondary">{Math.round(entry.progress.progress_percent)}%</span></div><div class="mt-3 h-1 overflow-hidden rounded-full bg-surface-3"><div class="h-full rounded-full bg-ink" style:width={`${Math.max(2, entry.progress.progress_percent)}%`}></div></div></a>{/each}</div>{/if}
          </article>

          <article class="rounded-xl border border-border bg-surface-1 p-5"><div class="flex items-center justify-between gap-3"><div><h2 class="font-semibold">Queue</h2><p class="mt-1 text-xs text-text-secondary">What is next</p></div><a class="text-xs text-link" href="/queue">Manage</a></div>
            {#if reading.queue.length === 0}<p class="mt-6 text-sm text-text-secondary">Your queue is clear.</p><a class="mt-2 inline-block text-xs text-link" href="/library">Add from library</a>
            {:else}<ol class="mt-4 space-y-2">{#each reading.queue.slice(0, 5) as entry, position (entry.id)}<li class="flex items-center gap-3 rounded-lg px-2 py-2"><span class="inline-block w-6 shrink-0 -rotate-3 border border-text-muted px-0.5 text-center font-mono text-xs tabular-nums text-text-secondary">{position + 1}</span><div class="min-w-0"><p class="truncate text-sm">{entry.title}</p><p class="truncate text-xs text-text-muted">{entry.author || 'Unknown author'}</p></div></li>{/each}</ol>{/if}
          </article>
        </section>
      {:else if !settled}
        <section class="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(18rem,0.7fr)]" aria-busy="true" inert aria-hidden="true">
          <div class="rounded-xl border border-border bg-surface-1 p-5">
            <div class="h-4 w-36 animate-pulse rounded bg-surface-2"></div>
            <div class="mt-5 space-y-3">
              {#each [0, 1, 2] as _}
                <div class="rounded-lg border border-border p-3">
                  <div class="h-3.5 w-2/3 animate-pulse rounded bg-surface-2"></div>
                  <div class="mt-2 h-3 w-1/3 animate-pulse rounded bg-surface-2"></div>
                  <div class="mt-3 h-1 animate-pulse rounded-full bg-surface-2"></div>
                </div>
              {/each}
            </div>
          </div>
          <div class="rounded-xl border border-border bg-surface-1 p-5">
            <div class="h-4 w-20 animate-pulse rounded bg-surface-2"></div>
            <div class="mt-5 space-y-3">
              {#each [0, 1, 2, 3] as _}<div class="h-8 animate-pulse rounded bg-surface-2"></div>{/each}
            </div>
          </div>
        </section>
      {/if}

      {#if stats}
        <section class="rounded-xl border border-border bg-surface-1 p-5"><div class="flex items-center justify-between gap-3"><div><h2 class="font-semibold">Recently added</h2><p class="mt-1 text-xs text-text-secondary">Latest additions to your catalog</p></div><a class="text-xs text-link" href="/recent">View all</a></div>
          {#if stats.recent_added.length === 0}<p class="mt-5 text-sm text-text-secondary">No documents in your library yet. Add a scan directory in Settings to begin.</p>
          {:else}<div class="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{#each stats.recent_added.slice(0, 6) as item (item.id)}<a class="rounded-lg border border-border px-3 py-3 transition-colors hover:bg-surface-2" href={`/reader/${item.id}?returnTo=${encodeURIComponent('/')}`}><p class="truncate text-sm font-medium">{item.title}</p><p class="mt-1 truncate text-xs text-text-secondary">{item.authors || 'Unknown author'}</p><p class="mt-2 text-xs text-text-muted">Added {formatDate(item.added_at)}</p></a>{/each}</div>{/if}
        </section>
      {/if}
    {/if}
  </div>
</div>
