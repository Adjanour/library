# EPUB library audit — `@intity/epub-js` 0.3.98 (2026-12-14)

Follow-up to the navigation-wedge deep dive (v0.3.2). This session walked the fork
source directly, built a controlled test corpus, reproduced (or refuted) each
inventoried failure, found one new root cause, and shipped the safe wrapper-level
fixes. Line numbers refer to `node_modules/@intity/epub-js/dist/public/epub.js`
(18,925 lines) at version 0.3.98.

## Corpus and method

- **Synthetic Giant** — generated EPUB, 1 section, 6,000 paragraphs (~1.4 MB text, 751 pages at test settings). Plain paragraphs only.
- **Synthetic Chapters** — 12 sections × 60 paragraphs (regression baseline).
- **Synthetic Table Heavy** — 1 section, 3,000 paragraphs interleaved with tables containing stray `<p>` directly under `<table>` (foster-parenting triggers) and `<pre>` blocks. Shareable upstream repro.
- **Real book copy** — *Operating Systems Principles and Practice* (item 653, 1.1 MB) copied into an isolated fake-home library so the user's real catalog/saved positions were never touched.
- **Driving**: headless Chromium over CDP (Deno WebSocket client), device scale factors 1 / 1.25 / 1.5, odd viewport width 1441px. The reader's `window.__epubDebug` handle exposed rendition/book for probes.
- **Not achieved**: interactive desktop-CEF repro (no XTest/xdotool tooling in this environment; screenshots limited to Chromium). The P0 spread-clipping root cause in CEF remains unconfirmed — see below. Desktop verification was launch-validation only.

## Findings by class

### Queue (line 8143) — sync throw is fatal, by construction

`run()` continues via `this.dequeue().then(() => this.run())`. `dequeue()` invokes
the task with `task.apply(...)`; a synchronous throw escapes before a promise
exists, the continuation never fires, and `running` stays `true` forever — every
later `enqueue` (including `rendition.next()`, line 16734) queues behind a dead
queue. Async rejections are handled (deferred rejects, chain continues); only
**synchronous** throws kill it. Also note `run()` unconditionally clears
`paused`, so `pause()` is effectively a no-op once `run()` is called —
`Locations.generate` leans on pause+enqueue+run ordering.

Our wrapper (v0.3.2) already covers this. Fork-candidate fix: wrap the task
invocation in try/catch inside `dequeue` and reject the deferred.

### Rendition._display (16614) — errors emit an event instead of settling

```js
this.manager.display(section, target).then(() => {
  displaying.resolve(section);
}, err => {
  this.emit(EVENTS.RENDITION.DISPLAY_ERROR, err);   // displaying never rejected
}).then(() => { this.viewport.update(); });        // no rejection handler
```

Any manager failure orphans the caller's promise forever. Our
`displayWithTimeout` race is the workaround; the fork fix is one line
(`displaying.reject(err)`).

### DefaultViewManager.display (14949) — two distinct hang shapes

1. **Existing-view branch**: `scrollTo(view.offset())` then
   `moveTo(view.locationOf(target), …)`. `locationOf` can throw
   synchronously (next section), escaping `display()` → `_display` → the queued
   task → **queue death** (above). This is the scrub-within-a-section path: the
   section is already rendered, so every intra-section jump takes this branch.
2. **Append branch**: `append().then(view => { moveTo(view.locationOf(target)) … },
   err => displaying.reject(err)).then(view => { show; resolve })`. A throw in
   the success callback skips into a `.then` with **no rejection handler** —
   `displaying` never settles, unhandled rejection. This is the
   open/resume/jump-to-new-section path.

`moveTo` (15101) also clamps overshoot with `distX = scrollWidth - delta`, which
is **not** a delta multiple when final content width is an odd number of pages —
a spread-shifted landing. And `next()` uses relative `scrollBy(delta)`, so any
pre-existing sub-delta offset is preserved indefinitely. Both feed the P0
screenshot symptom.

### EpubCFI.toRange (7955) and Contents.locationOf (12955)

`toRange` throws `No startContainer found` (7979) when `findNode` returns null
for the start steps; it only recovers via `fixMiss` for offset-range errors on
nodes that *were* found. `Contents.locationOf` propagates the throw (no
try/catch around `toRange`), but silently returns `{left: 0, top: 0}` when no
position resolves — the "bare base parses fine, lands at section start" failure
is silent by design.

### Locations — and the parser-divergence root cause (new)

`Locations.parse` (8538) walks the section DOM from `section.load()` — an
**XML-parsed** document — and stores locations keyed by **range CFIs** (it
builds a start/end range per chunk; every generated location is the comma
form). Rendering, however, goes through `IframeView.load`, which writes the
serialized contents into an **HTML document** (`document.write`). HTML parsing
normalizes differently than XML parsing: implicit `<tbody>` insertion around
`<tr>`, foster-parenting of stray content inside tables, optional-element
implication. Sibling indices shift, so generated CFIs address nodes that do not
exist in the rendered DOM. `findNode` then returns null and the failures above
trigger — content-dependent, not universal.

Measured (raw `rendition.display(cfiFromPercentage(p))`, 3.5s race), pristine fork:

| Book | Range CFI display |
|---|---|
| Synthetic Giant (plain paragraphs) | **resolved, 41 ms**, landed 59.8% for 60% target |
| Synthetic Table Heavy (well-formed; stray `<p>` in `<table>`, `<pre>`) | **resolved, 25 ms**, landed 59.7% — *not* a discriminator (see correction below) |
| Operating Systems Principles (real, table/code-heavy) | **hangs** (>3.5 s timeout), both range forms |

A/B with the vendored parser patch (patch 5): the real book's CFIs shift
(`/1324`→`/1392`, `/570`→`/618` — the HTML-parsed tree genuinely differs) and
both range displays now resolve (596 ms → 61.2%, 139 ms → 19.3%). The
table-heavy synthetic resolves on both forks; an earlier "hang" observed with
it was an artifact of a malformed generator (a bare `<` in a `<pre>` made the
XHTML unparseable) and is retracted. The synthetic's stray-paragraph tables
apparently still resolve to *a* node under the wrong indices (close landing),
whereas the real book's deeper table structures produce paths that don't
resolve at all. Parser divergence remains the best explanation for the real
book; the synthetic just doesn't trigger the fatal variant.

Plain position CFIs minted from the *rendered* DOM (everything `relocated`
reports, selections) are self-consistent and resolve in ~1 ms. Conclusion:
`cfiFromPercentage` output must not be trusted on table-bearing books no matter
how the wrapper is written; the fork fix is to generate locations against the
rendered DOM (walk the iframe document after load) or validate-and-skip ranges
whose steps don't resolve. Our current mitigation (page-geometry seeks,
validated-candidate ladder for anchor jumps, timeouts everywhere) remains the
right wrapper posture.

Generation cost: controlled timing on the real-book copy completed before the
first post-ready poll (<1 s after ready; 431 locations), and the synthetic
1.4 M-char book generated 1,358 locations within ~5 s of open. The ~90 s
observation from 2026-12-13 did **not** reproduce under controlled conditions —
likely idle-callback scheduling plus main-thread contention while navigation was
wedged, not parse cost. Generation is now instrumented
(`locations-generated` diagnostic with duration + size) so future field data
settles it. Parse is synchronous over all text nodes with per-chunk
`EpubCFI.fromRange` path construction (`position()` rebuilds sibling lists per
step), so pathological DOMs (millions of nodes) would still hurt — unmeasured.

### Layout (11256) — the arithmetic behind the screenshot

`delta = viewportWidth`; `divisor = 2` when spread is auto/`both` and width ≥ 800;
`columnWidth = width/divisor − gap`; `pageWidth = columnWidth + gap`; first
column starts at `gap/2` padding. With an odd viewport (1441 px) `pageWidth`
is fractional (720.5) — measured aligned in Chromium at DSF 1 / 1.25 / 1.5:
`scrollLeft mod pageWidth == 0` after open, turns, and seeks in every probe.

The 2026-12-13 screenshot (columns clipped at *both* edges, offset ≈0.36 page
pitch) therefore does **not** reproduce in Chromium at any tested scale.
**Update (same day, from the user): the clipped spread was produced by toggling
the contents panel** — consistent with the resize/realign race (epub.js
re-measures layout mid-transition; our previous realign also dropped silently
when a navigation was in flight). In CEF
it plausibly arises from the paths above (moveTo clamp, resize races measuring
mid-transition deltas, scrollBy preserving offsets), possibly amplified by CEF
fractional scaling — unconfirmed without interactive CEF tooling. Shipped
mitigation: `snapSpreadToDelta()` re-aligns the settled scroll position to the
nearest delta multiple after every settled relocation (paginated mode has no
free user scroll, so this cannot fight the reader), and `scheduleLayoutRealign`
now retries through in-flight navigations and uses a timed display. Verified by
injecting a +340 px offset over CDP: after one page turn the position settled
back on-grid (mod 340 → 0), where stock epub.js `scrollBy` alone would have
preserved the offset forever.

### Relocated / Mapping — walk-from-root per event

`Rendition.located` (16800) calls `Mapping.page` → `findRanges` (12133), which
walks a TreeWalker **from the document root** to find the visible range, on
every relocation. Measured `currentLocation()` cost: 6 ms on the small chapters
book; cost necessarily grows with scroll depth in a giant section. Continuous
mode debounces scroll-end by 30 ms (`appendEventListeners`, timeout 30 for
continuous vs 0 for default), and `ContinuousViewManager.scrolled` enqueues a
`check()` per settle — measured just 2 relocated events in 6 s after programmatic
scrolls on the chapters book. The storm is bounded; the per-event walk is the
fork-side optimization candidate (cache the last found node and walk from
there).

### Percent semantics — decided: char-based is correct

`start.percentage` is set only when locations exist, as location-index fraction
(char-based, `Rendition.located` 16841; assigned in `generate` 8497). Before
generation it is absent (our reader estimates from displayed pages); the
definition therefore *switches* mid-session when generation lands — our seek
converges on whichever `currentLocation()` reports, with the geometry estimate
as fallback (improved today). Char-based is the right source of truth for
stored progress: page-based percentage changes with font size/content width,
char-based doesn't, which is what cross-device sync needs. Slider, bookmarks,
and sync should all stay char-based; displayed pages remain a progress estimate
only until locations land.

## Inventory status

| # | Failure | Status |
|---|---|---|
| 1 | Queue death on sync throw | **Wrapped** (dequeue hardening, v0.3.2). Fork fix candidate. |
| 2 | display() never settles on error | **Wrapped** (timeouts + queue race, v0.3.2). Fork fix is 1 line. |
| 3 | Range-CFI lottery | **Root-caused**: XML-vs-HTML parser divergence (implicit tbody, foster parenting). Wrapped (geometry seeks, validated candidates, timeouts). Fork fix: generate from rendered DOM. |
| 4 | relocated noise / silent seeks | **Handled** (debounce + syncFromRendition, v0.3.2). |
| 5 | Spread misalignment / clipping (P0) | **Mitigated**: snap guard + realign retry (today). CEF root cause unconfirmed — needs interactive CEF repro. |
| 6 | Locations generation cost | **Refuted as stated**: <1–5 s controlled. 2026-12-13 ~90 s likely idle-scheduling + contention. Now instrumented. |
| 7 | Scrolled relocation floods | Bounded in practice (30 ms debounce; 2 events/6 s measured). Per-event root-walk is the residual fork cost. |

## Fixes shipped today (wrapper-level, local-first unchanged)

- `snapSpreadToDelta()` after every settled relocation; `spread-snapped`
  diagnostic. Verified via injected-offset CDP test (340 px → 0) and full
  sequence re-run (scrub 60 → 61.2%, 20 → 20.2%, turns aligned throughout).
- `scheduleLayoutRealign` retries through in-flight navigations (was a silent
  drop) and uses `displayWithTimeout`.
- `seekByPercent` pre-locations convergence now falls back to the
  displayed-page estimate instead of stopping after one hop.
- `locations-generated` timing diagnostic.

## Vendor decision — outcome (2026-12-14)

**Decision: vendor and own the patches.** The package now lives at
`web/svelte/vendor/epub-js` (0.3.98+library.1) via a `file:` dependency, with
patches 1–5 documented in its `PATCHES.md`. Reader-side wrappers remain as
belt-and-braces until the patched fork soaks in the desktop shell. (The
wrapper-only alternative considered here is superseded by that decision;
upstream reports with the synthetic repros remain a nice-to-have.)

## Open items

1. Interactive CEF repro of P0 (needs xdotool/XTest or CEF remote debugging in
   the desktop shell). Trigger confirmed by the user: **contents panel
   toggle**; snap guard + moveTo clamp patch mitigate, CEF-side root cause
   (fractional-delta/resize race) still to pin down with an instrumented run.
2. Field data from `locations-generated` on table/code-heavy books.
3. Continuous-mode `currentLocation()` cost at 60% depth in a giant section.
4. Gate `window.__epubDebug` behind a diagnostics flag instead of shipping it
   unconditionally.
5. Persisted locations cache by content_hash — defer until timing data shows a
   need.
