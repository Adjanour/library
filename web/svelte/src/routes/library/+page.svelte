<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import BookCard from "$lib/components/BookCard.svelte";
  import LibraryTable from "$lib/components/LibraryTable.svelte";
  import SelectMenu from "$lib/components/SelectMenu.svelte";
  import DetailPanel from "$lib/components/DetailPanel.svelte";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import {
    api,
    type AppSettings,
    type CategoryCount,
    type Collection,
    type ContentSearchResult,
    type Item,
    type ReadingDashboard,
    type ReadingProgress,
    type ReadingSession,
    type SearchFacets,
    type TagCount,
  } from "$lib/api";
  import { toast } from "$lib/toast.svelte";
  import Pagination from "$lib/components/Pagination.svelte";
  import Toggle from "$lib/components/Toggle.svelte";
  import booksIcon from "$lib/icons/phosphor/books.svg?raw";
  import coversIcon from "$lib/icons/phosphor/squares-four.svg?raw";
  import tableIcon from "$lib/icons/phosphor/table.svg?raw";
  import searchIcon from "$lib/icons/phosphor/magnifying-glass.svg?raw";
  import { queryClient } from "$lib/queryClient";
  import { invalidate } from "$lib/queryInvalidation";
  import { runtimeQueries } from "$lib/runtimeQueries";
  import {
    catalogQueryFromParams,
    catalogQueryToParams,
    defaultCatalogQuery,
    type CatalogQuery,
  } from "$lib/catalogQuery";

  let catalog = $state<CatalogQuery>(defaultCatalogQuery());
  let items = $state<Item[]>([]);
  let facets = $state<SearchFacets | null>(null);
  let categories = $state<CategoryCount[]>([]);
  let tags = $state<TagCount[]>([]);
  let purposes = $state<TagCount[]>([]);
  let collections = $state<Collection[]>([]);
  let selected = $state<Item | null>(null);
  let progress = $state<ReadingProgress | null>(null);
  let sessions = $state<ReadingSession[]>([]);
  let dashboard = $state<ReadingDashboard | null>(null);
  let total = $state(0);
  let totalPages = $state(1);
  // Default the page size to the saved setting; settled once settings load.
  let pageSize = $state(24);
  let loading = $state(true);
  let error = $state("");
  let previewOpen = $state(true);
  let view = $state<"covers" | "table">("covers");
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let loadVersion = 0;
  let cardsEl = $state<HTMLElement | null>(null);
  let insideMatches = $state<ContentSearchResult[]>([]);
  let searchScope = $state<"catalog" | "content">("catalog");
  let passageGroups = $derived(Object.values(Object.groupBy(insideMatches, (match) => match.item.id)));
  let bulkMode = $state(false);
  let bulkSelected = $state<Set<number>>(new Set());
  let bulkCategory = $state("");
  let bulkTags = $state("");
  let bulkPurpose = $state("");
  let bulkCollectionId = $state("");
  let bulkSaving = $state(false);

  async function load(nextPage = catalog.page) {
    const request = { ...catalog, page: nextPage };
    const version = ++loadVersion;
    loading = true;
    error = "";
    try {
      if (searchScope === "content") {
        const content = request.q.trim().length >= 2
          ? await queryClient.fetchQuery(runtimeQueries.catalogContent(request.q.trim()))
          : [];
        if (version !== loadVersion) return;
        insideMatches = content;
        items = [];
        totalPages = 1;
        return;
      }
      const result = await queryClient.fetchQuery(runtimeQueries.catalog({
          q: request.q, type: request.type, category: request.category, tag: request.tag,
          purpose: request.purpose, sort: request.sort, page: request.page, limit: pageSize,
      }));
      if (version !== loadVersion) return;
      items = result.items ?? [];
      insideMatches = [];
      facets = result.facets ?? null;
      total = result.total;
      catalog = { ...catalog, page: result.page || request.page };
      totalPages = Math.max(
        1,
        result.total_pages || Math.ceil(result.total / pageSize),
      );
    } catch (cause) {
      if (version !== loadVersion) return;
      error =
        cause instanceof Error ? cause.message : "Could not load the library.";
    } finally {
      if (version === loadVersion) loading = false;
    }
  }

  async function loadFilters() {
    try {
      [categories, tags, purposes, dashboard, collections] = await Promise.all([
        api.categories(),
        api.tags(),
        api.purposes(),
        api.readingDashboard(),
        api.collections(),
      ]);
    } catch {
      /* the catalog remains usable if secondary facets are unavailable */
    }
  }

  async function select(item: Item) {
    selected = item;
    try {
      progress = await queryClient.fetchQuery(runtimeQueries.readingProgress(item.id));
    } catch {
      progress = null;
    }
    try {
      sessions = await queryClient.fetchQuery(runtimeQueries.readingSessions(item.id));
    } catch {
      sessions = [];
    }
  }

  function filterChanged() {
    catalog = { ...catalog, page: 1 };
    void load(1);
  }
  function queryChanged(next: string) {
    catalog = { ...catalog, q: next };
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      catalog = { ...catalog, page: 1 };
      void load(1);
    }, 180);
  }
  function changeSearchScope(scope: typeof searchScope) {
    if (scope === searchScope) return;
    if (searchTimer) clearTimeout(searchTimer);
    searchScope = scope;
    exitBulkMode();
    filterChanged();
  }
  function clearFilters() {
    catalog = defaultCatalogQuery();
    void load(1);
  }
  function toggleBulk(item: Item) {
    const next = new Set(bulkSelected);
    if (next.has(item.id)) next.delete(item.id);
    else next.add(item.id);
    bulkSelected = next;
  }
  function exitBulkMode() {
    bulkMode = false;
    bulkSelected = new Set();
  }
  function selectVisible() {
    bulkSelected = new Set(items.map((item) => item.id));
  }
  async function applyBulk() {
    if (!bulkSelected.size) return;
    const updates: Record<string, string> = {};
    if (bulkCategory.trim()) updates.category = bulkCategory.trim();
    if (bulkTags.trim()) updates.tags = bulkTags.trim();
    if (bulkPurpose.trim()) updates.purpose = bulkPurpose.trim();
    if (!Object.keys(updates).length && !bulkCollectionId) return;
    bulkSaving = true;
    try {
      const ids = [...bulkSelected];
      const messages: string[] = [];
      if (Object.keys(updates).length) {
        const result = await api.bulkUpdate(ids, updates);
        messages.push(`updated ${result.updated}`);
      }
      if (bulkCollectionId) {
        const collection = collections.find(
          (entry) => entry.id === Number(bulkCollectionId),
        );
        await Promise.all(
          ids.map((id) => api.addToCollection(Number(bulkCollectionId), id)),
        );
        messages.push(
          `added ${ids.length} to ${collection?.name ?? "collection"}`,
        );
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["catalog"] }),
        bulkCollectionId
          ? queryClient.invalidateQueries({ queryKey: ["collections"] })
          : Promise.resolve(),
      ]);
      toast(`${messages.join(" · ")} item${ids.length === 1 ? "" : "s"}`);
      bulkCategory = "";
      bulkTags = "";
      bulkPurpose = "";
      bulkCollectionId = "";
      exitBulkMode();
      await load();
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : "Bulk update failed");
    } finally {
      bulkSaving = false;
    }
  }
  function goToPage(next: number) {
    if (loading || next < 1 || next > totalPages || next === catalog.page) return;
    void load(next);
    cardsEl?.scrollTo({ top: 0, behavior: "smooth" });
  }
  function returnLocation(): string {
    const params = catalogQueryToParams(catalog);
    if (searchScope === "content") params.set("scope", "content");
    if (view !== "covers") params.set("view", view);
    if (!previewOpen) params.set("preview", "closed");
    const search = params.toString();
    return `/library${search ? `?${search}` : ""}`;
  }
  function read(item: Item) {
    void goto(
      `/reader/${item.id}?returnTo=${encodeURIComponent(returnLocation())}`,
    );
  }
  function openFile(item: Item) {
    void api.open(item.id);
  }
  async function saved(updated: Item) {
    selected = updated;
    items = items.map((item) => (item.id === updated.id ? updated : item));
    await invalidate.item(updated.id);
    toast(`Metadata updated for “${shortTitle(updated.title)}”`);
  }
  async function refreshSelected() {
    if (selected) await select(selected);
    await loadFilters();
  }
  async function remove(item: Item) {
    await api.delete(item.id);
    await invalidate.item(item.id);
    selected = null;
    toast(`Removed “${shortTitle(item.title)}” from the library`);
    await load();
    await loadFilters();
  }
  /** Toasts read better short. */
  function shortTitle(title: string) {
    return title.length > 40 ? `${title.slice(0, 39).trimEnd()}…` : title;
  }

  function setView(next: "covers" | "table") {
    view = next;
    localStorage.setItem("library-catalog-view", next);
  }

  onMount(() => {
    const params = new URLSearchParams(window.location.search);
    catalog = catalogQueryFromParams(params);
    searchScope = params.get("scope") === "content" ? "content" : "catalog";
    view =
      params.get("view") === "table" ||
      (!params.has("view") &&
        localStorage.getItem("library-catalog-view") === "table")
        ? "table"
        : "covers";
    previewOpen = params.get("preview") !== "closed";
    // Page size comes from settings before the first query so the initial
    // page holds the user's configured number of books.
    void api
      .settings()
      .then((settings: AppSettings) => {
        if (settings.catalog_page_size) pageSize = settings.catalog_page_size;
      })
      .catch(() => {
        /* fall back to the built-in default */
      })
      .finally(() => void Promise.all([load(catalog.page), loadFilters()]));
    return () => {
      if (searchTimer) clearTimeout(searchTimer);
    };
  });
</script>

<div
  class="library-page flex h-full min-h-0 flex-col gap-4 overflow-y-auto px-4 py-5 md:overflow-hidden md:px-7 md:py-6"
  class:preview-hidden={!previewOpen}
>
  <header class="catalog-header flex min-w-0 shrink-0 flex-col gap-3">
    <div
      class="catalog-tools shrink-0 rounded-2xl border border-border bg-surface-0 p-3 md:p-4"
    >
      <div class="flex flex-wrap items-end gap-2">
        <form
          class="catalog-search flex min-w-0 basis-full flex-col gap-2"
          role="search"
          onsubmit={(event) => {
            event.preventDefault();
            if (searchTimer) clearTimeout(searchTimer);
            catalog = { ...catalog, page: 1 };
            void load(1);
          }}
        >
          <fieldset class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary">
            <legend class="sr-only">Search scope</legend>
            <label class="inline-flex items-center gap-1.5">
              <input type="radio" name="scope" value="catalog" checked={searchScope === "catalog"} onchange={() => changeSearchScope("catalog")} />
              Library
            </label>
            <label class="inline-flex items-center gap-1.5">
              <input type="radio" name="scope" value="content" checked={searchScope === "content"} onchange={() => changeSearchScope("content")} />
              Inside books
            </label>
          </fieldset>
          <label class="sr-only" for="library-search">{searchScope === "catalog" ? "Search library" : "Search inside books"}</label>
          <div class="relative w-full">
            <span class="catalog-icon search-icon" aria-hidden="true">{@html searchIcon}</span>
            <input
              id="library-search"
              name="q"
              value={catalog.q}
              oninput={(event) =>
                queryChanged((event.currentTarget as HTMLInputElement).value)}
              class="ui-field catalog-search-input"
              type="search"
              placeholder={searchScope === "catalog" ? "Search titles, authors, and metadata" : "Find passages in indexed documents"}
              autocomplete="off"
            />
          </div>
        </form>
        <div class="flex min-h-11 max-w-full flex-wrap items-center gap-3">
          <div
            class="flex gap-0.5 rounded-xl border border-border bg-surface-2/70 p-1"
            role="group" aria-label="Catalog view"
          >
            <button
              class="view-choice rounded-lg px-3.5 py-1.5 text-xs font-medium"
              aria-pressed={view === "covers"}
              onclick={() => setView("covers")}>
              <span class="catalog-icon" aria-hidden="true">{@html coversIcon}</span>
              Covers
            </button>
            <button
              class="view-choice rounded-lg px-3.5 py-1.5 text-xs font-medium"
              aria-pressed={view === "table"}
              onclick={() => setView("table")}>
              <span class="catalog-icon" aria-hidden="true">{@html tableIcon}</span>
              Table
            </button>
          </div>
          <Toggle
            checked={previewOpen}
            onChange={(next) => (previewOpen = next)}
            label="Preview"
          />
        </div>
      </div>
      {#if searchScope === "catalog"}<div class="filter-grid mt-3 border-t border-border/70 pt-3">
        <SelectMenu
          value={catalog.type}
          options={(facets?.type ?? []).map((facet) => ({
            value: facet.name,
            label: `${facet.name} (${facet.count})`,
          }))}
          placeholder="All types"
          label="Filter by type"
          onChange={(value) => {
            catalog = { ...catalog, type: value };
            filterChanged();
          }}
        />
        <SelectMenu
          value={catalog.category}
          options={categories.map((facet) => ({
            value: facet.name,
            label: `${facet.name} (${facet.count})`,
          }))}
          placeholder="All categories"
          label="Filter by category"
          onChange={(value) => {
            catalog = { ...catalog, category: value };
            filterChanged();
          }}
        />
        <SelectMenu
          value={catalog.purpose}
          options={purposes.map((facet) => ({
            value: facet.name,
            label: `${facet.name} (${facet.count})`,
          }))}
          placeholder="All purposes"
          label="Filter by purpose"
          onChange={(value) => {
            catalog = { ...catalog, purpose: value };
            filterChanged();
          }}
        />
        <SelectMenu
          value={catalog.tag}
          options={tags.map((facet) => ({
            value: facet.name,
            label: `${facet.name} (${facet.count})`,
          }))}
          placeholder="All tags"
          label="Filter by tag"
          onChange={(value) => {
            catalog = { ...catalog, tag: value };
            filterChanged();
          }}
        />
        <SelectMenu
          value={catalog.sort}
          options={[
            { value: "year", label: "Year (newest first)" },
            { value: "added", label: "Date added (newest first)" },
            { value: "size", label: "File size (largest first)" },
          ]}
          placeholder={catalog.q ? "Relevance" : "Title (A–Z)"}
          label="Sort results"
          onChange={(value) => {
            catalog = { ...catalog, sort: value as CatalogQuery["sort"] };
            filterChanged();
          }}
        />
      </div>{/if}
    </div>

    <div
      class="catalog-status flex shrink-0 flex-wrap items-center justify-between gap-2 px-0.5 text-xs text-text-secondary"
    >
      <span aria-live="polite" class="font-medium tabular-nums">{searchScope === "content" ? `${insideMatches.length} matching passages shown` : `${total.toLocaleString()} ${total === 1 ? "item" : "items"}`}</span>
      {#if searchScope === "catalog"}<div class="flex items-center gap-3">
        {#if catalog.q || catalog.type || catalog.category || catalog.purpose || catalog.tag || catalog.sort}<button
            class="text-accent-text hover:underline"
            onclick={clearFilters}>Clear filters</button
          >{/if}<button
          class="ui-button selection-button px-3 py-1.5 text-xs font-medium"
          aria-pressed={bulkMode}
          onclick={() => (bulkMode ? exitBulkMode() : (bulkMode = true))}
          >{bulkMode ? "Cancel selection" : "Select items"}</button
        >
      </div>{/if}
    </div>

    {#if bulkMode}<div
        class="flex flex-wrap items-end gap-2 rounded-xl border border-accent/25 bg-accent/5 p-3"
      >
        <div class="w-32">
          <label class="text-[10px] text-text-muted" for="bulk-category"
            >Category</label
          ><input
            id="bulk-category"
            class="ui-field mt-1 w-full text-xs"
            bind:value={bulkCategory}
            placeholder="research"
          />
        </div>
        <div class="w-32">
          <label class="text-[10px] text-text-muted" for="bulk-tags">Tags</label
          ><input
            id="bulk-tags"
            class="ui-field mt-1 w-full text-xs"
            bind:value={bulkTags}
            placeholder="comma,separated"
          />
        </div>
        <div class="w-32">
          <label class="text-[10px] text-text-muted" for="bulk-purpose"
            >Purpose</label
          ><input
            id="bulk-purpose"
            class="ui-field mt-1 w-full text-xs"
            bind:value={bulkPurpose}
            placeholder="learning"
          />
        </div>
        <div class="w-44">
          <label class="text-[10px] text-text-muted" for="bulk-collection"
            >Add to collection</label
          ><select
            id="bulk-collection"
            class="ui-field mt-1 w-full text-xs"
            bind:value={bulkCollectionId}
            ><option value="">No collection</option
            >{#each collections as collection}<option value={collection.id}
                >{collection.name}</option
              >{/each}</select
          >
        </div>
        <button
          class="rounded-lg border border-border px-3 py-2 text-xs text-text-secondary hover:bg-surface-2 disabled:opacity-50"
          disabled={!items.length || bulkSaving}
          onclick={selectVisible}>Select visible</button
        ><button
          class="rounded-lg bg-accent px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
          disabled={!bulkSelected.size || bulkSaving}
          onclick={() => void applyBulk()}
          >{bulkSaving ? "Saving…" : `Apply to ${bulkSelected.size}`}</button
        >
      </div>{/if}
  </header>

  <!-- The only scroll region: results and their pagination. -->
  <section
    class="cards-region min-h-0 shrink-0 md:overflow-y-auto md:pr-1"
    bind:this={cardsEl}
  >
    {#if error}<EmptyState
        title="Library unavailable"
        message={error}
        actionLabel="Retry"
        actionHref="/library"
      />
    {:else if loading}
      <div class="book-grid" aria-hidden="true">
        {#each Array(Math.min(pageSize, 12)) as _}
          <div class="rounded-xl border border-border bg-surface-1 p-2.5">
            <div
              class="mb-2.5 aspect-[3/4] animate-pulse rounded-lg bg-surface-2"
            ></div>
            <div class="mb-1.5 h-3 animate-pulse rounded bg-surface-2"></div>
            <div
              class="mb-1.5 h-2 w-2/3 animate-pulse rounded bg-surface-2"
            ></div>
            <div class="h-2 w-1/3 animate-pulse rounded bg-surface-2"></div>
          </div>
        {/each}
      </div>
    {:else if searchScope === "content"}
      {#if insideMatches.length}
        <section
          class="mb-4 rounded-xl border border-accent/25 bg-accent/5 p-3"
          aria-label="Inside documents"
        >
          <div
            class="mb-2 text-[10px] font-medium uppercase tracking-wider text-text-muted"
          >
            Inside indexed documents
          </div>
          <div class="space-y-1.5">
            {#each passageGroups as group}
              {#if group?.[0]}
              <button
                class="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-surface-1"
                onclick={() => { previewOpen = true; void select(group[0].item); }}
              >
                <span class="text-xs font-medium text-text-primary"
                  >{group[0].item.title}</span
                >
              </button>
              {#each group as match}
                <span class="block px-2 pt-1 text-[10px] text-text-muted"
                  >{match.location}{match.heading
                    ? ` · ${match.heading}`
                    : ""}</span
                >
                <span class="block px-2 pb-2 text-xs text-text-secondary"
                  >{match.snippet
                    .replaceAll("<mark>", "")
                    .replaceAll("</mark>", "")}</span
                >
              {/each}
              {/if}
            {/each}
          </div>
        </section>
      {:else}
        <p class="p-4 text-sm text-text-secondary">{catalog.q.trim().length < 2 ? "Enter at least two characters to search indexed documents." : "No matching passages. Only indexed documents appear here."}</p>
      {/if}
    {:else}
      {#if items.length === 0}<EmptyState
          title="No matching items"
          message="Try another filter or scan a folder from Settings."
          actionHref="/settings"
          actionLabel="Open settings"
        />
      {:else if view === "table"}<LibraryTable
          {items}
          selectedId={selected?.id}
          onSelect={select}
          onRead={read}
          {bulkMode}
          {bulkSelected}
          onToggleBulk={toggleBulk}
        />
      {:else}<div class="book-grid">
          {#each items as item (item.id)}<BookCard
              {item}
              isSelected={selected?.id === item.id}
              query={catalog.q}
              isReading={!!item.progress && item.progress.status === "reading"}
              progressPercent={item.progress?.progress_percent ?? 0}
              {bulkMode}
              isBulkSelected={bulkSelected.has(item.id)}
              onClick={select}
              onRead={read}
              onToggleBulk={toggleBulk}
            />{/each}
        </div>{/if}
    {/if}

    {#if !loading && totalPages > 1}
      <div
        class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-[11px] text-text-muted"
      >
        <span>Page {catalog.page} of {totalPages} · {pageSize} per page</span>
        <Pagination
          page={catalog.page}
          {totalPages}
          onChange={goToPage}
          label="Library pagination"
        />
      </div>
    {/if}
  </section>

  {#if previewOpen}<aside
      class="preview-rail flex w-full min-w-0 shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface-0 md:h-full md:w-auto md:min-h-0"
      aria-label="Selected item preview"
    >
      <div class="preview-heading shrink-0 border-b border-border px-4 py-3 text-xs font-semibold">Preview</div>
      {#if selected}<div class="min-h-0 flex-1"><DetailPanel
          item={selected}
          {progress}
          {sessions}
          isQueued={!!dashboard?.queue.some(
            (entry) => entry.item_id === selected?.id,
          )}
          onOpen={openFile}
          onDelete={(item) => void remove(item)}
          onRead={read}
          onSaved={saved}
          onProgressChanged={refreshSelected}
          onQueueChanged={loadFilters}
        /></div>{:else}
        <div class="preview-empty grid min-h-52 flex-1 place-content-center justify-items-center gap-4 p-6 text-center">
          <span class="catalog-icon preview-symbol" aria-hidden="true">{@html booksIcon}</span>
          <p class="text-sm text-text-secondary">Select an item to preview it.</p>
        </div>
      {/if}
    </aside>{/if}
</div>

<style>
  .library-page {
    --catalog-tint: var(--surface-tint);
    background: linear-gradient(155deg, var(--catalog-tint), var(--surface-1) 45%);
    min-width: 0;
  }
  .catalog-search-input {
    min-height: 2.75rem;
    padding-inline-start: 2.5rem;
    border-radius: 0.75rem;
    font-size: 0.875rem;
  }
  .catalog-search-input::placeholder { color: var(--text-secondary); }
  .catalog-icon {
    display: inline-flex;
    width: 1rem;
    height: 1rem;
    flex: none;
  }
  .catalog-icon :global(svg) {
    width: 100%;
    height: 100%;
  }
  .search-icon {
    position: absolute;
    inset-inline-start: 0.95rem;
    top: calc(50% - 0.5rem);
    color: var(--text-secondary);
    pointer-events: none;
  }
  .view-choice, .selection-button { font-size: 0.8125rem; font-weight: 500; }
  .view-choice {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding-inline: 0.625rem;
    color: var(--text-secondary);
  }
  .view-choice:hover { color: var(--text-primary); }
  .view-choice[aria-pressed="true"] {
    color: var(--text-primary);
    background: var(--surface-0);
  }
  .view-choice[aria-pressed="true"] .catalog-icon { color: var(--accent-text); }
  .selection-button[aria-pressed="true"] {
    background: color-mix(in srgb, var(--surface-0) 88%, var(--accent));
    border-color: var(--accent);
  }
  .preview-heading { background: var(--surface-1); }
  .preview-empty {
    background: radial-gradient(ellipse at 50% 40%, var(--catalog-tint), var(--surface-0) 70%);
  }
  .preview-symbol {
    width: 3.5rem;
    height: 3.5rem;
    padding: 0.55rem;
    border: 1px solid var(--border);
    border-radius: 0.875rem;
    color: var(--accent-text);
    background: linear-gradient(145deg, var(--surface-0), var(--catalog-tint));
  }
  .catalog-header {
    container-type: inline-size;
  }
  @container (min-width: 36rem) {
    .catalog-search {
      flex: 1;
    }
    .view-choice {
      gap: 0.375rem;
      padding-inline: 0.875rem;
    }
  }
  .filter-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 7.4rem), 1fr));
    gap: 0.5rem;
  }
  .book-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 10rem), 1fr));
    gap: 0.75rem;
    align-items: start;
  }
  @media (min-width: 48rem) {
    .library-page {
      display: grid;
      grid-template-columns: minmax(0, 1fr) clamp(17rem, 29%, 25rem);
      grid-template-rows: auto minmax(0, 1fr);
      gap: 0.75rem 1rem;
    }
    .catalog-header {
      grid-column: 1 / -1;
    }
    .cards-region {
      grid-column: 1;
      grid-row: 2;
      scrollbar-width: thin;
      scrollbar-color: var(--text-muted) transparent;
    }
    .preview-rail {
      grid-column: 2;
      grid-row: 2;
    }
    .library-page.preview-hidden {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .cards-region {
    container-type: inline-size;
  }
  @container (min-width: 32rem) {
    .book-grid {
      grid-template-columns: repeat(auto-fill, minmax(11.75rem, 1fr));
      gap: 1rem;
    }
  }
</style>
