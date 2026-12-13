# Deep dive: how a 300-page single-section EPUB broke the reader, and how navigation was rebuilt on observed truth

*December 2026 · Library v0.3.2 · tested on "Operating Systems Principles and Practice, Volume 1: Kernels and Processes"*

Using the page slider in the EPUB reader could permanently kill navigation: after one scrub, page turns stopped working, arrow keys did nothing, and the slider refused to move forward — you had to drag it backward before it would go anywhere. This post is the full story of what was actually happening inside epub.js, how each bug was isolated with live instrumentation, and the navigation model the reader uses now. Everything below was verified against the book that triggered it, which turns out to be close to a worst-case input.

## The book that broke it

*Operating Systems Principles and Practice* is an ordinary, well-formed EPUB. Its spine has just **two sections**: a tiny cover page and one giant XHTML file containing the entire text — around 300 paginated spreads. That shape (few spine items, one enormous document) is legal and common for self-published and converted books, and it drives every weakness in the navigation stack at once:

- Percent-to-position conversion has almost no section granularity to lean on, so the reader must do real work inside one section.
- The document is big enough that its layout takes seconds to settle, which means lots of `relocated` noise while it does.
- Any "jump to section" fallback lands almost nowhere useful: with two sections, every coarse fallback maps to "start of everything" ≈ 0–13%.

A book with 30 small chapters would have hidden all four bugs discussed below. One giant chapter lights them all up.

## The epub.js primitives we depend on — and their failure modes

The reader is built on the `@intity/epub-js` fork. Four primitives matter, and each one has a failure mode that the stock reader treated as impossible.

### 1. The task queue dies permanently on a synchronous throw

Everything navigation-shaped goes through epub.js's serial task queue. `rendition.display(target)` is `q.enqueue(this._display, target)`, and even `rendition.next()` is `q.enqueue(this.manager.next)`. The queue's run loop is:

```js
run() {
  requestAnimationFrame(() => {
    if (this.length) {
      this.dequeue().then(() => this.run());
    } else { ... }
  });
}
```

`dequeue()` runs the task via `task.apply(...)`. If a task **throws synchronously**, the throw escapes before any promise exists: the `.then(() => this.run())` chain never continues, and `running` stays `true` forever. Every later `enqueue()` queues behind a queue that will never flush again.

And tasks *do* throw synchronously. `_display` resolves the target to a section, then calls `manager.display(section, target)`, which eventually calls `EpubCFI.toRange()` to turn the CFI into a DOM range. When a CFI references a node the rendered DOM doesn't contain, the fork throws `No startContainer found` — synchronously, mid-queue.

That single throw is the "reader is dead" bug: it freezes not just the current display but all future page turns, since they're queued behind it. The instrumentation proof: a fresh open of the book with a stale saved CFI showed exactly this stack in the console, with both Next/Prev buttons permanently disabled.

**Fix — harden the queue at the seams.** Once per rendition, wrap `dequeue` so it can never break the chain:

```ts
queue.dequeue = () => {
  try {
    const result = originalDequeue();
    if (result && typeof result.then === "function") {
      // Tasks can also hang without throwing (epub.js emits
      // DISPLAY_ERROR without settling its promise): resolve the
      // chain past them so the queue keeps flushing; the caller's
      // own timeout handles the hang.
      return Promise.race([result, neverSettledGuard(15_000)]);
    }
    return Promise.resolve(result);
  } catch {
    return Promise.resolve(); // sync throw: chain continues, caller hangs
  }
};
```

Two subtleties worth calling out:

- The sync-throw case settles the *queue's* chain but not the *caller's* deferred — `_display`'s promise was never created, so nothing ever resolves or rejects it. That's why every display call in the reader is separately raced with a timeout (next section).
- The second failure mode is a task whose promise **never settles**. This one doesn't throw — `_display`'s error path emits `DISPLAY_ERROR` and returns without resolving its deferred — so the run chain stalls silently with `running` still true. The race guard resolves the chain past such tasks after a bound; the caller still hangs, and the caller's own timeout covers it.

After hardening, a poisoned CFI costs one failed jump instead of the whole reader.

### 2. `display()` can hang without settling

`_display` wires its deferred to `manager.display(section, target)`:

```js
this.manager.display(section, target).then(() => {
  displaying.resolve(section);
}, err => {
  this.emit(EVENTS.RENDITION.DISPLAY_ERROR, err);   // ...but never settles `displaying`
});
```

The second handler is not a `.catch` on the promise the caller holds — it's the rejection handler of `manager.display`'s promise, and it emits an event instead of rejecting. So the promise the reader `await`s simply never settles. The same shape appears inside the manager: a failed `locationOf` inside an `append().then(...)` success callback propagates into a `.then` with no rejection handler, again stranding the deferred.

This is why the reader never trusts `await rendition.display(x)` alone. Every call goes through one helper:

```ts
function displayWithTimeout(target: string | number, ms = 6000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!rendition) return reject(new Error("Reader is not ready"));
    const timer = setTimeout(() => reject(new Error("Display timed out")), ms);
    let task: Promise<unknown>;
    try { task = Promise.resolve(rendition.display(target as never)); }
    catch (error) { clearTimeout(timer); return reject(error instanceof Error ? error : new Error("Display failed")); }
    task.then(
      () => { clearTimeout(timer); resolve(); },
      (error: unknown) => { clearTimeout(timer); reject(error instanceof Error ? error : new Error("Display failed")); },
    );
  });
}
```

Timeouts are tuned per intent: 6s for CFI jumps, 14s for opening a giant section (whose first render can legitimately take several seconds), and the open path races each attempt at 6s with rendition-method fallbacks on top. A timeout never unwedges epub.js's internals — it unwedges *our state machine*, which is what the UI depends on.

### 3. Range CFIs are a resolution lottery

`book.locations.cfiFromPercentage(p)` and text-selection highlights produce **range CFIs** — the comma form, e.g.:

```
epubcfi(/6/4!/4/1324,/6/2/1:245,/8/2/1:255)      form A: base carries the start element
epubcfi(/6/4!/4,/570/1:264,/574/1:204)           form B: base is bare, range continues under it
```

Feeding either form to `rendition.display()` hangs (see #2). Empirically, on the test book:

- A **plain position CFI** (no comma — exactly what `relocated` reports, e.g. `epubcfi(/6/4!/4/494/2/12/1:187)`) resolves in ~1ms and lands precisely. This is the only CFI form that is uniformly trustworthy, because it was produced *by the rendered DOM itself*.
- Stripping a range CFI to its base works when the base carries the start element (form A): `epubcfi(/6/4!/4/1324)` located at 91,148px and landed at 61.2% — char-accurate.
- Form B's bare base degenerates to "body at offset 0" — it "succeeds" and lands at the section start, silently wrong. Naively joining base + start-part (`/4` + `/570/1:264`) throws in `toRange` for many targets. There is no single string transform that rescues both forms, because the two forms have different grammars.

Lesson: don't try to be clever with string surgery on someone else's CFI grammar. The reader uses a two-tier rule:

- **For jumps to known anchors** (highlights, bookmarks, search matches): try a small ladder of candidate forms and *validate each against the rendered DOM* with the view's synchronous `locationOf` — exact joined form, base-plus-element-steps, base alone — and take the first that returns a real offset. `locationOf` costs microseconds, so the ladder is free.
- **For percent seeks**: don't use generated CFIs at all (next section).

### 4. `relocated` is noise, not signal

`relocated` fires far more often than "the user moved":

- The paginated manager scrolls *silently* for programmatic moves (`scrollTo(x, y, /* silent */ true)`) — **no relocated fires at all** for many seeks.
- Animated turns and progressive layout of a giant section emit bursts of intermediate positions — during one seek the reader observed ~180ms-cadence bursts stepping through the document, each reporting a transient percentage.
- Section re-layout (`displayed.total` moved 294 → 312 after re-pagination) changes the meaning of previously reported numbers.

Treating every `relocated` as ground truth is what made the slider "go back": a burst would overwrite the percent with a transient value, snap the thumb backward, and even save progress at a position the user never saw. The reader now treats relocation as a stream to be settled:

- Events are **debounced** (180ms trailing) so a burst collapses into its final value before anything reacts — percent, chapter label, end-of-book toast, progress sync.
- After every programmatic navigation, the reader calls `syncFromRendition()`, which reads `rendition.currentLocation()` — fresh, authoritative, computed on demand — and feeds it through the same reducer. Silent seeks (no relocated at all) are thereby covered.
- `pendingSeekPercent` holds the thumb at the user's dropped target until a *settled* position arrives, with a safety-net clear so it can never stick. A seek fired mid-flight is queued (latest wins) instead of dropped.

## The seek problem, and solving it without epub.js's lottery

Percent → position needs a mapping. epub.js offers two, and both fail for this book:

- `cfiFromPercentage` (before locations generate): unavailable — and even after generation, the produced CFIs are the range lottery above.
- The locations map itself: generation walks the whole book and takes on the order of two minutes for a 300-page single section — too slow to gate anything on.

But the reader *observes* solid geometry for free. Every settled relocation reports, for the currently rendered section, `displayed.page.index` and `displayed.page.total` (e.g. 166/294), and the paginated manager's container has a live `scrollWidth` — the physical extent of the section's column. Those are ground truth measured on the rendered DOM.

`seekByPercent` therefore aims and converges:

1. **Aim**: map the target percent onto global page units, using per-section page totals observed from relocations (sections never visited count as one page). Split the global target into (section, page-within-section), open that section if it isn't current, then scroll the manager with `moveTo({ left: spreadIndex * delta })` — respecting that one `delta` step is a *spread* (`layout.divisor` pages), a bug that initially doubled every jump distance.
2. **Verify**: read `rendition.currentLocation().start.percentage` — the fork's own char-based percentage, which is also what the slider displays, so the seek target and the displayed metric are the same quantity.
3. **Correct**: if off by more than 1.5%, refine the page estimate with the observed slope between the last two (page used, percent observed) pairs and repeat. Pages and char-percent are nonlinearly related (dense front matter means page 15 of 294 is already 13% of the text), so the first hop can be off by many pages; the slope correction converges in two to three hops, each just a scroll plus a read — no re-rendering between hops when the section is already open.

Verified on the test book: scrub to 20% → 19.3%, to 60% → 59%, to 85% → 85.1%. The residual error is under one screen, which is the honest limit of any percentage-based jump into paginated text.

One more trap surfaced during testing: the no-op page-turn fallback used modulo arithmetic — `(section.index + delta) % size`. A forward turn that no-ops at the last section wrapped around to section 0. The user-visible symptom was literally *"moving forward goes back to 0"*. It now clamps and says "You're on the last page."

## Resume: grounding before refinement

Opening a book used to `display(savedCfi)` and hope. With the failure modes above, a stale or unlucky CFI could hang every rendition-method attempt and fail the whole open ("Unable to open this EPUB"). The open is now *grounding-first*:

1. Parse the saved CFI's spine index (`/6/<n>` → ⌈n/2⌉−1) and open that section — a displayable, reliable target.
2. Refine to the exact saved CFI with a short best-effort timeout; if it doesn't take, the reader is open at the right section and future relocations re-save progress.

A bad resume now costs precision, never the book.

## Instrumentation: how each bug was isolated

None of this was diagnosed by reading code alone; each failure was reproduced in a live browser and interrogated:

- The reader reports structured diagnostics (mounted, rendition attempts with phases, milestones, and now a `relocated-detail` payload per settled event: CFI, href, percentage, page index/total). The endpoint gave the event timelines that exposed the queue wedge and the seek walk.
- For the CFI lottery, a read-only debug handle (`window.__epubDebug = { rendition, book }`) allowed direct probes from the page: `locations.size`, `cfiFromPercentage(0.6)`, `view.locationOf(candidate)` per candidate form, manual `display()` with completion tracking. That's what distinguished "throws synchronously" from "hangs without settling" from "resolves to nothing" — three different diseases requiring three different fixes.
- The pure decision logic (queue hardening aside) is tested without epub.js: `sectionIndexFromCfi` parsing, scrub percent estimation, and the version/CEF pruning selection functions all run as unit tests over synthetic inputs.

The methodology that actually worked: never trust a UI symptom — convert it into a reproducible probe on the underlying primitive, classify the failure (throw vs hang vs silent wrong result), then design the guard for that class.

## What ships in v0.3.2

- Hardened task queue (sync-throw and never-settling task guards).
- `displayWithTimeout` on every navigation path, with section-level fallback.
- Debounced relocation reducer + `syncFromRendition()` after programmatic navigation.
- `seekByPercent`: observed-pagination aiming with slope-corrected convergence.
- Scrub coalescing (`pendingSeekPercent` + queued seeks) — the slider never lies.
- Clamped no-op page-turn fallback (no more wrap-to-start).
- Grounding-first resume.
- Wheel page-turning in paginated mode, with trackpad momentum ridden out via a rolling ignore window.
- Diagnostics: `relocated-detail`, `resume-imprecise`, reader build `epub-reader-9`.

Still true: scanned/continuous mode is untouched by the seek machinery; a fully generated locations map (when it finishes) upgrades the scrubber's chapter preview labels; and local-first behavior is unchanged — everything above is presentation-layer inside the reader.
