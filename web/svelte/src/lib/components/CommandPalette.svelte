<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { fade, fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { reducedMotion } from '$lib/motion';
  import { api, type Item } from '$lib/api';

  type Command = { id: string; label: string; hint: string; shortcut?: string; run: () => void };
  type Entry =
    | { kind: 'book'; id: string; item: Item }
    | { kind: 'command'; id: string; command: Command };

  let { commands, onClose, onOpenItem }: {
    commands: Command[];
    onClose: () => void;
    onOpenItem?: (item: Item) => void;
  } = $props();

  let query = $state('');
  let active = $state(0);
  let books = $state<Item[]>([]);
  let input: HTMLInputElement;

  let filteredCommands = $derived(commands.filter((command) =>
    `${command.label} ${command.hint}`.toLowerCase().includes(query.toLowerCase().trim()),
  ));
  let entries = $derived<Entry[]>([
    ...books.map((item): Entry => ({ kind: 'book', id: `book-${item.id}`, item })),
    ...filteredCommands.map((command): Entry => ({ kind: 'command', id: command.id, command })),
  ]);

  // Live book search (GitHub-style "search or ask" -> search books first).
  $effect(() => {
    const q = query.trim();
    active = 0;
    if (q.length < 2) { books = []; return; }
    let cancelled = false;
    const t = setTimeout(() => {
      void api.search(q, { limit: 5 })
        .then((r) => { if (!cancelled) books = r.items ?? []; })
        .catch(() => { if (!cancelled) books = []; });
    }, 180);
    return () => { cancelled = true; clearTimeout(t); };
  });

  function openBook(item: Item) {
    if (onOpenItem) onOpenItem(item);
    else {
      const back = encodeURIComponent(window.location.pathname + window.location.search);
      void goto(`/reader/${item.id}?returnTo=${back}`);
    }
    onClose();
  }

  function execute(entry: Entry | undefined) {
    if (!entry) return;
    if (entry.kind === 'book') openBook(entry.item);
    else { entry.command.run(); onClose(); }
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') { event.preventDefault(); onClose(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); active = Math.min(active + 1, entries.length - 1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); active = Math.max(active - 1, 0); }
    else if (event.key === 'Enter') { event.preventDefault(); execute(entries[active]); }
  }

  onMount(() => input?.focus());
</script>

<div class="fixed inset-0 z-50 bg-black/55 backdrop-blur-[3px] p-[10vh_1rem]" role="presentation" onclick={onClose} transition:fade={{ duration: reducedMotion() ? 0 : 130 }}>
  <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role a11y_click_events_have_key_events -->
  <div
    class="palette-dialog mx-auto max-w-2xl overflow-hidden rounded-2xl border border-border bg-surface-1 shadow-xl shadow-black/40"
    transition:fly={{ y: 10, duration: reducedMotion() ? 0 : 200, easing: cubicOut }}
    role="dialog"
    aria-modal="true"
    aria-label="Search and commands"
    tabindex="-1"
    onclick={(event) => event.stopPropagation()}
    onkeydown={(event) => event.stopPropagation()}
  >
    <div class="flex items-center gap-3 px-5 py-4">
      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" class="shrink-0 text-text-muted" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>
      <input bind:this={input} bind:value={query} onkeydown={onKeydown} class="palette-input min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-text-muted" placeholder="Search books, authors, or jump to a view…" aria-label="Search books and commands" />
      {#if query}
        <button type="button" class="shrink-0 text-text-muted transition-colors hover:text-text-primary" aria-label="Clear search" onclick={() => { query = ''; input?.focus(); }}>
          <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="currentColor" opacity="0.85"/><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" stroke="var(--surface-1)" stroke-width="1.6" stroke-linecap="round"/></svg>
        </button>
      {/if}
      <button type="button" class="shrink-0 text-text-muted transition-transform duration-150 hover:text-text-primary active:scale-95" aria-label="Close search" onclick={onClose}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>
      </button>
    </div>
    <div class="accent-bar h-0.5 bg-link" aria-hidden="true"></div>

    <div class="max-h-[52vh] overflow-y-auto">
      {#if entries.length === 0}
        <div class="px-5 py-10 text-center text-sm text-text-muted">
          {query.trim().length >= 2 ? `No books or commands match “${query.trim()}”.` : 'No matching commands'}
        </div>
      {:else}
        {#if books.length > 0}
          <p class="ui-label px-5 pb-1 pt-4 text-text-muted">Books</p>
          {#each entries.filter((e) => e.kind === 'book') as entry, i (entry.id)}
            {#if entry.kind === 'book'}
              <button type="button" class="palette-row" class:on={active === i} onmouseenter={() => (active = i)} onclick={() => execute(entry)}>
                <span class="block h-10 w-7 shrink-0 overflow-hidden rounded border border-border bg-surface-3">
                  <img src={`/api/thumbnail/${entry.item.id}`} alt="" loading="lazy" class="h-full w-full object-cover" onerror={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')} />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-medium text-text-primary">{entry.item.title}</span>
                  <span class="block truncate text-xs text-text-muted">{[entry.item.authors, entry.item.year || null].filter(Boolean).join(' · ') || 'Unknown author'}</span>
                </span>
                <span class="shrink-0 text-text-muted" aria-hidden="true">→</span>
              </button>
            {/if}
          {/each}
        {/if}

        {#if filteredCommands.length > 0}
          <p class="ui-label px-5 pb-1 pt-4 text-text-muted">Go to</p>
          {#each entries as entry, index (entry.id)}
            {#if entry.kind === 'command'}
              <button type="button" class="palette-row" class:on={active === index} onmouseenter={() => (active = index)} onclick={() => execute(entry)}>
                <span class="min-w-0 flex-1 truncate text-sm text-text-primary">{entry.command.label}</span>
                <span class="hidden shrink-0 truncate text-xs text-text-muted sm:block">{entry.command.hint}</span>
                {#if entry.command.shortcut}<kbd class="shrink-0 rounded border border-border bg-surface-2 px-1.5 py-0.5 text-xs text-text-muted">{entry.command.shortcut}</kbd>{/if}
              </button>
            {/if}
          {/each}
        {/if}
      {/if}
      <div class="h-3"></div>
    </div>

    <div class="flex items-center gap-4 border-t border-border px-5 py-2.5 text-xs text-text-muted" transition:fade={{ duration: reducedMotion() ? 0 : 130, delay: reducedMotion() ? 0 : 80 }}>
      <span class="flex items-center gap-1.5"><kbd class="rounded border border-border bg-surface-2 px-1 py-0.5 text-xs text-text-secondary">↑↓</kbd> move</span>
      <span class="flex items-center gap-1.5"><kbd class="rounded border border-border bg-surface-2 px-1 py-0.5 text-xs text-text-secondary">↵</kbd> open</span>
      <span class="flex items-center gap-1.5"><kbd class="rounded border border-border bg-surface-2 px-1 py-0.5 text-xs text-text-secondary">esc</kbd> close</span>
      <span class="ml-auto hidden sm:block">Searches your library live</span>
    </div>
  </div>
</div>

<style>
  .palette-input:focus-visible { outline: none; }
  .accent-bar { transform-origin: bottom; transition: transform 160ms var(--ease-out); }
  .palette-dialog:focus-within .accent-bar { transform: scaleY(1.8); }
  .palette-row {
    display: flex;
    width: 100%;
    align-items: center;
    gap: 12px;
    padding: 10px 20px;
    text-align: left;
    background: transparent;
    border: 0;
    border-bottom: 1px dashed var(--border);
    cursor: pointer;
  }
  .palette-row.on { background: var(--surface-2); }
  .palette-row:active { transform: scale(0.995); }
  @media (prefers-reduced-motion: reduce) {
    .palette-row { transition: background-color 120ms ease; }
    .palette-row:active { transform: none; }
  }
</style>
