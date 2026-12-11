<script lang="ts">
  import { untrack } from 'svelte';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import Reader from '$lib/components/Reader.svelte';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import type { Item } from '$lib/api';
  import { queryClient } from '$lib/queryClient';
  import { runtimeQueries } from '$lib/runtimeQueries';

  let item = $state<Item | null>(null);
  let loading = $state(true);
  let error = $state('');
  let returnTo = $derived.by(() => {
    const destination = page.url.searchParams.get('returnTo') ?? '/continue';
    return destination.startsWith('/') && !destination.startsWith('//') && !destination.startsWith('/reader/') ? destination : '/continue';
  });

  function load(id: number) {
    let active = true;
    loading = true;
    error = '';

    void queryClient.fetchQuery(runtimeQueries.item(id))
      .then((result) => { if (active) item = result; })
      .catch((cause) => { if (active) error = cause instanceof Error ? cause.message : 'Could not open this item.'; })
      .finally(() => { if (active) loading = false; });

    return () => { active = false; };
  }

  function closeReader() { void goto(returnTo); }
  function handleFinished(nextItemId?: number) {
    void goto(nextItemId ? `/reader/${nextItemId}?returnTo=${encodeURIComponent(returnTo)}` : returnTo);
  }

  $effect(() => {
    const id = Number(page.params.id);
    return untrack(() => load(id));
  });
</script>

{#if loading}
  <div class="flex min-h-screen items-center justify-center bg-surface-0 px-6">
    <div class="w-full max-w-sm" aria-busy="true" inert aria-hidden="true">
      <div class="mx-auto aspect-[3/4] max-h-[50vh] w-auto animate-pulse rounded-md bg-surface-2"></div>
      <div class="mx-auto mt-4 h-3 w-40 animate-pulse rounded bg-surface-2"></div>
    </div>
    <p class="sr-only" role="status">Opening reader</p>
  </div>
{:else if error}
  <div class="min-h-screen bg-surface-0 p-6"><EmptyState title="Reader could not open" message={error} actionLabel="Back to library" actionHref="/library" /></div>
{:else if item}
  <Reader {item} onClose={closeReader} onFinished={handleFinished} />
{/if}
