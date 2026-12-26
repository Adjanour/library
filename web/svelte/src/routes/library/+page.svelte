<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import BookCard from "$lib/components/BookCard.svelte";
  import LibraryTable from "$lib/components/LibraryTable.svelte";
  import SelectMenu from "$lib/components/SelectMenu.svelte";
  import DetailPanel from "$lib/components/DetailPanel.svelte";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import ErrorBanner from "$lib/components/ErrorBanner.svelte";
  import { describeApiError } from "$lib/apiError";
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
  import type { Mode } from "$lib/catalogQuery";
  import { initModeState, lastMode, rememberMode } from "$lib/modes/modeState.svelte";
  import { getPreviewDefault } from "$lib/settings/uiPrefs.svelte";
  import ResearchTable from "$lib/modes/ResearchTable.svelte";
  import ResearchAnnotations from "$lib/modes/ResearchAnnotations.svelte";
  import ExploreMode from "$lib/modes/ExploreMode.svelte";
  import QueueView from "$lib/modes/QueueView.svelte";
  import RecentView from "$lib/modes/RecentView.svelte";
  import SmartShelves from "$lib/modes/SmartShelves.svelte";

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
  let errorDetail = $state<string | undefined>(undefined);
  let previewOpen = $state(true);
  let filtersOpen = $state(false);
  let railView = $state<"queue" | "recent" | null>(null);
  let researchTab = $state<"details" | "annotations">("details");
  let modeAnim = $state(false);
  let appliedSearch = "";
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
  // Previous results stay on screen during refetches: loading and error
  // states only take over when there is nothing to show yet.
  const hasResults = $derived(items.length > 0 || insideMatches.length > 0);
  const activeFilterCount = $derived(
    [catalog.type, catalog.category, catalog.purpose, catalog.tag, catalog.sort].filter(Boolean).length,
  );
  function closeFiltersOnEscape(event: KeyboardEvent) {
    if (filtersOpen && event.key === 'Escape') filtersOpen = false;
  }
  function closeFiltersOutside(event: PointerEvent) {
    if (!filtersOpen) return;
    if (!(event.target as Element).closest?.('[data-filters-root]')) filtersOpen = false;
  }

  async function load(nextPage = catalog.page) {
    // Research mode is papers-only by definition; enforce at the query
    // boundary so facet clicks/URLs can't leak other types in.
    const request = { ...catalog, type: catalog.mode === "research" ? "paper" : catalog.type, page: nextPage };
    const version = ++loadVersion;
    loading = true;
    error = "";
    errorDetail = undefined;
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
      const described = describeApiError(cause, "Could not load the library.");
      error = described.message;
      errorDetail = described.detail;
    } finally {
      if (version === loadVersion) loading = false;
    }
  }

  function retryLoad() {
    void load();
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
    previewOpen = true;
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
    filtersOpen = false;
    if (searchTimer) clearTimeout(searchTimer);
    searchScope = scope;
    exitBulkMode();
    filterChanged();
  }
  function clearFilters() {
    // Preserve the active mode: clearing filters must not bounce
    // Research/Explore back to Find. Research's own default filter
    // is type=paper (papers-only mode).
    catalog = { ...defaultCatalogQuery(), mode: catalog.mode, type: catalog.mode === "research" ? "paper" : "" };
    syncUrl();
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

  function applySearch(search: string) {
    const params = new URLSearchParams(search);
    catalog = catalogQueryFromParams(params);
    if (catalog.mode === "research") catalog = { ...catalog, type: "paper" };
    initModeState(catalog.mode);
    if (!params.has("mode") && lastMode() !== "find") {
      catalog = { ...catalog, mode: lastMode() };
    }
    searchScope = params.get("scope") === "content" ? "content" : "catalog";
    const rail = params.get("rail");
    railView = rail === "queue" || rail === "recent" ? rail : null;
    researchTab = "details";
    modeAnim = localStorage.getItem("library-mode-anim") === "1";
    localStorage.removeItem("library-mode-anim");
    view =
      params.get("view") === "table" ||
      (!params.has("view") && localStorage.getItem("library-catalog-view") === "table")
        ? "table"
        : "covers";
    previewOpen = params.has("preview") ? params.get("preview") !== "closed" : getPreviewDefault();
    appliedSearch = search;
  }

  function syncUrl() {
    const params = catalogQueryToParams(catalog);
    if (searchScope === "content") params.set("scope", "content");
    if (view !== "covers") params.set("view", view);
    if (!previewOpen) params.set("preview", "closed");
    if (railView) params.set("rail", railView);
    const search = params.toString();
    appliedSearch = search ? `?${search}` : "";
    void goto(`/library${search ? `?${search}` : ""}`, { replaceState: true, keepFocus: true, noScroll: true });
  }

  /** Mouse switches animate (crossfade+blur via .mode-anim); keyboard switches are instant. */
  function setMode(next: Mode, animate: boolean) {
    if (catalog.mode === next && !railView) return;
    modeAnim = animate;
    railView = null;
    catalog = {
      ...catalog,
      mode: next,
      // Research is papers-only; other modes preserve the carried query.
      type: next === "research" ? "paper" : catalog.type,
    };
    rememberMode(next);
    syncUrl();
    if (next !== "explore" && items.length === 0 && searchScope === "catalog") void load(catalog.page);
  }

  function navigateSelection(dir: 1 | -1) {
    if (!items.length) return;
    const idx = selected ? items.findIndex((i) => i.id === selected!.id) : -1;
    const next = idx < 0 ? 0 : Math.min(items.length - 1, Math.max(0, idx + dir));
    void select(items[next]);
  }

  function onModeKeys(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null;
    if (target?.matches?.("input, textarea, select, [contenteditable]")) return;
    if (event.key === "1") setMode("find", false);
    else if (event.key === "2") setMode("research", false);
    else if (event.key === "3") setMode("explore", false);
  }

  // External navigations (sidebar pill/links) change ?mode=/?rail= while
  // this page stays mounted; internal syncUrl() updates appliedSearch
  // first so its own echo is ignored.
  $effect(() => {
    const search = page.url.search;
    if (search === appliedSearch) return;
    const prev = { ...catalog, scope: searchScope, view, previewOpen, railView };
    applySearch(search);
    const same =
      prev.mode === catalog.mode && prev.q === catalog.q && prev.type === catalog.type &&
      prev.category === catalog.category && prev.purpose === catalog.purpose && prev.tag === catalog.tag &&
      prev.sort === catalog.sort && prev.page === catalog.page && prev.scope === searchScope &&
      prev.view === view && prev.previewOpen === previewOpen && prev.railView === railView;
    if (!same) { if (!modeAnim) modeAnim = false; void load(catalog.page); }
  });

  // Research detail should never open empty: keep a selection in sync
  // with the current paper list (first row on entry/filter change).
  $effect(() => {
    if (catalog.mode !== "research" || items.length === 0) return;
    if (!selected || !items.some((i) => i.id === selected!.id)) {
      void select(items[0]);
    }
  });

  function setView(next: "covers" | "table") {
    view = next;
    localStorage.setItem("library-catalog-view", next);
  }

  onMount(() => {
    applySearch(window.location.search);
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

<svelte:window onpointerdown={closeFiltersOutside} onkeydown={(e) => { closeFiltersOnEscape(e); onModeKeys(e); }} />

<div
  class="library-page flex h-full min-h-0 flex-col gap-4 overflow-y-auto px-4 py-5 md:overflow-hidden md:px-7 md:py-6"
  class:preview-hidden={!previewOpen || !selected || catalog.mode === "research"}
>
{#key catalog.mode}
<div class="mode-surface flex min-h-0 flex-1 flex-col" class:mode-anim={modeAnim}>
{#if catalog.mode === "explore"}
  <ExploreMode
    {dashboard}
    {categories}
    mode={catalog.mode}
    onMode={(m) => setMode(m, true)}
    onRead={read}
    onSearch={(q) => { catalog = { ...catalog, mode: "find", q, page: 1 }; rememberMode("find"); syncUrl(); void load(1); }}
    onSeeAllCategory={(category) => { catalog = { ...catalog, mode: "find", q: "", type: "", tag: "", purpose: "", category, page: 1 }; rememberMode("find"); syncUrl(); void load(1); }}
  />
{:else if railView === "queue"}
  <div class="min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-7">
    <h2 class="ui-title mb-4 text-xl text-text-primary">Reading queue</h2>
    <QueueView />
  </div>
{:else if railView === "recent"}
  <div class="min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-7">
    <h2 class="ui-title mb-4 text-xl text-text-primary">Recent activity</h2>
    <RecentView />
  </div>
{:else}
  <header class="catalog-header flex min-w-0 shrink-0 flex-col gap-3 px-1">
    <div class="flex flex-wrap items-center gap-2.5">
      {#if catalog.mode === "find"}
      <div
        class="flex shrink-0 gap-0.5 rounded-full border border-border bg-surface-2/70 p-1 shadow-sm"
        role="group" aria-label="Catalog view"
      >
        <button
          class="view-choice rounded-full px-3.5 py-1.5 text-xs font-medium"
          aria-pressed={view === "covers"}
          onclick={() => setView("covers")}>
          <span class="catalog-icon" aria-hidden="true">{@html coversIcon}</span>
          Covers
        </button>
        <button
          class="view-choice rounded-full px-3.5 py-1.5 text-xs font-medium"
          aria-pressed={view === "table"}
          onclick={() => setView("table")}>
          <span class="catalog-icon" aria-hidden="true">{@html tableIcon}</span>
          Table
        </button>
      </div>
      {/if}

      <div class="flex min-w-0 flex-1 basis-[18rem] justify-center px-1">
        <form
          class="flex w-full max-w-xl items-center gap-3"
          role="search"
          onsubmit={(event) => {
            event.preventDefault();
            if (searchTimer) clearTimeout(searchTimer);
            catalog = { ...catalog, page: 1 };
            void load(1);
          }}
        >
          <fieldset class="flex shrink-0 items-center gap-0.5 rounded-full border border-border bg-surface-2/70 p-1 shadow-sm">
            <legend class="sr-only">Search scope</legend>
            <label class="cursor-pointer">
              <input class="peer sr-only" type="radio" name="scope" value="catalog" checked={searchScope === "catalog"} onchange={() => changeSearchScope("catalog")} />
              <span class="block rounded-full px-3 py-1.5 text-xs text-text-secondary transition-colors peer-checked:bg-surface-3 peer-checked:text-text-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-link">Library</span>
            </label>
            <label class="cursor-pointer">
              <input class="peer sr-only" type="radio" name="scope" value="content" checked={searchScope === "content"} onchange={() => changeSearchScope("content")} />
              <span class="block rounded-full px-3 py-1.5 text-xs text-text-secondary transition-colors peer-checked:bg-surface-3 peer-checked:text-text-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-link">Inside books</span>
            </label>
          </fieldset>
          <label class="sr-only" for="library-search">{searchScope === "catalog" ? "Search library" : "Search inside books"}</label>
          <div class="catalog-search-float relative min-w-0 flex-1">
            <span class="catalog-icon search-icon" aria-hidden="true">{@html searchIcon}</span>
            <input
              id="library-search"
              name="q"
              value={catalog.q}
              oninput={(event) =>
                queryChanged((event.currentTarget as HTMLInputElement).value)}
              class="ui-field catalog-search-input rounded-full"
              type="search"
              placeholder={searchScope === "catalog" ? "Search titles, authors, and metadata" : "Find passages in indexed documents"}
              autocomplete="off"
            />
            <span class="pointer-events-none absolute inset-y-0 end-3.5 flex items-center" aria-hidden="true"><kbd class="rounded-sm border border-border bg-surface-3 px-1.5 py-0.5 font-mono text-xs leading-none text-text-muted">/</kbd></span>
          </div>
        </form>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        {#if searchScope === "catalog"}
          <div class="relative" data-filters-root>
            <button
              type="button"
              class="ui-button h-9 rounded-full px-3.5 text-xs font-medium"
              class:!bg-surface-3={activeFilterCount > 0}
              aria-expanded={filtersOpen}
              aria-haspopup="true"
              aria-controls="catalog-filters-panel"
              aria-label={activeFilterCount ? `Filters, ${activeFilterCount} active` : 'Filters'}
              onclick={() => (filtersOpen = !filtersOpen)}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2.5 3.5h11l-4.2 4.8v4.2l-2.6 1.3V8.3L2.5 3.5z" /></svg>
              Filters
              {#if activeFilterCount > 0}<span class="grid h-5 min-w-5 place-items-center rounded-full bg-ink px-1 font-mono text-xs leading-none text-on-ink tabular-nums">{activeFilterCount}</span>{/if}
              <svg class="transition-transform duration-200 {filtersOpen ? 'rotate-180' : ''}" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
            </button>
            {#if filtersOpen}
              <div
                id="catalog-filters-panel"
                role="dialog"
                aria-label="Catalog filters"
                class="ui-popover absolute end-0 top-full z-30 mt-2 max-h-[calc(100dvh-7rem)] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-border bg-surface-1/95 p-3.5 shadow-raised backdrop-blur"
                style="transform-origin: top right"
              >
                <div class="flex items-center justify-between">
                  <span class="ui-label text-text-muted">Filters</span>
                  <button type="button" class="-mr-1 grid size-7 place-items-center rounded-md text-text-muted transition-colors hover:bg-surface-3 hover:text-text-primary" aria-label="Close filters" onclick={() => (filtersOpen = false)}>
                    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m3.5 3.5 9 9M12.5 3.5l-9 9" /></svg>
                  </button>
                </div>
                <div class="mt-2.5 space-y-2.5">
                  <div>
                    <span class="ui-label text-text-muted" id="filter-type-label">Type</span>
                    <div class="mt-1.5"><SelectMenu fullWidth value={catalog.type} options={(facets?.type ?? []).map((facet) => ({ value: facet.name, label: `${facet.name} (${facet.count})` }))} placeholder="All types" label="Filter by type" onChange={(value) => { catalog = { ...catalog, type: value }; filterChanged(); }} /></div>
                  </div>
                  <div>
                    <span class="ui-label text-text-muted">Category</span>
                    <div class="mt-1.5"><SelectMenu fullWidth value={catalog.category} options={categories.map((facet) => ({ value: facet.name, label: `${facet.name} (${facet.count})` }))} placeholder="All categories" label="Filter by category" onChange={(value) => { catalog = { ...catalog, category: value }; filterChanged(); }} /></div>
                  </div>
                  <div>
                    <span class="ui-label text-text-muted">Purpose</span>
                    <div class="mt-1.5"><SelectMenu fullWidth value={catalog.purpose} options={purposes.map((facet) => ({ value: facet.name, label: `${facet.name} (${facet.count})` }))} placeholder="All purposes" label="Filter by purpose" onChange={(value) => { catalog = { ...catalog, purpose: value }; filterChanged(); }} /></div>
                  </div>
                  <div>
                    <span class="ui-label text-text-muted">Tags</span>
                    <div class="mt-1.5"><SelectMenu fullWidth value={catalog.tag} options={tags.map((facet) => ({ value: facet.name, label: `${facet.name} (${facet.count})` }))} placeholder="All tags" label="Filter by tag" onChange={(value) => { catalog = { ...catalog, tag: value }; filterChanged(); }} /></div>
                  </div>
                  <div>
                    <span class="ui-label text-text-muted">Sort</span>
                    <div class="mt-1.5"><SelectMenu fullWidth value={catalog.sort} options={[{ value: "year", label: "Year (newest first)" }, { value: "added", label: "Date added (newest first)" }, { value: "size", label: "File size (largest first)" }]} placeholder={catalog.q ? "Relevance" : "Title (A–Z)"} label="Sort results" onChange={(value) => { catalog = { ...catalog, sort: value as CatalogQuery["sort"] }; filterChanged(); }} /></div>
                  </div>
                </div>
                <div class="mt-3 space-y-2 border-t border-border pt-2.5">
                  <Toggle checked={previewOpen} onChange={(next) => (previewOpen = next)} label="Show preview pane" />
                  <button type="button" class="ui-button selection-button w-full px-3 py-2 text-xs font-medium" aria-pressed={bulkMode} onclick={() => (bulkMode ? exitBulkMode() : (bulkMode = true))}>{bulkMode ? "Done selecting" : "Select items"}</button>
                </div>
                <div class="mt-3 flex items-center justify-between border-t border-border pt-2.5">
                  <button type="button" class="text-xs text-link disabled:opacity-40 disabled:opacity-40" disabled={activeFilterCount === 0 && !catalog.q} onclick={clearFilters}>Clear filters</button>
                  <button type="button" class="ui-button-primary px-3.5 py-1.5 text-xs" onclick={() => (filtersOpen = false)}>Done</button>
                </div>
              </div>
            {/if}
          </div>
        {/if}
        <button
          type="button"
          class="grid size-9 place-items-center rounded-full border transition-colors {previewOpen ? 'border-border bg-surface-3 text-text-primary shadow-sm' : 'border-border bg-surface-2/70 text-text-secondary hover:bg-surface-3 hover:text-text-primary'}"
          aria-pressed={previewOpen}
          aria-label="Toggle preview pane"
          title="Toggle preview pane"
          onclick={() => (previewOpen = !previewOpen)}
        >
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M10 3v10" /></svg>
        </button>
      </div>
    </div>

    <div class="flex items-center justify-between gap-3 border-t border-border pt-3">
      <span aria-live="polite" class="ui-label text-text-muted">{searchScope === "content" ? `${insideMatches.length} matching passages` : `${total.toLocaleString()} items on the shelf`}</span>
      {#if searchScope === "catalog" && (catalog.q || activeFilterCount > 0 || catalog.sort)}<button type="button" class="text-xs text-link" onclick={clearFilters}>Clear filters</button>{/if}
    </div>

    {#if catalog.mode === "find"}
      <SmartShelves current={catalog} onApply={(q) => { catalog = q; syncUrl(); void load(1); }} />
    {/if}

    {#if bulkMode}<div
        class="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-surface-1 p-3"
      >
        <div class="w-32">
          <label class="text-xs text-text-muted" for="bulk-category"
            >Category</label
          ><input
            id="bulk-category"
            class="ui-field mt-1 w-full text-xs"
            bind:value={bulkCategory}
            placeholder="research"
          />
        </div>
        <div class="w-32">
          <label class="text-xs text-text-muted" for="bulk-tags">Tags</label
          ><input
            id="bulk-tags"
            class="ui-field mt-1 w-full text-xs"
            bind:value={bulkTags}
            placeholder="comma,separated"
          />
        </div>
        <div class="w-32">
          <label class="text-xs text-text-muted" for="bulk-purpose"
            >Purpose</label
          ><input
            id="bulk-purpose"
            class="ui-field mt-1 w-full text-xs"
            bind:value={bulkPurpose}
            placeholder="learning"
          />
        </div>
        <div class="w-44">
          <label class="text-xs text-text-muted" for="bulk-collection"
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
          class="ui-button-primary px-3 py-2 text-xs"
          disabled={!bulkSelected.size || bulkSaving}
          onclick={() => void applyBulk()}
          >{bulkSaving ? "Saving…" : `Apply to ${bulkSelected.size}`}</button
        >
      </div>{/if}
  </header>

  {#if catalog.mode === "research"}
    <div class="research-layout flex min-h-0 flex-1 gap-4">
      <div class="research-scroll min-w-0 flex-1 overflow-y-auto pr-3.5">
        <ResearchTable {items} selectedId={selected?.id} onSelect={select} onNavigate={navigateSelection} />
        <p class="mt-3 px-1 text-xs text-text-muted">{total.toLocaleString()} items</p>
      </div>
      <aside class="research-detail flex w-72 shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface-0" aria-label="Research detail">
        <div class="flex shrink-0 gap-2 border-b border-border px-4 py-3" role="group" aria-label="Research detail tabs">
          <button type="button" class="ui-button px-3 py-1.5 text-xs" class:!bg-surface-3={researchTab === "details"} aria-pressed={researchTab === "details"} onclick={() => (researchTab = "details")}>Details</button>
          <button type="button" class="ui-button px-3 py-1.5 text-xs" class:!bg-surface-3={researchTab === "annotations"} aria-pressed={researchTab === "annotations"} onclick={() => (researchTab = "annotations")}>Annotations</button>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto">
          {#if selected}
            {#if researchTab === "details"}
              <DetailPanel
                item={selected}
                {progress}
                {sessions}
                isQueued={!!dashboard?.queue.some((entry) => entry.item_id === selected?.id)}
                onOpen={openFile}
                onDelete={(item) => void remove(item)}
                onRead={read}
                onSaved={saved}
                onProgressChanged={refreshSelected}
                onQueueChanged={loadFilters}
                hideEvidenceUi
                researchForm
              />
            {:else}
              <ResearchAnnotations item={selected} />
            {/if}
          {:else}
            <p class="p-4 text-sm text-text-secondary">Select an item to see its details.</p>
          {/if}
        </div>
      </aside>
    </div>
  {:else}
  <!-- The only scroll region: results and their pagination. -->
  <section
    class="cards-region min-h-0 shrink-0 md:overflow-y-auto md:pr-5"
    bind:this={cardsEl}
  >
    {#if error && !hasResults}<EmptyState
        tone="error"
        title="Library unavailable"
        message={error}
        detail={errorDetail}
        onRetry={retryLoad}
        retrying={loading}
        secondaryHref="/diagnostics"
        secondaryLabel="Open diagnostics"
      />
    {:else}
      {#if error}<div class="mb-4"><ErrorBanner message={error} detail={errorDetail} onRetry={retryLoad} retrying={loading} /></div>{/if}
      <p class="sr-only" role="status">{loading && !hasResults ? 'Loading books' : ''}</p>
      {#if loading && hasResults}
        <div class="mb-3 h-0.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true"><div class="refetch-bar h-full w-1/3 rounded-full bg-link"></div></div>
      {/if}
      {#if loading && !hasResults}
        {#if view === "table"}
          <div class="overflow-hidden rounded-2xl border border-border bg-surface-0" aria-busy="true" inert aria-hidden="true">
            {#each Array(8) as _}
              <div class="flex items-center gap-3 border-b border-border px-3 py-3 last:border-b-0">
                <div class="h-3.5 min-w-0 flex-1 animate-pulse rounded bg-surface-2"></div>
                <div class="h-3 w-24 shrink-0 animate-pulse rounded bg-surface-2"></div>
                <div class="h-3 w-16 shrink-0 animate-pulse rounded bg-surface-2"></div>
              </div>
            {/each}
          </div>
        {:else}
          <div class="book-grid" aria-busy="true" inert aria-hidden="true">
            {#each Array(Math.min(pageSize, 12)) as _}
              <div class="px-1.5 pt-2">
                <div class="mx-auto aspect-[2/3] w-[86%] animate-pulse rounded-md bg-surface-2"></div>
                <div class="mx-[-8px] mt-3 h-2 animate-pulse rounded bg-surface-3"></div>
                <div class="mt-2.5 h-3.5 w-4/5 animate-pulse rounded bg-surface-2"></div>
                <div class="mt-1.5 h-3 w-3/5 animate-pulse rounded bg-surface-2"></div>
                <div class="mt-2 h-3 w-1/3 animate-pulse rounded bg-surface-2"></div>
              </div>
            {/each}
          </div>
        {/if}
    {:else if searchScope === "content"}
      {#if insideMatches.length}
        <section
          class="mb-4 rounded-xl border border-border bg-surface-1 p-3"
          aria-label="Inside documents"
        >
          <div
            class="mb-2 text-xs font-medium uppercase tracking-wider text-text-muted"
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
                <span class="block px-2 pt-1 text-xs text-text-muted"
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
    {/if}

    {#if hasResults && totalPages > 1}
      <div
        class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-xs text-text-muted"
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

  {#if previewOpen && selected}<aside
      class="preview-rail flex w-full min-w-0 shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface-0 md:h-full md:w-auto md:min-h-0"
      aria-label="Selected item preview"
    >
      <div class="preview-heading flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
        <span class="text-xs font-semibold">Preview</span>
        <button type="button" class="-mr-1 grid size-7 place-items-center rounded-md text-text-muted transition-colors hover:bg-surface-3 hover:text-text-primary" aria-label="Close preview" title="Close preview" onclick={() => (previewOpen = false)}>
          <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m3.5 3.5 9 9M12.5 3.5l-9 9" /></svg>
        </button>
      </div>
      <div class="min-h-0 flex-1"><DetailPanel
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
        /></div>
    </aside>{/if}
  {/if}
{/if}
</div>
{/key}
</div>

<style>
  .library-page {
    --catalog-tint: var(--surface-tint);
    background: var(--surface-0);
    min-width: 0;
  }
  /* One radius system per header row: pill controls at this height are
     fully round (concentric with the segmented track), not squircle. */
  .catalog-header input.ui-field,
  .catalog-header .ui-button { border-radius: 999px; }
  .catalog-search-input {
    min-height: 2.5rem;
    padding-inline-start: 2.5rem;
    padding-inline-end: 2.75rem;
    font-size: 0.9375rem;
    box-shadow: var(--field-shadow), var(--float-shadow);
  }
  /* The hero search reads by fill and shadow, not a heavy outline:
     hairline border at rest, full-strength ring only on focus. */
  .catalog-search-input.ui-field:not(:focus-visible) {
    border-color: var(--border);
  }
  .catalog-search-input.ui-field:hover:not(:focus-visible) {
    border-color: var(--grey-6);
  }
  .catalog-search-float {
    transition: transform 220ms cubic-bezier(0.23, 1, 0.32, 1);
  }
  .catalog-search-float:focus-within {
    transform: translateY(-1px);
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
    background: var(--surface-3);
  }
  .selection-button[aria-pressed="true"] {
    background: var(--surface-3);
    border-color: var(--field-border);
  }
  .preview-heading { background: var(--surface-1); }
  .research-layout { grid-column: 1 / -1; margin-top: 1rem; }
  .research-scroll { scrollbar-gutter: stable; }
  /* The mode wrapper is the grid's only item: it must span both rows and
     let the results section (the one scroll region) shrink within it. */
  .mode-surface { grid-column: 1 / -1; grid-row: 1 / -1; min-height: 0; }
  .mode-surface .cards-region { min-height: 0; flex-shrink: 1; }
  .cards-region { scrollbar-gutter: stable; }
  /* Mouse mode switches crossfade+blur (~220ms); keyboard switches set
     modeAnim=false and stay instant. Reduced motion drops both. */
  .mode-surface.mode-anim { animation: mode-in 220ms var(--ease-out) both; }
  @keyframes mode-in {
    from { opacity: 0.35; filter: blur(2px); transform: scale(0.995); }
  }
  @media (prefers-reduced-motion: reduce) {
    .mode-surface.mode-anim { animation: none; }
  }
  @media (max-width: 47.99rem) {
    .research-detail { width: 100% !important; }
  }
  /* Narrow content column: stack detail under the table instead of
     squeezing the table's title column. */
  @media (max-width: 64rem) {
    .research-layout { flex-direction: column; }
    .research-detail { width: 100% !important; }
  }
  .refetch-bar {
    animation: refetch-slide 1.15s ease-in-out infinite;
  }
  @keyframes refetch-slide {
    from { transform: translateX(-110%); }
    to { transform: translateX(320%); }
  }
  @media (prefers-reduced-motion: reduce) {
    .refetch-bar { animation: none; width: 100%; }
  }
  .catalog-header {
    container-type: inline-size;
  }
  @container (min-width: 36rem) {
    .view-choice {
      gap: 0.375rem;
      padding-inline: 0.875rem;
    }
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
