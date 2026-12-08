<script lang="ts">
  import { highlight, typeIcon } from '$lib/utils';
  import { warmEpubOnIntent } from '$lib/epubCache';
  import type { Item } from '$lib/api';

  let { item, isSelected, query, isReading = false, progressPercent = 0, bulkMode = false, isBulkSelected = false, onClick, onRead, onToggleBulk }: {
    item: Item;
    isSelected: boolean;
    query: string;
    isReading?: boolean;
    progressPercent?: number;
    bulkMode?: boolean;
    isBulkSelected?: boolean;
    onClick: (item: Item) => void;
    onRead?: (item: Item) => void;
    onToggleBulk?: (item: Item) => void;
  } = $props();
  let thumbnailFailed = $state(false);
  let supportsThumbnail = $derived(/\.(epub|pdf)$/i.test(item.filename));
  const coverColors = ['#303d65', '#385854', '#6c414d', '#715134', '#494065'];
  let coverColor = $derived(coverColors[item.id % coverColors.length]);
  let format = $derived(item.filename.split('.').pop()?.toUpperCase() || item.type);
  let matchSnippet = $derived(
    item.match_snippet?.replace(/<\/?mark>/g, '').replace(/\s+/g, ' ').trim() ?? ''
  );
</script>

<article class="book-card library-fade-in relative min-w-0 rounded-2xl border border-border bg-surface-0 p-2.5"
  class:chosen={isSelected || isBulkSelected}>
  {#if bulkMode}
    <label class="absolute end-3.5 top-3.5 z-10 grid size-8 place-items-center rounded-md border border-border bg-surface-0 shadow-sm">
      <input type="checkbox" aria-label={`Select ${item.title}`} checked={isBulkSelected} onchange={() => onToggleBulk?.(item)} />
    </label>
  {/if}
  <button data-item-id={item.id} class="block w-full rounded-xl text-left" aria-pressed={isSelected} onclick={() => onClick(item)}>
    <div class="cover-well relative mb-3 grid aspect-[4/5] max-h-68 place-items-center overflow-clip rounded-xl"
      style:--cover-color={coverColor} aria-hidden="true">
      {#if supportsThumbnail && !thumbnailFailed}
        <img src={`/api/thumbnail/${item.id}`} alt="" loading="lazy" decoding="async"
          class="cover-image" onerror={() => (thumbnailFailed = true)} />
      {:else}
        <div class="book-cover flex aspect-[2/3] h-[86%] max-w-[88%] flex-col justify-between overflow-hidden rounded-md p-[7%] text-white">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.2" class="opacity-70"><path d={typeIcon(item.type)} /></svg>
          <span class="cover-title line-clamp-3 break-words">{item.title}</span>
        </div>
      {/if}
    </div>
    <div class="book-title line-clamp-2 text-sm font-medium leading-snug" title={item.title}>{@html highlight(item.title, query)}</div>
    <div class="mt-1 truncate text-xs text-text-secondary">{item.authors || 'Unknown author'}</div>
    {#if query && matchSnippet}
      <div class="mt-1.5 line-clamp-2 text-xs leading-snug text-text-secondary">{matchSnippet}</div>
    {/if}
    <div class="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-text-secondary">
      <span class="rounded border border-border bg-surface-1 px-1.5 py-0.5 font-medium">{format}</span>
      {#if item.category}<span class="min-w-0 truncate" title={item.category}>{item.category}</span>{/if}
      {#if item.year}<span class="ms-auto tabular-nums">{item.year}</span>{/if}
    </div>
  </button>
  {#if supportsThumbnail && onRead}
    <button class="read-action mt-2.5 flex min-h-8 w-full items-center justify-between gap-1 rounded-lg px-2 text-left text-xs font-medium"
      onpointerenter={() => warmEpubOnIntent(item)} onfocus={() => warmEpubOnIntent(item)}
      onclick={() => { warmEpubOnIntent(item); onRead?.(item); }}>
      <span>{isReading ? 'Continue reading' : 'Read book'}</span>
      <span aria-hidden={!isReading}>{isReading ? `${progressPercent}%` : '↗'}</span>
    </button>
  {/if}
</article>

<style>
  .book-card:hover,
  .chosen {
    border-color: color-mix(in srgb, var(--accent) 65%, var(--border));
  }
  .chosen {
    outline: 1px solid color-mix(in srgb, var(--accent) 48%, transparent);
  }
  .cover-well {
    background: var(--surface-1);
  }
  .cover-image {
    position: absolute;
    inset: 4%;
    width: 92%;
    height: 92%;
    object-fit: contain;
    filter: drop-shadow(0 2px 3px rgb(0 0 0 / 16%));
  }
  .book-cover {
    background: linear-gradient(90deg, rgb(0 0 0 / 25%) 0 5%, transparent 9%), var(--cover-color);
    box-shadow: 0 2px 5px rgb(0 0 0 / 14%);
  }
  .cover-title { font: 400 0.85rem/1.2 "IBM Plex Serif", Georgia, serif; }
  .book-title { min-height: 2lh; }
  .read-action {
    font-size: 0.75rem;
    font-weight: 500;
    background: color-mix(in srgb, var(--surface-0) 90%, var(--accent));
    color: color-mix(in srgb, var(--text-primary) 58%, var(--accent));
  }
  .read-action:hover {
    background: color-mix(in srgb, var(--surface-0) 80%, var(--accent));
  }
</style>
