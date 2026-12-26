<script lang="ts">
  import ModeSwitcher from "./ModeSwitcher.svelte";
  import { api, type Annotation, type CategoryCount, type Item, type ReadingDashboard } from "$lib/api";
  import type { Mode } from "$lib/catalogQuery";
  import { toast } from "$lib/toast.svelte";

  let { dashboard, categories, mode, onMode, onRead, onSearch, onSeeAllCategory }: {
    dashboard: ReadingDashboard | null;
    categories: CategoryCount[];
    mode: Mode;
    onMode: (mode: Mode) => void;
    onRead: (item: Item) => void;
    onSearch: (q: string) => void;
    onSeeAllCategory: (category: string) => void;
  } = $props();
  let searchText = $state("");

  const accents = ["#303d65", "#385854", "#6c414d", "#715134", "#494065", "#4a5a6a"];
  const accent = (id: number) => accents[Math.abs(id) % accents.length];

  const prettify = (slug: string) => slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  let selected = $state<Item | null>(null);
  let detailOpen = $state(false);
  let highlights = $state<Annotation[]>([]);
  let panelWidth = $state(Number(typeof localStorage !== "undefined" ? localStorage.getItem("library-explore-detail-width") : "") || 300);
  let resizing = $state(false);

  const hero = $derived(selected ?? dashboard?.currently_reading[0]?.item ?? null);
  const heroProgress = $derived(
    hero ? (dashboard?.currently_reading.find((e) => e.item.id === hero.id)?.progress?.progress_percent ?? hero.progress?.progress_percent ?? 0) : 0,
  );
  const continueItems = $derived((dashboard?.currently_reading ?? []).slice(0, 8).map((e) => e.item));

  // All categories, biggest first. Each section fetches lazily as it
  // approaches the viewport (serendipity page: long by design).
  const sortedCategories = $derived(
    [...categories].filter((c) => c.name).sort((a, b) => b.count - a.count),
  );
  let shelfItems = $state<Record<string, Item[]>>({});
  let shelfLoading = $state<Record<string, boolean>>({});

  async function fetchCategory(category: string) {
    if (shelfItems[category] || shelfLoading[category]) return;
    shelfLoading = { ...shelfLoading, [category]: true };
    try {
      const r = await api.search("", { category, limit: 24, sort: "added" });
      shelfItems = { ...shelfItems, [category]: r.items ?? [] };
    } catch {
      shelfItems = { ...shelfItems, [category]: [] };
    } finally {
      shelfLoading = { ...shelfLoading, [category]: false };
    }
  }

  function lazySection(node: HTMLElement, category: string) {
    const io = new IntersectionObserver(
      (es) => { if (es.some((e) => e.isIntersecting)) { void fetchCategory(category); io.disconnect(); } },
      { rootMargin: "600px 0px" },
    );
    io.observe(node);
    return { destroy() { io.disconnect(); } };
  }

  $effect(() => {
    const id = hero?.id;
    highlights = [];
    if (!id || !detailOpen) return;
    let cancelled = false;
    void api.annotations(id).then((a) => { if (!cancelled) highlights = a; }).catch(() => {});
    return () => { cancelled = true; };
  });

  function pick(item: Item) { selected = item; }
  function openHighlights(item: Item) { selected = item; detailOpen = true; }
  function copyAsMarkdown(a: Annotation) {
    const md = `> ${a.text.replace(/\n/g, " ")}\n> — ${a.cfi_range || "Location unavailable"}`;
    void navigator.clipboard?.writeText(md).then(() => toast("Highlight copied as Markdown"), () => toast("Copy failed"));
  }
  function fmtMins(m: number): string { return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`; }

  function startResize(event: PointerEvent) {
    event.preventDefault();
    resizing = true;
    const startX = event.clientX;
    const startW = panelWidth;
    const move = (e: PointerEvent) => { panelWidth = Math.max(260, Math.min(440, startW - (e.clientX - startX))); };
    const stop = () => {
      resizing = false;
      localStorage.setItem("library-explore-detail-width", String(panelWidth));
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  }
</script>

{#snippet coverCard(item: Item, w: string)}
  {@const pct = Math.round(item.progress?.progress_percent ?? 0)}
  <button type="button" class="shelf-card" style={`--w:${w}`} onclick={() => pick(item)} aria-label={`Select ${item.title}`}>
    <span class="shelf-cover" style={`background:${accent(item.id)}`}>
      <span class="shelf-face-title">{item.title}</span>
      <span class="shelf-face-author">{item.authors || ""}</span>
      <img src={`/api/thumbnail/${item.id}`} alt="" loading="lazy" decoding="async" onerror={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = "hidden")} />
    </span>
    <span class="shelf-title">{item.title}</span>
    <span class="shelf-meta">{[item.authors, item.year || null].filter(Boolean).join(" · ")}</span>
    {#if pct > 0}<span class="bar shelf-bar"><span class="bar-fill" style={`transform:scaleX(${pct / 100})`}></span></span>{/if}
  </button>
{/snippet}

<div class="explore flex h-full min-h-0">
  <div class="flex min-w-0 flex-1 flex-col">
    <div class="explore-topbar">
      <ModeSwitcher {mode} onSelect={onMode} />
      <form class="shelf-search-form" role="search" onsubmit={(e) => { e.preventDefault(); onSearch(searchText); }}>
        <label class="sr-only" for="explore-search">Search library</label>
        <input id="explore-search" class="ui-field explore-search-input" type="search" placeholder="Search in your library…" bind:value={searchText} autocomplete="off" />
      </form>
      {#if dashboard}
        <span class="stat-cluster" aria-label="Reading stats">
          <b>{fmtMins(dashboard.today_reading_minutes ?? 0)}</b> today · <b>{fmtMins(dashboard.week_reading_minutes ?? 0)}</b> this week · <b>{dashboard.currently_reading.length}</b> in progress
        </span>
      {/if}
    </div>

    <div class="explore-scroll">
      {#if hero}
        <section class="hero" aria-label="Continue reading">
          <div class="hero-cover" style={`background:${accent(hero.id)}`}>
            <span class="shelf-face-title">{hero.title}</span>
            <span class="shelf-face-author">{hero.authors || ""}</span>
            <img src={`/api/thumbnail/${hero.id}`} alt="" onerror={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = "hidden")} />
          </div>
          <div class="min-w-0 flex-1">
            <p class="kicker">CONTINUE READING</p>
            <h2 class="hero-title">{hero.title}</h2>
            <p class="s">{hero.authors || "Unknown author"}{hero.year ? ` · ${hero.year}` : ""}</p>
            <div class="bar hero-bar" role="progressbar" aria-valuenow={Math.round(heroProgress)} aria-valuemin="0" aria-valuemax="100" aria-label={`Progress in ${hero.title}`}>
              <span class="bar-fill" style={`transform:scaleX(${heroProgress / 100})`}></span>
            </div>
            <p class="s">{Math.round(heroProgress)}% read</p>
            <div class="mt-3 flex gap-2">
              <button type="button" class="ui-button" onclick={() => openHighlights(hero)}>Highlights</button>
              <button type="button" class="ui-button-primary px-4" onclick={() => onRead(hero)}>
                <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z" fill="currentColor"/></svg>Resume
              </button>
            </div>
          </div>
        </section>
      {:else if !dashboard}
        <div class="hero" aria-hidden="true">
          <span class="skel-cover" style="width:6.5rem"></span>
          <div class="min-w-0 flex-1">
            <div class="skel-line" style="width:38%"></div>
            <div class="skel-line mt-2.5" style="width:72%"></div>
            <div class="skel-line mt-2" style="width:52%"></div>
            <div class="skel-line mt-4" style="width:42%;height:14px"></div>
          </div>
        </div>
        <span class="sr-only" role="status">Loading your library…</span>
      {:else}
        <p class="s p-2">Nothing in progress yet — pick a cover below or find something in Find mode.</p>
      {/if}

      {#if continueItems.length > 1}
        <div class="shelfhead"><b>Continue</b></div>
        <div class="shelf-row">{#each continueItems as item (item.id)}{@render coverCard(item, "8.5rem")}{/each}</div>
      {/if}

      {#each sortedCategories as cat (cat.name)}
        <section use:lazySection={cat.name} aria-label={`${prettify(cat.name)} books`}>
          <div class="shelfhead">
            <b class="shelf-name">{prettify(cat.name)}</b>
            <button type="button" class="see-all" onclick={() => onSeeAllCategory(cat.name)}>See all →</button>
          </div>
          {#if shelfItems[cat.name]?.length}
            <div class="shelf-row">{#each shelfItems[cat.name] as item (item.id)}{@render coverCard(item, "8.5rem")}{/each}</div>
          {:else if shelfLoading[cat.name] || !(cat.name in shelfItems)}
            <div class="shelf-row" aria-hidden="true">
              {#each Array(4) as _, i (i)}<span class="skel-cover"></span>{/each}
            </div>
          {:else}
            <p class="s">No items in this category yet.</p>
          {/if}
        </section>
      {/each}
    </div>
  </div>

  {#if detailOpen && hero}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex a11y_no_noninteractive_element_interactions (separator resize handle, keyboard-adjustable) -->
    <div class="grip" class:gripping={resizing} role="separator" aria-label="Resize detail panel" aria-valuemin="260" aria-valuemax="440" aria-valuenow={Math.round(panelWidth)} tabindex="0"
      onpointerdown={startResize}
      ondblclick={() => { panelWidth = 300; localStorage.setItem("library-explore-detail-width", "300"); }}
      onkeydown={(e) => { if (e.key === "ArrowLeft") panelWidth = Math.min(440, panelWidth + 16); if (e.key === "ArrowRight") panelWidth = Math.max(260, panelWidth - 16); }}
    ><span class="grip-dots" aria-hidden="true"></span></div>
    <aside class="explore-detail" style={`width:${panelWidth}px`} aria-label="Selected item highlights">
      <div class="flex items-start justify-between gap-3">
        <div class="hero-cover" style={`background:${accent(hero.id)};width:6.5rem`}>
          <span class="shelf-face-title">{hero.title}</span>
          <span class="shelf-face-author">{hero.authors || ""}</span>
          <img src={`/api/thumbnail/${hero.id}`} alt="" onerror={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = "hidden")} />
        </div>
        <button type="button" class="icon-btn" aria-label="Close highlights" onclick={() => (detailOpen = false)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>
        </button>
      </div>
      <div class="mt-3 font-semibold leading-snug">{hero.title}</div>
      <div class="s">{hero.authors || "Unknown author"}{hero.year ? ` · ${hero.year}` : ""}</div>
      <div class="bar mt-3" role="progressbar" aria-valuenow={Math.round(heroProgress)} aria-valuemin="0" aria-valuemax="100" aria-label={`Progress in ${hero.title}`}>
        <span class="bar-fill" style={`transform:scaleX(${heroProgress / 100})`}></span>
      </div>
      <p class="s mt-1">{Math.round(heroProgress)}% read</p>
      <button type="button" class="ui-button-primary mt-3 w-full" onclick={() => onRead(hero)}>
        <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z" fill="currentColor"/></svg>
        {heroProgress > 0 ? "Continue reading" : "Start reading"}
      </button>
      <h3 class="ui-label mt-5 text-text-muted">Highlights{#if highlights.length} · {highlights.length}{/if}</h3>
      {#if highlights.length === 0}
        <p class="mt-2 text-sm text-text-secondary">No highlights yet — they will land here as you read.</p>
      {:else}
        <div class="mt-3 space-y-2">
          {#each highlights.slice(0, 2) as a (a.id)}
            <article class="hl">
              <div class="flex items-start gap-2">
                <p class="hl-q">“{a.text}”</p>
                <button type="button" class="icon-btn shrink-0" aria-label="Copy highlight as Markdown" onclick={() => copyAsMarkdown(a)}>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="5" y="5" width="8" height="9" rx="1.5"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-5A1.5 1.5 0 0 0 3 3.5v5A1.5 1.5 0 0 0 4.5 10H5"/></svg>
                </button>
              </div>
              <p class="mt-1 text-xs text-text-secondary">{a.cfi_range || "Location unavailable"}</p>
            </article>
          {/each}
        </div>
        {#if highlights.length > 2}
          <p class="mt-2 text-xs text-text-secondary">Latest 2 of {highlights.length} — full list on the dedicated highlights screen (later).</p>
        {/if}
      {/if}
    </aside>
  {/if}
</div>

<style>
  .explore-topbar { display: flex; align-items: center; gap: 12px; padding: 10px 18px; background: transparent; }
  .shelf-search-form { flex: 1; min-width: 12rem; }
  /* Flat topbar search (hi-fi I): matches the bar's own surface, hairline
     border only — no grey field fill or inset shadow. */
  .explore-search-input { background: var(--surface-2); border-color: transparent; box-shadow: none; border-radius: 999px; min-height: 2.5rem; padding-left: 1rem; }
  .explore-search-input:hover { background: var(--surface-3); border-color: transparent; }
  .stat-cluster { margin-left: auto; padding: 5px 2px; font-size: 12.5px; color: var(--text-secondary); background: transparent; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .stat-cluster b { color: var(--text-primary); }
  .explore-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 18px 20px 28px; }
  .hero { display: flex; gap: 18px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface-1); padding: 18px; box-shadow: var(--shadow-raised); }
  .hero-cover { position: relative; width: 6.5rem; aspect-ratio: 2/3; flex: none; border-radius: 6px; overflow: hidden; color: #fff; display: flex; flex-direction: column; justify-content: space-between; padding: 9px; box-shadow: var(--cover-shadow); }
  .hero-title { font-size: 19px; font-weight: 650; letter-spacing: -0.015em; margin: 2px 0; }
  .kicker { font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; color: var(--link); margin: 0; }
  .hero-bar { width: min(340px, 100%); margin: 12px 0 6px; }
  .bar { height: 6px; border-radius: 999px; background: var(--surface-3); overflow: hidden; }
  .bar-fill { display: block; height: 100%; width: 100%; background: var(--ink); border-radius: inherit; transform-origin: left center; transition: transform 240ms var(--ease-out); }
  .shelfhead { display: flex; align-items: baseline; justify-content: space-between; margin: 22px 0 10px; }
  .see-all { background: transparent; border: 0; padding: 0; font-size: 12.5px; font-weight: 600; color: var(--link); cursor: pointer; transition: color 160ms var(--ease-out), transform 160ms var(--ease-out); }
  .see-all:hover { color: var(--link-hover); }
  .see-all:active { transform: scale(0.97); }
  .skel-cover { flex: none; width: 8.5rem; aspect-ratio: 2/3; border-radius: 5px; background: var(--surface-2); animation: pulse-fade 1.4s ease-in-out infinite; }
  .skel-line { height: 12px; border-radius: 6px; background: var(--surface-2); animation: pulse-fade 1.4s ease-in-out infinite; }
  @keyframes pulse-fade { 0%,100% { opacity: .55; } 50% { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .skel-cover { animation: none; } .see-all:active { transform: none; } }
  .shelf-name { text-transform: capitalize; font-size: 15.5px; letter-spacing: -0.01em; }
  .shelf-row { display: flex; flex-wrap: wrap; gap: 16px; }
  .shelf-card { flex: none; width: var(--w, 8.5rem); display: flex; flex-direction: column; text-align: left; background: transparent; border: 0; padding: 0; cursor: pointer; transition: transform 180ms var(--ease-out); }
  .shelf-card:active { transform: scale(0.98); }
  .shelf-cover { position: relative; display: flex; flex-direction: column; justify-content: space-between; aspect-ratio: 2/3; border-radius: 5px; overflow: hidden; color: #fff; padding: 9px; box-shadow: var(--cover-shadow); }
  .shelf-cover img, .hero-cover img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .shelf-face-title { font-size: 12px; font-weight: 600; line-height: 1.3; }
  .shelf-face-author { font-size: 10.5px; opacity: 0.85; }
  .shelf-title { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 2.7em; margin-top: 8px; font-size: 13px; font-weight: 600; line-height: 1.35; color: var(--text-primary); }
  .shelf-meta { display: block; font-size: 12px; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .shelf-bar { margin-top: 6px; }
  @media (hover: hover) and (pointer: fine) {
    .shelf-cover { transition: transform 200ms var(--ease-out), box-shadow 200ms ease; }
    .shelf-card:hover .shelf-cover { transform: translateY(-3px); box-shadow: var(--cover-shadow-hover); }
  }
  .grip { width: 14px; flex: none; background: var(--surface-2); border-left: 1px solid var(--border); display: grid; place-items: center; cursor: ew-resize; }
  .grip.gripping { background: var(--surface-3); }
  .grip-dots { width: 6px; height: 22px; background-image: radial-gradient(circle, var(--text-muted) 1.1px, transparent 1.3px); background-size: 6px 6px; }
  .explore-detail { flex: none; overflow-y: auto; border-left: 1px solid var(--border); background: var(--surface-1); padding: 18px 16px; }
  .icon-btn { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 8px; border: 1px solid transparent; background: transparent; color: var(--text-secondary); cursor: pointer; transition: transform 160ms var(--ease-out), background-color 160ms ease; }
  .icon-btn:hover { background: var(--surface-3); color: var(--text-primary); }
  .icon-btn:active { transform: scale(0.97); }
  .hl { border: 1px solid var(--border); border-radius: 10px; background: var(--surface-0); padding: 10px 12px; }
  .hl-q { font-size: 13.5px; line-height: 1.5; margin: 0; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; }
  @media (prefers-reduced-motion: reduce) {
    .shelf-card, .shelf-cover, .icon-btn, .bar-fill { transition: background-color 120ms ease !important; }
    .shelf-card:active, .icon-btn:active { transform: none; }
    .shelf-card:hover .shelf-cover { transform: none; }
  }
</style>
