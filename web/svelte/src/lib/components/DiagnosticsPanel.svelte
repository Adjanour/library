<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { api, type ContentIndexStats } from '$lib/api';
  import { clearPerformanceTrace, isPerformanceRecording, setPerformanceRecording, subscribePerformanceTrace, type PerformanceTrace } from '$lib/performanceTrace';
  import { runtimeQueries } from '$lib/runtimeQueries';

  type StartupStage = { stage: string; duration_ms: number };
  type StartupDiagnostics = { module_elapsed_ms?: number; stages?: StartupStage[] };

  const diagnosticsQuery = createQuery(runtimeQueries.diagnostics());
  const health = $derived($diagnosticsQuery.data?.health ?? null);
  const startup = $derived($diagnosticsQuery.data?.startup as StartupDiagnostics | null ?? null);
  const epub = $derived($diagnosticsQuery.data?.epub ?? [] as Record<string, unknown>[]);
  const content = $derived($diagnosticsQuery.data?.content ?? null as ContentIndexStats | null);
  const error = $derived($diagnosticsQuery.error?.message ?? '');
  const loading = $derived($diagnosticsQuery.isPending);
  let trace = $state<PerformanceTrace[]>([]);
  let recording = $state(isPerformanceRecording());
  async function copyReport() {
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    await navigator.clipboard.writeText(JSON.stringify({
      captured_at: new Date().toISOString(),
      paint: { fcp_ms: paintFcp, lcp_ms: paintLcp },
      long_tasks: { count: longTaskCount, worst_ms: longTaskWorst },
      interactions_over_40ms: interactionCount,
      memory: mem ? { used_js_heap_mb: Math.round(mem.usedJSHeapSize / 1048576), total_js_heap_mb: Math.round(mem.totalJSHeapSize / 1048576), limit_mb: Math.round(mem.jsHeapSizeLimit / 1048576) } : null,
      api_groups: apiGroups,
      entries: trace,
    }, null, 2));
  }

  // Aggregates over the retained trace window (120 entries).
  const paintFcp = $derived(trace.filter((e) => e.name === 'paint · first-contentful-paint').at(-1)?.duration ?? null);
  const paintLcp = $derived(trace.filter((e) => e.name === 'paint · largest-contentful-paint').at(-1)?.duration ?? null);
  const longTaskCount = $derived(trace.filter((e) => e.kind === 'long-task' || e.kind === 'long-frame').length);
  const longTaskWorst = $derived(Math.max(0, ...trace.filter((e) => e.kind === 'long-task' || e.kind === 'long-frame').map((e) => e.duration)));
  const interactionCount = $derived(trace.filter((e) => e.kind === 'interaction').length);
  const apiGroups = $derived.by(() => {
    const groups = new Map<string, { count: number; durations: number[]; server: number[] }>();
    for (const e of trace) {
      if (e.kind !== 'request') continue;
      const g = groups.get(e.name) ?? { count: 0, durations: [], server: [] };
      g.count += 1;
      g.durations.push(e.duration);
      if (e.serverDuration !== undefined) g.server.push(e.serverDuration);
      groups.set(e.name, g);
    }
    const stat = (xs: number[]) => {
      if (!xs.length) return null;
      const sorted = [...xs].sort((a, b) => a - b);
      return {
        avg: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length),
        p95: Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]),
        max: Math.round(sorted[sorted.length - 1]),
      };
    };
    return [...groups.entries()]
      .map(([name, g]) => ({ name, count: g.count, client: stat(g.durations), server: stat(g.server) }))
      .sort((a, b) => (b.client?.max ?? 0) - (a.client?.max ?? 0))
      .slice(0, 12);
  });
  function toggleRecording() { recording = !recording; setPerformanceRecording(recording); }

  const duration = (milliseconds: number) => milliseconds < 1_000
    ? `${Math.round(milliseconds)} ms`
    : `${(milliseconds / 1_000).toFixed(2)} s`;
  const status = $derived(String(health?.status ?? 'checking'));
  const fts = $derived(health?.fts === true);
  const stages = $derived(startup?.stages ?? []);
  const startupTime = $derived(startup?.module_elapsed_ms ?? 0);

  $effect(() => subscribePerformanceTrace((entries) => { trace = entries; }));
</script>

<div class="space-y-8 pb-10">
  <header class="flex flex-wrap items-end justify-between gap-4">
    <div>
      <p class="text-xs font-medium uppercase tracking-[0.12em] text-text-muted">System</p>
      <h2 class="ui-title mt-1 text-2xl text-text-primary text-pretty">Diagnostics</h2>
      <p class="mt-2 text-sm text-text-secondary">Check the local Library runtime, startup performance, and search index.</p>
    </div>
    <div class="inline-flex items-center gap-2 rounded-full border border-success/30 bg-success/10 px-3 py-1.5 text-xs font-medium text-success">
      <span class="h-1.5 w-1.5 rounded-full bg-current"></span>{status === 'ok' ? 'Library is running' : 'Checking runtime…'}
    </div>
  </header>

  {#if error}
    <div class="rounded-xl border border-error/30 bg-error/10 p-4 text-sm text-error" role="alert">{error}</div>
  {:else if loading}
    <div class="grid gap-4 md:grid-cols-3" aria-label="Loading diagnostics">
      {#each Array(3) as _}<div class="h-28 animate-pulse rounded-xl border border-border bg-surface-1"></div>{/each}
    </div>
  {:else}
    <section class="grid gap-4 md:grid-cols-3" aria-label="Runtime status">
      <article class="rounded-xl border border-border bg-surface-1 p-5">
        <p class="text-xs font-medium text-text-muted">Runtime</p>
        <div class="mt-3 flex items-center gap-3"><span class="flex h-9 w-9 items-center justify-center rounded-full bg-success/10 text-lg text-success">✓</span><div><p class="font-semibold capitalize">{status}</p><p class="text-xs text-text-secondary">Lifecycle: {String(health?.lifecycle_state ?? 'unknown')}</p></div></div>
      </article>
      <article class="rounded-xl border border-border bg-surface-1 p-5">
        <p class="text-xs font-medium text-text-muted">Search Engine</p>
        <div class="mt-3"><p class="text-xl font-semibold">{fts ? 'FTS5 enabled' : 'Fallback search'}</p><p class="mt-1 text-xs text-text-secondary">{fts ? 'Fast metadata & document search is available.' : 'SQLite full-text search is unavailable.'}</p></div>
      </article>
      <article class="rounded-xl border border-border bg-surface-1 p-5">
        <p class="text-xs font-medium text-text-muted">App Version</p>
        <div class="mt-3"><p class="text-xl font-semibold tabular-nums">{String(health?.version ?? '—')}</p><p class="mt-1 text-xs text-text-secondary">Running on this device</p></div>
      </article>
    </section>

    <section class="rounded-xl border border-border bg-surface-1">
      <div class="flex flex-wrap items-end justify-between gap-3 border-b border-border px-5 py-4"><div><h3 class="font-semibold">Startup Performance</h3><p class="mt-1 text-sm text-text-secondary">Time spent initializing each local service.</p></div><span class="text-sm font-medium tabular-nums">{duration(startupTime)} total</span></div>
      {#if stages.length}
        <div class="divide-y divide-border">
          {#each stages as stage}<div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3"><div class="min-w-0"><p class="truncate text-sm font-medium capitalize">{stage.stage.replaceAll('_', ' ')}</p><div class="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3"><div class="h-full rounded-full bg-ink" style:width={`${Math.max(3, (stage.duration_ms / Math.max(...stages.map((item) => item.duration_ms))) * 100)}%`}></div></div></div><span class="text-sm tabular-nums text-text-secondary">{duration(stage.duration_ms)}</span></div>{/each}
        </div>
      {:else}<p class="px-5 py-8 text-sm text-text-muted">No startup timings were recorded.</p>{/if}
    </section>

    <section class="rounded-xl border border-border bg-surface-1">
      <div class="border-b border-border px-5 py-4"><h3 class="font-semibold">API Timings</h3><p class="mt-1 text-sm text-text-secondary">Per-endpoint client duration vs server runtime (Server-Timing), slowest first. Client time includes local overhead; server time is time inside the runtime.</p></div>
      {#if apiGroups.length}
        <div class="divide-y divide-border">
          {#each apiGroups as g (g.name)}
            <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_repeat(4,auto)]">
              <p class="truncate font-mono text-[13px] text-text-primary">{g.name}</p>
              <span class="text-xs tabular-nums text-text-secondary">×{g.count}</span>
              <span class="hidden text-xs tabular-nums text-text-secondary sm:block">avg {g.client ? duration(g.client.avg) : '—'}</span>
              <span class="hidden text-xs tabular-nums text-text-secondary sm:block">p95 {g.client ? duration(g.client.p95) : '—'}</span>
              <span class="hidden text-xs font-medium tabular-nums text-text-primary sm:block">max {g.client ? duration(g.client.max) : '—'}{g.server ? ` · server avg ${duration(g.server.avg)}` : ''}</span>
            </div>
          {/each}
        </div>
      {:else}
        <p class="px-5 py-8 text-sm text-text-muted">No API requests captured yet this session — browse the library, then return here.</p>
      {/if}
    </section>

    <section class="rounded-xl border border-border bg-surface-1">
      <div class="flex flex-wrap items-end justify-between gap-3 border-b border-border px-5 py-4"><div><h3 class="font-semibold">Session Performance</h3><p class="mt-1 text-sm text-text-secondary">Sanitized request, navigation, paint, interaction, reader, and main-thread timings. Capture is local to this session.{#if paintFcp !== null || paintLcp !== null} <span class="tabular-nums">{#if paintFcp !== null}FCP {duration(paintFcp)}{/if}{#if paintLcp !== null} · LCP {duration(paintLcp)}{/if} · {longTaskCount} long tasks (worst {duration(longTaskWorst)}) · {interactionCount} slow interactions.</span>{/if}</p></div><div class="flex gap-2"><button class={`rounded border border-border px-3 py-1.5 text-xs hover:bg-surface-2 ${recording ? 'bg-error/10 text-error' : 'text-text-secondary'}`} onclick={toggleRecording}>{recording ? 'Stop recording' : 'Record performance'}</button><button class="rounded border border-border px-3 py-1.5 text-xs text-text-secondary hover:bg-surface-2" disabled={!trace.length} onclick={copyReport}>Copy report</button><button class="rounded border border-border px-3 py-1.5 text-xs text-text-secondary hover:bg-surface-2" onclick={clearPerformanceTrace}>Clear</button></div></div>
      {#if trace.length}<div class="max-h-80 divide-y divide-border overflow-auto">{#each [...trace].reverse() as entry (entry.id)}<div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3"><div class="min-w-0"><p class="truncate text-sm font-medium">{entry.name}</p><p class="text-xs capitalize text-text-muted">{entry.kind}{entry.bytes !== undefined ? ` · ${(entry.bytes / 1024 / 1024).toFixed(2)} MB` : ''}{entry.status !== undefined ? ` · ${entry.status === 0 ? 'failed' : entry.status}` : ''}{entry.serverDuration !== undefined ? ` · runtime ${duration(entry.serverDuration)}` : ''}</p></div><span class="text-sm tabular-nums text-text-secondary">{duration(entry.duration)}</span></div>{/each}</div>{:else}<p class="px-5 py-8 text-sm text-text-muted">No performance events captured in this session yet.</p>{/if}
    </section>

    <section class="rounded-xl border border-border bg-surface-1">
      <div class="flex flex-wrap items-end justify-between gap-3 border-b border-border px-5 py-4"><div><h3 class="font-semibold">Document Content Index</h3><p class="mt-1 text-sm text-text-secondary">Text extracted locally from your PDFs & EPUBs for inside-document search.</p></div>{#if content}<span class="text-sm tabular-nums text-text-secondary">{content.total} items</span>{/if}</div>
      {#if content}<div class="grid grid-cols-2 divide-x divide-y divide-border sm:grid-cols-3 lg:grid-cols-6">{#each [['Indexed', content.indexed, 'text-success'], ['Truncated', content.truncated, 'text-text-primary'], ['Pending', content.pending, 'text-accent'], ['Needs OCR', content.needs_ocr, 'text-warning'], ['Failed', content.failed, 'text-error'], ['Unavailable', content.unavailable, 'text-text-muted']] as stat}<div class="p-4"><p class="text-xs text-text-muted">{stat[0]}</p><p class={`mt-1 text-2xl font-semibold tabular-nums ${stat[2]}`}>{stat[1]}</p></div>{/each}</div>{/if}
    </section>

    <section class="rounded-xl border border-border bg-surface-1"><div class="border-b border-border px-5 py-4"><h3 class="font-semibold">EPUB Reader Events</h3><p class="mt-1 text-sm text-text-secondary">Recent local reader diagnostics, recorded when a rendition attempt fails.</p></div>{#if epub.length}<div class="max-h-80 overflow-auto p-3 space-y-2">{#each epub as event, index}<details class="rounded-lg border border-border bg-surface-2"><summary class="cursor-pointer px-3 py-2 text-sm text-text-secondary">Event {epub.length - index}</summary><pre class="overflow-auto border-t border-border p-3 text-xs text-text-muted">{JSON.stringify(event, null, 2)}</pre></details>{/each}</div>{:else}<p class="px-5 py-8 text-sm text-text-muted">No EPUB reader events recorded.</p>{/if}</section>
  {/if}
</div>
