<script lang="ts">
  import type { Item } from "$lib/api";

  let { items, selectedId, onSelect, onNavigate }: {
    items: Item[];
    selectedId?: number;
    onSelect: (item: Item) => void;
    onNavigate: (dir: 1 | -1) => void;
  } = $props();

  function typeClass(item: Item): string {
    const t = (item.type ?? "").toLowerCase();
    if (t === "paper") return "type-pill paper";
    if (t === "thesis") return "type-pill thesis";
    if (t === "ebook") return "type-pill ebook";
    return "type-pill book";
  }
  function typeLabel(item: Item): string {
    const t = (item.type ?? "").toLowerCase();
    if (t === "paper") return "Paper";
    if (t === "thesis") return "Thesis";
    if (t === "ebook") return "eBook";
    return "Book";
  }
  function pct(item: Item): number | null {
    const p = (item as { progress?: { progress_percent?: number } }).progress?.progress_percent;
    return typeof p === "number" ? Math.round(p) : null;
  }
  function onKeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown") { event.preventDefault(); onNavigate(1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); onNavigate(-1); }
  }
</script>

<!-- Dense research table: title full first line, creator/year/category
     as sub-line (titles never truncate). Keyboard selection is instant
     by design — no transition on these rows. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard navigation of the results table) -->
<div
  class="overflow-hidden rounded-2xl border border-border bg-surface-0"
  role="region"
  aria-label="Research items"
  tabindex="0"
  onkeydown={onKeydown}
>
  <div class="grid grid-cols-[minmax(0,1fr)_6.5rem_7rem] gap-3 border-b border-border bg-surface-1 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.09em] text-text-secondary">
    <span class="min-w-0 truncate">Title / Creator · Year</span><span class="whitespace-nowrap">Type</span><span class="whitespace-nowrap text-right">Progress</span>
  </div>
  {#each items as item (item.id)}
    {@const p = pct(item)}
    <button
      type="button"
      class="research-row grid w-full grid-cols-[minmax(0,1fr)_6.5rem_7rem] items-center gap-3 border-b border-border/70 px-4 py-2.5 text-left last:border-b-0"
      class:sel={selectedId === item.id}
      aria-pressed={selectedId === item.id}
      onclick={() => onSelect(item)}
    >
      <span class="min-w-0">
        <span class="research-title text-sm font-medium text-text-primary">{item.title}</span>
        <span class="block truncate text-xs text-text-secondary">
          {[item.authors, item.year || null, item.category || null].filter(Boolean).join(" · ") || "Unknown"}
        </span>
      </span>
      <span><span class={typeClass(item)}>{typeLabel(item)}</span></span>
      <span class="text-right text-xs tabular-nums text-text-secondary">{p === null ? "—" : `${p}%`}</span>
    </button>
  {/each}
  {#if items.length === 0}
    <p class="px-4 py-8 text-center text-sm text-text-secondary">No items match this query.</p>
  {/if}
</div>

<style>
  .research-row { background: transparent; border-top: 0; border-left: 0; border-right: 0; cursor: pointer; }
  .research-row:hover { background: var(--surface-1); }
  .research-row.sel { background: var(--surface-3); box-shadow: inset 2px 0 0 var(--ink); }
  .research-title { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
</style>
