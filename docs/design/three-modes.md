# Three modes — design draft

Status: **design only, nothing implemented yet.** Implementation target
(Svelte client in this repo vs. Rune prototype in
`~/Projects/rune/examples/library-rune`) is an open decision — see §9.
This document is deliberately platform-agnostic: zones, state, and API
wiring are the same either way, because both clients already speak the
same Deno API.

Sources: `~/Projects/Library-Rune/PLAN.md` (decisions D1–D4),
`~/Projects/Library-Rune/RESEARCH.md` (three reading classes,
2026-12-22), Rune prototype `examples/library-rune/src/main.rs`,
current Svelte client in `web/svelte/src`.

## 1. Principle

One catalog engine, three modes. The modes change only how the center
and right panes render the *same* query and the *same* selection —
never the data, the API, or the reading state machine
(`unread → queued → reading → finished/dropped`).

| Mode | Job | Stance |
|---|---|---|
| **Find** | "Get me that specific book" | Goal-oriented, fast, correct |
| **Research** | "Work through papers and their evidence" | Dense, keyboard-driven workbench |
| **Explore** | "What do I feel like reading?" | Faced-out covers, serendipity |

## 2. Shared shell

```
┌─────────┬──────────────────────────────┬──────────────┐
│ rail    │ center (mode-specific)       │ detail       │
│ 232px   │ flex                         │ 288px        │
│ hidden  │                              │ hidden in    │
│ in      │                              │ Explore      │
│ Explore │                              │ until opened │
└─────────┴──────────────────────────────┴──────────────┘
```

Shared state (carries across mode switches — switching mode never
loses your place):

- `mode: find | research | explore`
- `query: CatalogQuery { q, type, category, tag, purpose, sort, page }`
  (already exists: `web/svelte/src/lib/catalogQuery.ts`)
- `selectedId`, plus per-mode view state (Find: rows/covers;
  Research: tab; Explore: detail-open)
- search scope: catalog metadata vs. full-text content

Mode switcher: segmented pill (Find / Research / Explore), top of the
rail in Find/Research, in the top bar in Explore — as in the Rune
prototype's `mode_track` (`main.rs:562`) and `explore_topbar`
(`main.rs:646`).

Routing (Svelte option): one route, mode in the URL —
`/library?mode=find|research|explore` merged with the existing
catalog query params, so a mode+query is linkable and survives the
reader round-trip (`returnTo`). Existing routes (`/continue`,
`/queue`, `/collections`, `/review`, `/recent`) collapse into rail
views or mode surfaces instead of separate pages where §3–§5 say so.

## 3. Find mode — "Find a book"

Goal: shortest path from intent to the right item, then to reading.

Layout: rail + center + detail (all three zones).

- **Rail:** nav (Library, Collections, Continue, Reading queue,
  Recent, Settings) with count badges; facet lists (Type:
  Books/Papers/Theses; top Categories) acting as one-click filters.
  Prototype: `rail` + `facets` (`main.rs:691, 785`).
- **Center:** header ("Find a book", Rows/Covers segmented control),
  search field (placeholder names the scope: title/author/DOI/tag),
  active-filter chips + suggested facet chips, then the result list
  in the selected rendering. Load-more / pagination at foot.
  Prototype: `view` center branch (`main.rs:2194`).
- **Detail:** cover, metadata, reading actions (start/resume/queue/
  finish/drop), progress, evidence-confidence badges where present.
  Prototype: `detail` (`main.rs:1617`); Svelte equivalent today is
  `DetailPanel.svelte`.

Both renderings (rows / covers) show the *same* paged query — this
split already exists in Svelte (`LibraryTable.svelte` /
`BookCard.svelte`, `view` state in `routes/library/+page.svelte`) and
in Rune (`View::{Rows,Covers}`, `item_row`/`cover_card`).

Existing Svelte behavior Find must keep: 180 ms debounced search,
previous results stay visible during refetch (thin progress bar, no
full-screen skeleton flash), content-search scope ("Inside books"),
bulk-select mode, facet popover with active-filter count.

## 4. Research mode — papers workbench

Goal: metadata quality is the product (Zotero lesson). Research is
Find's twin plus an evidence/review workflow integrated into the
detail pane — not a separate Review page.

Layout: rail + dense table center + tabbed detail.

- **Rail:** same as Find, plus Review entry (sets "needs review"
  filter). Facets emphasized.
- **Center:** dense table (title, authors, year, type, category,
  tags, progress, review flag), segment toggle All / Needs review,
  same search + chips as Find. Prototype: `research_center`
  (`main.rs:1254`).
- **Detail tabs** (`research_detail`, `main.rs:1438`;
  `ResearchTab::{Details,Evidence,Annotations}`):
  - *Details* — editable metadata fields (locked fields shown as
    locked), applied live to the same `Item` record.
  - *Evidence* — per-field source + confidence rows, and pending
    metadata suggestions with inline Apply/Reject (this absorbs the
    current `/review` route). Data: `/api/items/{id}/evidence`,
    `/api/items/{id}/suggestions`,
    `POST /api/metadata-suggestions/{id}/{apply|reject}`.
  - *Annotations* — the item's annotations/bookmarks; later,
    library-wide annotation search grouped by chapter, and
    copy-highlight-as-Markdown with a deep link back (CFIs make
    this native — Readest lesson).

Selection in Research is keyboard-first: arrow through the table,
detail updates in place, no navigation.

## 5. Explore mode — the shelf

Goal: serendipity and resuming. No rail; the shelf is the screen.

Layout: top bar (mode pill, search, runtime status, stats cluster:
today / this week / finished) + hero + faced-out cover shelves;
detail only when opened (Highlights).

- **Hero — Continue reading:** most-recently-active item, big cover,
  progress bar, "% · Xm today · Ym total", Resume (primary) and
  Highlights (opens detail) buttons. Data:
  `/api/reading/dashboard`. Prototype: `explore_center` hero
  (`main.rs:1067`); Svelte data already fetched for `/continue`.
- **Shelves:** one horizontal faced-out row per category (top ~4),
  "See all →" per shelf. Selecting a cover re-targets the hero.
  Prototype: `shelf`/`shelf_card` (`main.rs:985, 1027`).
- **Detail (on demand):** large cover, title, progress, "Your
  highlights" cards with Copy-as-Markdown, Resume button. No
  highlights yet → honest empty state. Prototype: `explore_detail`
  (`main.rs:1163`).

Explore's search filters the same catalog; clearing it returns to
the shelf view. Stats cluster also visible in Find/Research topbar
if space allows (prototype shows it in Explore only).

## 6. Smart Shelves (deferred, designed now)

Saved `CatalogQuery` presets (Kavita lesson: saved searches beat
static folders) shown in the rail: e.g. "Papers · ML · unread",
"Needs review", "Finished this term".

v1 design: presets stored client-side (localStorage), built-in three
above the fold, user-created by "Save current search". No backend
change. A backend version (sync across devices) is a later decision;
the query type is already serializable (`catalogQueryToParams`).

This is the one feature with no prototype and no current equivalent —
hence deferred until the three modes exist.

## 7. Data wiring (live API from slice 1)

No fixture mode; every surface reads the Deno API, as the Rune
prototype already does (`fetch_catalog`, `main.rs:2385`):

| Need | Endpoint(s) | Modes |
|---|---|---|
| Catalog + facets + pagination | `GET /api/search?...` (facets exclude own filter) | all |
| Full-text passages | content search (`/api/search/content`) | Find, Research |
| Stats (type/category counts) | `GET /api/stats` | rail facets |
| Item detail + edit | `GET/PUT /api/items/{id}` | all |
| Evidence / suggestions | `GET /api/items/{id}/evidence`, `.../suggestions`, apply/reject | Research |
| Reading dashboard (hero, stats) | `GET /api/reading/dashboard` | Explore, rail badges |
| Progress / sessions | `GET /api/reading/progress/{id}`, sessions | detail panes |
| Queue | `GET/POST/DELETE /api/reading/queue(+/reorder)` | rail, detail |
| Annotations / bookmarks | `GET /api/reading/annotations/{id}`, `.../bookmarks/{id}` | Research, Explore |
| Covers | `GET /api/thumbnail/{id}` | all |
| Collections | `GET/POST/PUT/DELETE /api/collections(+/{id}/items)` | rail view |
| Related ("nearby on the shelf") | `GET /api/items/{id}/related` | detail strip (later slice) |

TanStack Query keys and invalidation already exist on the Svelte
side (`runtimeQueries.ts`, `queryInvalidation.ts`); the Rune side
uses its own fetch-on-thread + message model. Either way: one
query per surface, selection drives detail fetches, mutations
invalidate catalog + dashboard.

## 8. Responsive, accessibility, motion

- Below ~48rem: rail becomes top bar / sheet, detail becomes a
  bottom sheet or full-screen takeover (selection → detail → back),
  Explore shelves scroll horizontally. Current Svelte library page
  already collapses preview under the list (`library/+page.svelte`
  media query) — modes inherit that pattern.
- Keyboard: `/` focuses search, `↑/↓` moves selection, `Enter`
  reads, mode switch via palette (⌘K commands gain Find/Research/
  Explore entries, AppShell `commands`). All interactive rows are
  real buttons/focusable elements with visible focus rings.
- Motion: springs or ≤300 ms ease-out curves only; press scale on
  cards; `prefers-reduced-motion` disables. (Carried from
  Library-Rune PLAN "Rune-side rules" and Svelte `motion.ts`.)

## 9. Open decisions (in order)

- **D-1 Implementation target.** Svelte client here (fastest, ships
  in the current product, reuses `DetailPanel`, table, query layer)
  vs. continue the Rune prototype in `~/Projects/rune` and keep this
  repo as backend + frozen preview (Library-Rune PLAN D1's original
  decision). Design above is written to serve either.
- **D-2 Route shape (if Svelte).** Single `/library?mode=` route
  (recommended: one engine, linkable, reader return preserved) vs.
  `/find`, `/research`, `/explore` routes sharing components.
- **D-3 Rail fate in Research/Find.** Keep current multi-route
  sidebar (Dashboard, Continue, Queue, Recent, Collections, All
  Library) mapped onto rail views, or adopt the prototype rail
  (Library, Collections, Continue, Reading queue, Review, Recent,
  Settings + facets)?
- **D-4 Reader.** Out of scope for the three modes (shelf-first,
  Library-Rune PLAN D3). Modes link into the existing readers; a
  Rune-native reader already exists in the prototype
  (`reader_view`/`pdf_view`, EPUB blocks + PDFium) if D-1 goes Rune.

## 10. Implementation slices (after D-1/D-2)

1. **Shell + mode switcher** — mode state in URL, pill in rail/topbar,
   selection + query carrying across switches; Find = today's library
   page under `mode=find`. Verify: `pnpm check`, manual snap/drive.
2. **Research mode** — dense table + tabbed detail (Details/Evidence/
   Annotations), suggestions apply/reject inline; `/review` route
   retired into it. Verify: evidence/apply round-trip on a real item.
3. **Explore mode** — topbar, hero from dashboard, category shelves,
   highlights detail. Verify: hero targets most-recent item; resume
   opens reader and returns to Explore.
4. **Rail facets + Smart Shelves v1** — facet rows wired to query,
   saved-search presets in localStorage.
5. **Polish** — related strip in detail, keyboard pass, responsive
   pass, reduced-motion check.

## 11. Design iteration log

- **Round 0 (2026-12-26) — Rune snaps.** Captured the prototype's
  four scenes with `--snap` (runs on fixtures; Deno sidecar absent,
  hence the "Starting…" pill): `snaps/rune/{rows,covers,research,explore}.png`.
  Borrowed: mode pill in rail, rail+badge nav, facet rows, search +
  chips, rows/covers toggle, detail stack, dense research table,
  tabbed detail, rail-less Explore topbar with stats cluster,
  continue-hero, category shelves. Problems noted in wireframe v1:
  covers double the title (on face and below); research titles
  truncate hard and the Evidence column is mostly "—"; Save and
  Continue both render primary; Explore shelves only show the
  current page's items (near-empty screen); hero minutes ("0m
  today") disagree with stats cluster ("42m today").
- **Round 1 — lo-fi HTML wireframes.** `wireframes/three-modes-lofi.html`
  (renders `snaps/wireframes/v1-{find,research,explore}.png`).
  Zones tagged A–K; dashed = stolen from Rune, solid = changed.
  Open questions for markup: (1) covers title on face only?
  (2) research table sub-line vs columns, Evidence-column rule?
  (3) Explore shelves populated per category — how many rows?
  (4) Explore detail panel — frame in round 2?
- **Round 2 (2026-12-26) — your markup applied.** E kept as-is
  (rows gain category; covers keep title on face and below).
  K kept and expanded: unlimited per-category shelves flowing down
  the page, each row filled by its own query, uniform 2:3 cover
  faces. **All evidence/confidence badges removed from the three
  modes** — the Evidence column, Evidence tab, and Needs-review
  segment are gone from Research; metadata problems (per-field
  source/confidence, pending suggestions, locked fields) get
  dedicated screen(s) designed separately, reached via rail
  Review. F alignment fixed: cover/title/author now share one
  flush-left column instead of centred cover over left text.
  Screens: `snaps/wireframes/v2-*.png`.
- **Round 3 (2026-12-26) — truncation, buttons, Explore detail.**
  G fixed with sub-line layout: title takes the full first line,
  creator/year/category move beneath; Creator/Year/Category columns
  removed. Detail action buttons slimmed (single-line, shorter
  labels Resume/Finish, smaller padding) with **icons only — no
  emojis anywhere in the UI** (also removed the 🔒 glyph from the
  locked-field mock). Clarified immediately after: not icon-only
  buttons — icons **sparingly**, only where they aid recognition
  (play on Resume/Continue, copy, lock, close); labelled commands
  (Save, Finish, Add to queue, Mark finished) stay text-only. Explore detail framed as zones L/M: shelves
  behind, panel slides in right — cover (flush-left, as F),
  progress, Resume, Your Highlights cards with chapter/page
  location and copy-as-Markdown (icon + text). Dedicated
  metadata-review screen(s) confirmed **after** the three modes.
  Screens: `snaps/wireframes/v3-*.png`.
- **Round 4 (2026-12-26) — resizable panel, highlights at scale.**
  L/M panel on the right is fine but **resizable**: drag grip on its
  left edge, ~260–440px, persisted, double-click resets (AppShell
  sidebar pattern). Highlight location line (Chapter · page) kept,
  but presentation redesigned for scale: the panel no longer lists
  all highlights — it shows the **latest 2**, one-line truncated
  with location + copy icon, a count in the heading, and “View all
  highlights” to the future dedicated highlights screen. Zero
  highlights → honest empty state. **Hi-fi agreed only once all
  lo-fi issues are resolved**; remaining lo-fi gaps: Research
  Annotations tab, Collections/Queue/Recent rail views, responsive
  behaviour, Find covers-rendering detail.
- **Round 5 (2026-12-26) — last lo-fi gaps framed.** N: Research
  Annotations tab (latest-2 cap as M, + user note, relative time,
  bookmarks list). O: rail-view centres — Collections cards
  (count + cover stack), Queue (drag-grip reorder rows), Recent
  (grouped by day, last-activity order); detail pane hidden.
  Q: Find covers anatomy — uniform 2:3 face, title ≤2 lines below,
  author · year, progress bar (hidden at 0% in hi-fi), selected
  outline, bulk checkbox overlay. P: responsive — rail collapses
  to mode pill + search with filters popover, covers 2-up, detail
  becomes a bottom sheet (Research table → sub-line cards, Explore
  shelves scroll horizontally). All lo-fi gaps now framed; hi-fi
  proceeds on approval. Screens: `snaps/wireframes/v5-*.png`.
- **Round 6 (2026-12-26) — current screens carried over.** At your
  request, three existing Svelte screens are kept in the new IA,
  framed as R/S and an upgraded O: **Dashboard** (current `/` —
  stat cards deep-linking to Find/Continue/Queue/Diagnostics,
  Continue panel top-3, Queue top-5, Recently added; sits above
  the modes as home), **Continue Reading** (current `/continue` —
  full 2-column card grid of everything in progress; distinct from
  Explore's single-item hero), and **Collections** upgraded in O
  to the current rich form (create form with name+description,
  card description, cover stack, "N books · ordered sequence",
  Delete; open view keeps edit/reorder/add-from-library). No
  behaviour or data changes — these screens already run on the
  live queries the modes use.
- **Round 10 (2026-12-26) — implementation decision + plan.**
  Target is Svelte in this repo (supersedes the Rune-sidecar
  decision in Library-Rune PLAN D1 for the client). The mode work
  is also the pragmatic code breakup: extract from the 815-line
  library page and 535-line DetailPanel only where modes force it.
  Full slice plan (0–9) saved by request at
  `~/.opencode/plan/library-three-modes-implementation-plan.md`.
  Implementation began same day: slices 0–9 landed in the Svelte
  client (mode in URL via catalogQuery, ModeSwitcher in rail +
  Explore topbar, Research table/tabs with evidence-free
  DetailPanel variant, Explore hero/per-category shelves/resizable
  highlights panel, Smart Shelves (localStorage), Queue/Recent as
  shared views usable as rail views and routes, kept Dashboard/
  Continue/Collections restyled, motion/affordance tokens in
  app.css). Verified: svelte-check 0 errors, production build
  green, Deno suite 117 passed, live drive screenshots in
  `snaps/impl/` (find/research/explore/dashboard).
- **Round 11 (2026-12-26) — Settings rewritten.** The old
  dual-purpose SettingsPanel (modal+embedded hybrid with remount
  and alignment hacks, duplicated theme logic, double-highlighted
  rail) was deleted. New `$lib/settings/`: SettingsShell (single
  active rail state), SettingGroup/SettingRow/SegmentedControl
  primitives, and one section component per panel (General,
  Library, Reading, Diagnostics, About; Cloud/Shortcuts reused).
  New local prefs (`uiPrefs.svelte.ts`): default view (boot
  redirect, once per session), default library layout, preview
  pane default, sidebar collapsed default (live-synced via
  event), and reset-local-preferences. Server settings (folders,
  page size, reading prefs) unchanged. Verified: check/build
  green, boot redirect to Explore tested in Chrome.
- **Round 7 (2026-12-26) — hi-fi v1 built and approved direction.**
  Lo-fi locked. `wireframes/three-modes-hifi.html` renders the
  locked frames with the app's real light tokens (copied from
  `app.css`; dark = 1:1 swap) and a live data snapshot from the
  running Deno backend (search/dashboard/stats/collections +
  `/api/thumbnail/{id}` covers, trimmed to used items in
  `wireframes/assets/`). Frames: Find (rows + detail), Research,
  Explore + resizable detail M, Dashboard R, Continue S,
  Collections. Items without thumbnails show designed generated
  faces. Known sample-data limits: Explore highlights are
  presentation samples (per-item annotations not sampled); queue
  papers show fallback faces (their thumbnails were not fetched
  by item id); collection stacks reuse other real covers as
  placeholders. Screens: `snaps/hifi/v1-*.png`. Next decision:
  implementation target (Svelte here vs Rune) — the hi-fi file
  serves either.
- **Round 8 (2026-12-26) — motion/interaction phase.** Layout
  design was already locked; motion prototyped per Emil Kowalski
  (`emil-design-eng` skill + emilkowal.ski posts "You Don't Need
  Animations", "7 Practical Animation Tips", "Great Animations";
  Rune prototype already follows Emil rules in its PLAN). Gate
  applied: no animation on keyboard/high-frequency actions
  (palette, mode switch via keyboard, list arrows — instant);
  purposeful only (feedback, spatial consistency, state change).
  Prototype in hi-fi Motion Lab (live demos): press scale(.97)
  160ms strong ease-out (--ease-out cubic-bezier(.23,1,.32,1)),
  cards .98; popover origin-aware from trigger, scale(.95)->1,
  180ms, ease-out vs ease-in comparison; panel slide enter
  250ms/exit 200ms asymmetric via interruptible CSS transitions
  (not keyframes) + direct grip resize 260-440px; bottom-sheet
  drag 1:1 with rubber-band + velocity dismiss (production:
  spring with velocity hand-off, bounce <=0.2); progress bars
  scaleX ease-out on mount only; frame entrances staggered
  40ms; hover gated (hover:hover and pointer:fine);
  prefers-reduced-motion drops movement, keeps fades. Springs
  reserved for sheet settle, resize release, queue reorder.
- **Round 9 (2026-12-26) — affordances, card press, mode swap,
  tag colours.** Destructive actions (Delete/Remove) use the
  error token: red text, pink hover wash, .97 press — never a
  solid red button outside a confirm. Links stay link-blue,
  primary stays ink, disabled muted, focus-visible gets a 2px
  link outline. Press-scale corrected per your note: whole-card
  clickable surfaces (Find rows, Continue cards, stat cards,
  collection cards) scale .98 and show pointer; container panels
  whose only pressables are their buttons (detail F/H, lab
  panels) do not scale — only the buttons do (.97). Mode swap:
  mouse = crossfade + 2px blur ~220ms ease-out on centre content
  (chrome swaps instantly; no width/layout animation), keyboard/
  palette = instant. Tag colours restrained and semantic only:
  Paper blue tint, Thesis violet tint, Book/eBook neutral,
  Finished success-green, Queued warning-amber; freeform tags and
  categories stay neutral (no rainbow per-tag colours — Rune's
  per-item accent pills were rejected for the hi-fi). All demoed
  live in Motion Lab 7–8.
