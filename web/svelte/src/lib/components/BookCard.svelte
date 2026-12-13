<script lang="ts">
  import { highlight, typeIcon } from '$lib/utils';
  import { warmEpubOnIntent } from '$lib/epubCache';
  import { warmPdfOnIntent } from '$lib/pdfWarm';
  import { reducedMotion } from '$lib/motion';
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
  let isPdf = $derived(/\.pdf$/i.test(item.filename));
  const coverColors = ['#303d65', '#385854', '#6c414d', '#715134', '#494065'];
  let coverColor = $derived(coverColors[item.id % coverColors.length]);
  let format = $derived(item.filename.split('.').pop()?.toUpperCase() || item.type);
  let matchSnippet = $derived(
    item.match_snippet?.replace(/<\/?mark>/g, '').replace(/\s+/g, ' ').trim() ?? ''
  );
  let stamp = $derived(isReading ? (progressPercent >= 100 ? 'Finished' : 'Reading') : '');

  // Pointer-tracked cover tilt: the cover leans toward the cursor like a
  // physical book being pulled off the shelf, and settles back on leave.
  // Decorative only — every action stays reachable without a mouse.
  const reduceTilt = reducedMotion();
  let tiltX = $state(0);
  let tiltY = $state(0);
  let glareX = $state(50);
  function onTilt(event: PointerEvent) {
    if (reduceTilt || event.pointerType !== 'mouse') return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const px = (event.clientX - rect.left) / rect.width - 0.5;
    const py = (event.clientY - rect.top) / rect.height - 0.5;
    tiltY = px * 16;
    tiltX = py * -11;
    glareX = (px + 0.5) * 100;
  }
  function onIntent() {
    warmEpubOnIntent(item);
    warmPdfOnIntent(item);
  }
  function onTiltLeave() {
    tiltX = 0;
    tiltY = 0;
    glareX = 50;
  }
</script>

<article
  class="book-card library-fade-in relative min-w-0 px-1.5 pt-2"
  class:chosen={isSelected || isBulkSelected}
  style:--ry={tiltY.toFixed(2)}
  style:--rx={tiltX.toFixed(2)}
  style:--mx={`${glareX.toFixed(1)}%`}
  onpointermove={onTilt}
  onpointerleave={onTiltLeave}
>
  {#if bulkMode}
    <label class="absolute end-1 top-1 z-20 grid size-8 place-items-center rounded-md border border-border bg-surface-1 shadow-sm">
      <input type="checkbox" aria-label={`Select ${item.title}`} checked={isBulkSelected} onchange={() => onToggleBulk?.(item)} />
    </label>
  {/if}
  <button data-item-id={item.id} class="block w-full text-left" aria-pressed={isSelected} onpointerenter={onIntent} onfocus={onIntent} onclick={() => onClick(item)}>
    <div class="cover-stage relative mx-auto aspect-[2/3] w-[86%]" aria-hidden="true">
      <div class="cover-3d absolute inset-0 rounded-md" class:paper-cover={isPdf} style:--cover-color={coverColor}>
        {#if supportsThumbnail && !thumbnailFailed}
          <img src={`/api/thumbnail/${item.id}`} alt="" loading="lazy" decoding="async"
            class="h-full w-full object-contain" onerror={() => (thumbnailFailed = true)} />
        {:else}
          <div class="book-cover flex h-full w-full flex-col justify-between overflow-hidden rounded-md p-[7%] text-white">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.2" class="opacity-70"><path d={typeIcon(item.type)} /></svg>
            <span class="cover-title line-clamp-3 break-words">{item.title}</span>
          </div>
        {/if}
      </div>
      {#if stamp}<span class="ui-stamp absolute -left-1.5 top-2 z-10">{stamp}</span>{/if}
    </div>
    <div class="shelf" aria-hidden="true"></div>
    <div class="book-title line-clamp-2 px-0.5 text-sm font-medium leading-snug" title={item.title}>{@html highlight(item.title, query)}</div>
    <div class="mt-1 truncate px-0.5 text-xs text-text-secondary">{item.authors || 'Unknown author'}</div>
    {#if query && matchSnippet}
      <div class="mt-1.5 line-clamp-2 px-0.5 text-xs leading-snug text-text-secondary">{matchSnippet}</div>
    {/if}
    <div class="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-0.5 text-xs text-text-secondary">
      <span class="rounded border border-border bg-surface-1 px-1.5 py-0.5 font-medium">{format}</span>
      {#if item.category}<span class="min-w-0 truncate" title={item.category}>{item.category}</span>{/if}
      {#if item.year}<span class="ms-auto tabular-nums">{item.year}</span>{/if}
    </div>
  </button>
  {#if supportsThumbnail && onRead}
    <button class="read-action mt-2 flex min-h-8 w-full items-center justify-between gap-1 px-1 text-left text-xs font-medium"
      onpointerenter={onIntent} onfocus={onIntent}
      onclick={() => { warmEpubOnIntent(item); onRead?.(item); }}>
      <span>{isReading ? 'Continue reading' : 'Read book'}</span>
      <span class="read-arrow" aria-hidden={!isReading}>{isReading ? `${progressPercent}%` : '↗'}</span>
    </button>
  {/if}
</article>

<style>
  /* The cover is a physical object: it leans toward the pointer, carries a
     spine shadow on its left edge, and grounds itself with a soft shadow
     that deepens as it lifts toward the reader. */
  .cover-3d {
    transform: perspective(900px) rotateY(calc(var(--ry, 0) * 1deg)) rotateX(calc(var(--rx, 0) * 1deg));
    transition: transform 200ms cubic-bezier(0.23, 1, 0.32, 1), filter 200ms ease-out;
    filter: drop-shadow(0 10px 16px var(--cover-shadow));
  }
  .book-card:hover .cover-3d,
  .book-card:focus-within .cover-3d {
    will-change: transform;
  }
  .cover-3d::before {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    pointer-events: none;
    box-shadow:
      inset 5px 0 8px -4px rgb(0 0 0 / 28%),
      inset -2px 0 3px -1px rgb(255 255 255 / 22%),
      inset 0 1px 0 rgb(255 255 255 / 14%);
    z-index: 2;
  }
  .book-card:hover .cover-3d,
  .book-card:focus-within .cover-3d {
    filter: drop-shadow(0 18px 24px var(--cover-shadow-hover));
  }
  .book-card:focus-within .cover-3d {
    transform: perspective(900px) rotateY(-6deg) rotateX(2deg);
    outline: 2px solid var(--link);
    outline-offset: 3px;
  }
  .cover-stage::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: 10px;
    pointer-events: none;
    opacity: 0;
    transition: opacity 250ms ease-out;
    background: radial-gradient(420px circle at var(--mx, 50%) 18%, rgb(255 255 255 / 20%), transparent 46%);
  }
  .book-card:hover .cover-stage::after { opacity: 1; }
  .chosen .cover-3d {
    outline: 2px solid var(--link);
    outline-offset: 3px;
  }
  /* The shelf the book stands on: a plank with a lit top edge, a shaded
     front face, and a grounding shadow spilling onto the surface below. */
  .shelf {
    position: relative;
    height: 9px;
    margin: 12px -8px 10px;
    border-radius: 2px;
    background: linear-gradient(to bottom, var(--raised-top), var(--surface-3) 58%, color-mix(in srgb, var(--surface-3) 80%, black));
    box-shadow: var(--shelf-shadow);
    transition: box-shadow 250ms ease-out, background-color 250ms ease-out;
  }
  .shelf::after {
    content: "";
    position: absolute;
    left: 5%;
    right: 5%;
    top: 100%;
    height: 7px;
    background: radial-gradient(ellipse at center, var(--shelf-pool), transparent 70%);
  }
  .book-card:hover .shelf {
    box-shadow: var(--shelf-shadow-hover);
  }
  .chosen .shelf {
    background: linear-gradient(to bottom, var(--ink-top), var(--ink-bottom));
  }
  .book-cover {
    background: linear-gradient(90deg, rgb(0 0 0 / 25%) 0 5%, transparent 9%), var(--cover-color);
  }
  /* Paper first-page thumbnails are letterboxed inside the 2:3 stage;
     a paper-toned backing makes the sheet read as one surface instead
     of a white page floating between black bars. */
  .paper-cover { background: #f7f5f0; }
  .cover-title { font: 400 0.85rem/1.2 "IBM Plex Serif", Georgia, serif; }
  .book-title { min-height: 2lh; }
  .read-action { color: var(--text-secondary); }
  .read-action:hover { color: var(--text-primary); }
  .read-arrow {
    display: inline-block;
    transition: transform 180ms cubic-bezier(0.23, 1, 0.32, 1);
  }
  .read-action:hover .read-arrow { transform: translate(1px, -1px); }
</style>
