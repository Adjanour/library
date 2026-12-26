<script lang="ts">
  import { createMutation, createQuery } from '@tanstack/svelte-query';
  import { api, type PendingMetadataSuggestion } from '$lib/api';
  import { invalidate } from '$lib/queryInvalidation';
  import { runtimeQueries } from '$lib/runtimeQueries';
  import { toast } from '$lib/toast.svelte';

  const reviewQuery = createQuery(runtimeQueries.metadataReview());
  const suggestions = $derived($reviewQuery.data ?? [] as PendingMetadataSuggestion[]);
  const loading = $derived($reviewQuery.isPending);
  let resolving = $state<number | null>(null);
  let source = $state('');
  const resolveMutation = createMutation({
    mutationFn: ({ id, apply }: { id: number; apply: boolean }) => api.resolveSuggestion(id, apply),
  });

  const visible = $derived(source ? suggestions.filter((suggestion) => suggestion.source === source) : suggestions);
  const sources = $derived([...new Set(suggestions.map((suggestion) => suggestion.source))]);
  // Render a window of the list: thousands of mounted cards make the
  // page sluggish, so page through with Show more.
  const PAGE_SIZE = 40;
  let limit = $state(PAGE_SIZE);
  const paged = $derived(visible.slice(0, limit));
  function setSource(value: string) {
    source = value;
    limit = PAGE_SIZE;
  }

  async function resolve(suggestion: PendingMetadataSuggestion, apply: boolean) {
    resolving = suggestion.id;
    try {
      await $resolveMutation.mutateAsync({ id: suggestion.id, apply });
      await Promise.all([invalidate.item(suggestion.item.id), $reviewQuery.refetch()]);
      toast(apply ? `Applied ${suggestion.field} to “${suggestion.item.title}”` : 'Suggestion dismissed');
    } catch { toast('Could not update this suggestion'); }
    finally { resolving = null; }
  }

  function confidence(value: number) { return `${Math.round(value * 100)}% confidence`; }
</script>

<div class="mx-auto w-full max-w-5xl space-y-6 pb-10">
  <header>
    <a href="/settings" class="mb-6 inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 -ml-1 text-[13px] text-text-muted transition-colors hover:text-text-primary"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>Back to settings</a>
    <div class="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
      <div class="min-w-0">
        <p class="ui-label text-text-muted">Catalog quality</p>
        <h2 class="mt-2 text-[26px] font-semibold leading-tight tracking-[-0.02em] text-text-primary text-pretty">Metadata Review</h2>
        <p class="mt-2.5 max-w-xl text-sm leading-relaxed text-text-secondary">Review suggestions from Crossref, Open Library, and GROBID before they change your catalog.</p>
      </div>
      <div class="shrink-0 text-right" aria-label={`${suggestions.length} pending suggestions`}>
        <div class="text-[26px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-text-primary">{suggestions.length.toLocaleString()}</div>
        <div class="mt-1.5 text-xs text-text-muted">pending suggestions</div>
      </div>
    </div>
  </header>

  <div class="flex flex-wrap items-center gap-2 border-b border-border pb-4"><button class="shelf-chip capitalize-none" class:chip-on={source === ''} aria-pressed={source === ''} onclick={() => setSource('')}>All {suggestions.length.toLocaleString()}</button>{#each sources as item}<button class="shelf-chip capitalize" class:chip-on={source === item} aria-pressed={source === item} onclick={() => setSource(item)}>{item} {suggestions.filter((suggestion) => suggestion.source === item).length.toLocaleString()}</button>{/each}</div>

  {#if loading}<div class="space-y-3">{#each Array(3) as _}<div class="h-36 animate-pulse rounded-xl border border-border bg-surface-1"></div>{/each}</div>
  {:else if visible.length === 0}<section class="rounded-xl border border-dashed border-border bg-surface-1 px-6 py-14 text-center"><h3 class="font-semibold">Nothing to review</h3><p class="mt-2 text-sm text-text-secondary">Run “Find Metadata” from an item’s detail panel to collect suggestions.</p></section>
  {:else}<section class="space-y-3">{#each paged as suggestion (suggestion.id)}<article class="rounded-xl border border-border bg-surface-1 p-5"><div class="flex flex-wrap items-start justify-between gap-4"><div class="min-w-0"><p class="truncate font-semibold">{suggestion.item.title}</p><p class="mt-1 truncate text-sm text-text-secondary">{suggestion.item.authors || 'Unknown author'} · {suggestion.item.filename}</p></div><span class="rounded-full bg-surface-3 px-2.5 py-1 text-xs capitalize text-text-secondary">{suggestion.source}</span></div><div class="mt-5 grid gap-3 sm:grid-cols-[9rem_minmax(0,1fr)_auto]"><div><p class="text-xs font-medium uppercase tracking-wide text-text-muted">{suggestion.field}</p><p class="mt-1 text-xs text-text-secondary">{confidence(suggestion.confidence)}</p></div><p class="break-words text-sm text-text-primary">{suggestion.value}</p><div class="flex gap-2"><button class="rounded-lg border border-border px-3 py-1.5 text-xs text-text-secondary hover:bg-surface-2 disabled:opacity-50" disabled={resolving === suggestion.id} onclick={() => void resolve(suggestion, false)}>Dismiss</button><button class="ui-button-primary px-3 py-1.5 text-xs" disabled={resolving === suggestion.id} onclick={() => void resolve(suggestion, true)}>{resolving === suggestion.id ? 'Saving…' : 'Apply'}</button></div></div></article>{/each}</section>{#if limit < visible.length}<div class="pt-2 text-center"><button class="ui-button px-4 py-2 text-sm" onclick={() => (limit += PAGE_SIZE)}>Show more — {paged.length} of {visible.length} shown</button></div>{/if}{/if}
</div>
