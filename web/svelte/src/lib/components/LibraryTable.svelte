<script lang="ts">
  import type { Item } from '$lib/api';
  import { formatSize } from '$lib/utils';

  let { items, selectedId, onSelect, onRead, bulkMode = false, bulkSelected = new Set<number>(), onToggleBulk }: {
    items: Item[];
    selectedId?: number;
    onSelect: (item: Item) => void;
    onRead: (item: Item) => void;
    bulkMode?: boolean;
    bulkSelected?: Set<number>;
    onToggleBulk?: (item: Item) => void;
  } = $props();
</script>

<div class="overflow-hidden rounded-2xl border border-border bg-surface-0">
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling of the results table) -->
  <div class="overflow-x-auto" role="region" aria-label="Library results table" tabindex="0">
    <table class="w-full min-w-[42rem] table-fixed border-collapse text-left text-xs">
      <thead class="border-b border-border bg-surface-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-text-secondary">
        <tr>
          <th class="w-12 px-2 py-3"><span class="sr-only">Select</span></th>
          <th class="w-[29%] px-2 py-3">Title</th>
          <th class="w-[19%] px-2 py-3">Author</th>
          <th class="w-[12%] px-2 py-3">Category</th>
          <th class="w-20 px-2 py-3">Format</th>
          <th class="w-16 px-2 py-3 text-right">Year</th>
          <th class="w-20 px-2 py-3 text-right">Size</th>
          <th class="w-16 px-2 py-3"><span class="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        {#each items as item (item.id)}
          <tr class="group border-b border-border/70 last:border-b-0 hover:bg-surface-1" class:active-row={selectedId === item.id}>
            <td class="p-2 pl-3">
              {#if bulkMode}<input type="checkbox" aria-label={`Select ${item.title}`} checked={bulkSelected.has(item.id)} onclick={(event) => { event.stopPropagation(); onToggleBulk?.(item); }} />{/if}
              <button class="block h-10 w-8 overflow-hidden rounded border border-border bg-surface-2" aria-label={`Preview ${item.title}`} aria-pressed={selectedId === item.id} onclick={() => onSelect(item)}>
                <img src={`/api/thumbnail/${item.id}`} alt="" loading="lazy" decoding="async" class="h-full w-full object-cover" onerror={(event) => ((event.currentTarget as HTMLImageElement).style.visibility = 'hidden')} />
              </button>
            </td>
            <td class="px-2 py-3">
              <button class="block w-full truncate text-left font-medium text-text-primary" onclick={() => onSelect(item)}>{item.title}</button>
            </td>
            <td class="truncate px-2 py-3 text-text-secondary">{item.authors || 'Unknown'}</td>
            <td class="truncate px-2 py-3 text-text-secondary">{item.category || '—'}</td>
            <td class="px-2 py-3 text-text-secondary"><span class="rounded border border-border bg-surface-1 px-1.5 py-0.5 text-[10px] font-medium uppercase">{item.filename.split('.').pop() || item.type}</span></td>
            <td class="px-2 py-3 text-right tabular-nums text-text-secondary">{item.year || '—'}</td>
            <td class="px-2 py-3 text-right tabular-nums text-text-secondary">{formatSize(item.size)}</td>
            <td class="px-2 py-3 text-right">
              {#if /\.(epub|pdf)$/i.test(item.filename)}
                <button class="read-link rounded-md px-2 py-1.5 font-medium" onclick={() => onRead(item)}>Read</button>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</div>

<style>
  .active-row, .active-row:hover {
    background: color-mix(in srgb, var(--surface-0) 92%, var(--accent));
  }
  .read-link {
    font-size: 0.75rem;
    font-weight: 500;
    background: color-mix(in srgb, var(--surface-0) 90%, var(--accent));
    color: color-mix(in srgb, var(--text-primary) 58%, var(--accent));
  }
  .read-link:hover {
    background: color-mix(in srgb, var(--surface-0) 80%, var(--accent));
  }
</style>
