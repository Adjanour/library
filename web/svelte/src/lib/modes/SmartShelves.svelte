<script lang="ts">
  import type { CatalogQuery } from "$lib/catalogQuery";

  let { current, onApply }: { current: CatalogQuery; onApply: (q: CatalogQuery) => void } = $props();

  interface Preset { name: string; query: Partial<CatalogQuery> }

  const KEY = "library-smart-shelves";
  const BUILTINS: Preset[] = [
    { name: "Papers · ML", query: { type: "paper", category: "machine-learning" } },
    { name: "Unfinished systems", query: { category: "systems", sort: "added" } },
    { name: "Thesis shelf", query: { category: "thesis" } },
  ];

  let saved = $state<Preset[]>([]);
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Preset[]; } catch { saved = []; }

  function apply(p: Preset) {
    onApply({ ...current, ...p.query, page: 1 });
  }
  function saveCurrent() {
    const name = window.prompt("Name this smart shelf", current.q || "My shelf");
    if (!name?.trim()) return;
    const { mode: _mode, page: _page, ...query } = current;
    saved = [...saved, { name: name.trim(), query }];
    localStorage.setItem(KEY, JSON.stringify(saved));
  }
  function remove(i: number) {
    saved = saved.filter((_, j) => j !== i);
    localStorage.setItem(KEY, JSON.stringify(saved));
  }
</script>

<div class="flex w-full flex-wrap items-center justify-end gap-1.5" aria-label="Smart shelves">
  <span class="ui-label mr-1 text-text-muted">Smart shelves</span>
  {#each BUILTINS as p (p.name)}
    <button type="button" class="shelf-chip" onclick={() => apply(p)}>{p.name}</button>
  {/each}
  {#each saved as p, i (p.name + i)}
    <span class="inline-flex items-center gap-1">
      <button type="button" class="shelf-chip" onclick={() => apply(p)}>{p.name}</button>
      <button type="button" class="ui-danger rounded-full px-1.5 text-xs" aria-label={`Remove smart shelf ${p.name}`} onclick={() => remove(i)}>×</button>
    </span>
  {/each}
  <button type="button" class="shelf-chip" onclick={saveCurrent}>Save current search</button>
</div>
