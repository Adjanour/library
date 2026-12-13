<script lang="ts">
  import { onMount } from 'svelte';

  let mod = $state('Ctrl');
  onMount(() => {
    mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
  });
  const modText = $derived(mod === 'Ctrl' ? 'Ctrl+' : mod);

</script>

{#snippet keyList(keys: string)}
  <span class="flex shrink-0 flex-wrap gap-1">
    {#each keys.split(' + ') as key (key)}
      <kbd class="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-text-secondary">{key}</kbd>
    {/each}
  </span>
{/snippet}

<div class="space-y-6 pb-10">
  <header>
    <p class="ui-label text-text-muted">Workspace</p>
    <h2 class="ui-title mt-1 text-2xl text-text-primary">Shortcuts</h2>
    <p class="mt-2 text-sm text-text-secondary">Keyboard actions available across Library.</p>
  </header>

  <div class="divide-y divide-border rounded-xl border border-border bg-surface-1">
    {#each [
      { keys: `${modText}K`, label: 'Search or open anything' },
      { keys: `${modText}J`, label: 'Continue Reading' },
      { keys: `${modText}Q`, label: 'Queue' },
      { keys: `${modText},`, label: 'Settings' },
      { keys: `${modText}/`, label: 'Shortcuts' },
      { keys: `${modText}\\`, label: 'Toggle sidebar' },
      { keys: 'Enter', label: 'Open selected item' },
      { keys: 'R', label: 'Read selected item' },
      { keys: 'Esc', label: 'Close the current layer' },
    ] as shortcut (shortcut.label + shortcut.keys)}
      <div class="flex items-center justify-between gap-3 px-4 py-2.5">
        <span class="text-sm text-text-secondary">{shortcut.label}</span>
        {@render keyList(shortcut.keys)}
      </div>
    {/each}
  </div>

  <section>
    <p class="ui-label text-text-muted">Reader</p>
    <p class="mt-1 text-sm text-text-secondary">While reading — press <kbd class="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-text-secondary">?</kbd> in the reader for the same sheet.</p>
  </section>

  <div>
    <h3 class="text-sm font-medium">In both readers</h3>
    <div class="mt-2 divide-y divide-border rounded-xl border border-border bg-surface-1">
      {#each [
        { keys: 'Space', label: 'Next page (←/→ and PgUp/PgDn work too)' },
        { keys: 'Home', label: 'First page or section' },
        { keys: 'End', label: 'Last page or section' },
        { keys: 'T', label: 'Table of contents' },
        { keys: 'B', label: 'Bookmark this page' },
        { keys: `${modText}F`, label: 'Find in book' },
        { keys: '?', label: 'Reader shortcuts sheet' },
        { keys: 'Esc', label: 'Close panel, sheet, or reader' },
      ] as shortcut (shortcut.label)}
        <div class="flex items-center justify-between gap-3 px-4 py-2.5">
          <span class="text-sm text-text-secondary">{shortcut.label}</span>
          {@render keyList(shortcut.keys)}
        </div>
      {/each}
    </div>
  </div>

  <div class="grid gap-6 md:grid-cols-2">
    <div>
      <h3 class="text-sm font-medium">EPUB only</h3>
      <div class="mt-2 divide-y divide-border rounded-xl border border-border bg-surface-1">
        {#each [
          { keys: '+', label: 'Larger text' },
          { keys: '−', label: 'Smaller text' },
          { keys: '0', label: 'Reset text size to 100%' },
          { keys: 'F', label: 'Focus mode' },
        ] as shortcut (shortcut.label)}
          <div class="flex items-center justify-between gap-3 px-4 py-2.5">
            <span class="text-sm text-text-secondary">{shortcut.label}</span>
            {@render keyList(shortcut.keys)}
          </div>
        {/each}
      </div>
    </div>
    <div>
      <h3 class="text-sm font-medium">PDF only</h3>
      <div class="mt-2 divide-y divide-border rounded-xl border border-border bg-surface-1">
        {#each [
          { keys: '+', label: 'Zoom in' },
          { keys: '−', label: 'Zoom out' },
          { keys: '0', label: 'Reset zoom' },
        ] as shortcut (shortcut.label)}
          <div class="flex items-center justify-between gap-3 px-4 py-2.5">
            <span class="text-sm text-text-secondary">{shortcut.label}</span>
            {@render keyList(shortcut.keys)}
          </div>
        {/each}
      </div>
    </div>
  </div>
</div>
