# Library patches to vendored `@intity/epub-js`

This directory is a vendored copy of `@intity/epub-js@0.3.98`
(version string `0.3.98+library.1`), consumed via
`"@intity/epub-js": "file:./vendor/epub-js"` in `web/svelte/package.json`.
Upstream: https://github.com/intity/epub-js (BSD-2-Clause, see LICENSE).

Patches are applied **directly to `dist/public/epub.js`** (the readable
webpack bundle our app imports) and marked with `[Library patch]` comments.
The server bundle (`dist/server/epub.cjs`) and minified bundle are **not**
patched — the app only loads `dist/public/epub.js`
(`src/lib/epubCache.ts`). Reader-side wrappers in
`web/svelte/src/lib/components/Reader.svelte` (queue hardening, display
timeouts, seek geometry, spread snap) remain as belt-and-braces and should
be revisited only after the patched fork has soaked.

## Patches

1. **Queue.dequeue — survive synchronous task throws.**
   `task.apply(...)` is wrapped in try/catch: on throw, the task's deferred
   is rejected and dequeue returns a resolved promise so `run()`'s
   continuation chain keeps flushing. Upstream: a sync throw escaped
   `dequeue`, leaving `running` stuck `true` and every later queued task
   (including `rendition.next()`) hanging forever.

2. **Rendition._display — settle the deferred on manager errors.**
   The manager rejection handler now calls `displaying.reject(err)`
   (upstream only emitted `DISPLAY_ERROR` and orphaned the promise), and a
   synchronous throw from `manager.display(...)` is caught, emitted, and
   rejected instead of escaping into the task queue.

3. **DefaultViewManager.display — no orphaned deferreds.**
   Existing-view branch: `locationOf`/`moveTo` wrapped in try/catch →
   reject. Append branch: the trailing `.then` gains a rejection handler so
   a throw in the success callback (e.g. `locationOf` inside
   `append().then`) rejects `displaying` instead of hanging with an
   unhandled rejection.

4. **DefaultViewManager.moveTo — aligned end-of-content clamp.**
   Overshoot clamps to `floor((scrollWidth − delta) / delta) * delta`
   instead of raw `scrollWidth − delta`, which is off-grid whenever the
   content width is not an exact delta multiple (spread-shifted landing).

5. **Locations — generate against an HTML-parsed DOM.**
   `Locations.process` re-parses the serialized section with
   `DOMParser` `text/html` before `parse()` (and `parse` accepts a
   Document directly). Upstream walks the XML DOM from `section.load()`,
   but `IframeView` renders via `document.write` into an HTML document;
   HTML parsing normalizes structure differently (implicit `<tbody>`,
   foster parenting of stray table content), shifting sibling indices so
   generated range CFIs don't resolve in the rendered DOM on
   table-bearing books. Verified by A/B on a real textbook corpus (pristine
   fork: range displays hang >3.5 s; patched: resolve and land at 61.2% /
   19.3% for 60% / 20% targets, CFI indices visibly shifting under HTML
   parsing). A synthetic table-heavy EPUB resolves on both forks (sanity
   corpus only; see `docs/deep-dives/epub-library-audit-2026-12-14.md`).

## Rebasing onto a new upstream version

1. Copy the new upstream package over this directory (keep `PATCHES.md`;
   delete `node_modules` from the copy).
2. Bump `version` to `<upstream>+library.1` and update the line above.
3. Re-apply patches 1–5 to `dist/public/epub.js` (search for the upstream
   snippets quoted in each patch; they may have moved).
4. `pnpm install` in `web/svelte`, then re-run the corpus checks:
   svelte-check, production build, headless range-CFI display race on
   table-heavy + real-book copies, scrub/turn sequence, desktop launch
   validation.
5. Consider retiring overlapping Reader.svelte wrappers only when a patch
   is proven in the desktop CEF shell as well as Chromium.
