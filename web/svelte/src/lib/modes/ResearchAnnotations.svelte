<script lang="ts">
  import { onMount } from "svelte";
  import { api, type Annotation, type Bookmark, type Item } from "$lib/api";
  import { toast } from "$lib/toast.svelte";

  let { item }: { item: Item } = $props();

  let annotations = $state<Annotation[]>([]);
  let bookmarks = $state<Bookmark[]>([]);
  let failed = $state(false);

  onMount(() => {
    let cancelled = false;
    void Promise.all([api.annotations(item.id), api.bookmarks(item.id)])
      .then(([a, b]) => { if (!cancelled) { annotations = a; bookmarks = b; } })
      .catch(() => { if (!cancelled) failed = true; });
    return () => { cancelled = true; };
  });

  function locationLine(a: Annotation): string {
    return a.cfi_range || "Location unavailable";
  }
  function copyAsMarkdown(a: Annotation) {
    const md = `> ${a.text.replace(/\n/g, " ")}\n> — ${locationLine(a)}`;
    void navigator.clipboard?.writeText(md).then(
      () => toast("Highlight copied as Markdown"),
      () => toast("Copy failed"),
    );
  }
  const latest = $derived(annotations.slice(0, 2));
</script>

<div class="space-y-4 p-4">
  <section>
    <h3 class="ui-label text-text-muted">Annotations{#if annotations.length} · {annotations.length}{/if}</h3>
    {#if failed}
      <p class="mt-2 text-sm text-text-secondary">Annotations could not be loaded.</p>
    {:else if annotations.length === 0}
      <p class="mt-2 text-sm text-text-secondary">No highlights yet — they will land here as you read.</p>
    {:else}
      <div class="mt-3 space-y-2">
        {#each latest as a (a.id)}
          <article class="rounded-xl border border-border bg-surface-0 p-3">
            <p class="text-sm leading-relaxed text-text-primary">“{a.text}”</p>
            <p class="mt-1 text-xs text-text-secondary">{locationLine(a)}</p>
            {#if a.note}<p class="mt-1 text-xs text-text-secondary">{a.note}</p>{/if}
            <button type="button" class="ui-button mt-2 px-2.5 py-1 text-xs" onclick={() => copyAsMarkdown(a)}>Copy as Markdown</button>
          </article>
        {/each}
      </div>
      {#if annotations.length > 2}
        <p class="mt-2 text-xs text-text-secondary">Latest 2 of {annotations.length} — the full list lives on the dedicated highlights screen (later).</p>
      {/if}
    {/if}
  </section>

  <section>
    <h3 class="ui-label text-text-muted">Bookmarks{#if bookmarks.length} · {bookmarks.length}{/if}</h3>
    {#if bookmarks.length === 0}
      <p class="mt-2 text-sm text-text-secondary">No bookmarks in this item.</p>
    {:else}
      <ul class="mt-3 space-y-2">
        {#each bookmarks.slice(0, 4) as b (b.id)}
          <li class="rounded-lg border border-border bg-surface-0 px-3 py-2 text-sm text-text-secondary">
            {b.label ? `${b.label} — ` : ""}{b.location}
          </li>
        {/each}
      </ul>
      {#if bookmarks.length > 4}
        <p class="mt-2 text-xs text-text-secondary">And {bookmarks.length - 4} more in the reader.</p>
      {/if}
    {/if}
  </section>
</div>
