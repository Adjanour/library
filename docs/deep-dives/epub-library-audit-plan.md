# EPUB library deep dive — work plan (2026-12-14, ~2 hours)

Follow-up to `docs/deep-dives/epub-navigation-wedge.md` (v0.3.2). The navigation
wedges are fixed in the *reader's* wrapper layer, but the screenshot evidence keeps
coming (spread columns clipping off both screen edges, 2026-12-13) and most of the
remaining weirdness is inside the `@intity/epub-js` fork itself. This session goes
through the library source directly — dist/public/epub.js is the readable build —
classifies every known failure, and decides patch-in-fork vs wrapper-per-fix with
evidence. Deliverable: an audit doc next to the wedge deep-dive plus fixes for the
top items we can land safely.

## Test corpus (build/reuse first, ~15 min)

1. **Item 653** — *Operating Systems Principles and Practice*: 2-section spine, one ~300-page section. Worst case for everything.
2. A normal multi-chapter book (small sections) — regression baseline.
3. A fixed-layout book (cover/spread edge cases).
4. A synthetic giant-section EPUB we generate ourselves (~5,000 paragraphs, 1 section) so repros are shareable upstream without the copyrighted book.

Modes to sweep: paginated spread=both / spread=none, scrolled/continuous, single-column narrow width, CEF fractional scaling (devicePixelRatio 1.25 / 1.5).

## Source map to walk

- `Queue` (line ~8143 of dist epub.js) — run/dequeue/pause semantics; our wrapper races every task. Find the remaining hang shapes.
- `Rendition._display` (~16614) and `DefaultViewManager.display` — every path that emits DISPLAY_ERROR without settling a deferred; every `.then` without a rejection handler on the display chain.
- `EpubCFI.toRange` (~7979) + `Contents.locationOf` — why range CFIs hang vs throw; is there a cheap synchronous validator the fork should expose?
- `Locations.generate` (~8477) — why a giant section takes ~2 min (pause=100ms per section batch? char-splitting cost?); can generation be lazy/streamed/cached to disk keyed by content_hash?
- `Layout.calculate` + `Snap` (~15667) + `moveTo` — the spread-clipping bug below.
- `ContinuousViewManager.check()` — scroll-storm cost; relocated floods in scrolled mode.
- Percent semantics: `Location.start.percentage` is location-index fraction (char-based), while `displayed.page` is geometry-based. They diverge wildly on dense books (page 15/294 reads 13%). Decide which is the reader's source of truth and unify.

## Known failure inventory (starting point, verify each still reproduces)

1. **Queue death on synchronous throw** — already wrapped in Reader.svelte; candidate for a real fork patch.
2. **display() never settles on error** — DISPLAY_ERROR emitted, deferred orphaned; managers' `.then` chains without catch.
3. **Range-CFI lottery** — `cfiFromPercentage` forms hang `locationOf`; bare bases resolve to (0,0) silently.
4. **relocated noise** — silent scrolls emit nothing; layout bursts emit transient junk; totals (294→312) mutate under re-pagination.
5. **Spread misalignment / column clipping** (user screenshot 2026-12-13): two-page spread settles offset so left and right columns are cut at both edges. Suspects: fractional `layout.delta`, divisor rounding in `moveTo`, CEF fractional scaling (never reproduced in Chromium — must repro in the desktop CEF shell at DPR 1.25/1.5), iframe width rounding. This is P0: it's visible on every spread turn.
6. **Locations generation cost** on giant sections (~2 min) and its queue interplay.
7. **Scrolled-mode relocation floods** — check()+relocated per scroll event storm; our 180ms debounce masks it, fork-side cost remains.

## Decisions to make (with evidence, not vibes)

- **Vendor strategy**: keep wrapping `node_modules/@intity/epub-js`, or vendor a patched fork into the repo? Wrappers are invisible to upgrades; patches are durable but a maintenance burden. Price both with the failure list above.
- **Percent source of truth**: char-based (stable, matches locations) vs geometry-based (matches what the user sees). Our seek converges on char-based today; confirm that's right for the slider, bookmarks, and cross-device sync.
- **Locations**: generate eagerly in idle (current), lazily per-section, or persist by content_hash? A persisted map would also speed reopen percent accuracy.

## Constraints (unchanged)

- Local-first behavior identical when unconfigured; no network calls added.
- Restore the user's reading preferences/settings after any automated browser tests mutate them.
- Verify in Chromium *and* in the desktop CEF build (the spread bug may be CEF-only); launch-validate installs.
- Honest release claims: Linux verified; Windows/macOS CI-built only.
