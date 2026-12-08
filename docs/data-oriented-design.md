# Data-Oriented Design for the Library App

Grounded in the live catalog (Dec 2026): **3,649 items, ~22 GB corpus**
(17.3 GB books, 4.8 GB ebooks, 0.2 GB papers), 10,858 metadata-evidence
rows, ~227k content chunks, 1,040 duplicate content hashes.

## 1. What tasks are we actually doing?

Strip the classes away and the app is eight data pipelines:

| # | Pipeline | Input shape | Output shape | Bound by |
|---|----------|-------------|--------------|----------|
| 1 | **Scan/ingest** | file paths on disk | `Item` rows + evidence rows | disk reads + subprocesses |
| 2 | **Reconcile** | DB paths ∩ disk paths | path repairs (moves/renames) | hashing (memory bandwidth) |
| 3 | **Dedupe** | items grouped by content hash | canonical + duplicate marks | one SQL GROUP BY |
| 4 | **Enrich** | items with missing fields | suggestion rows (evidence) | network latency |
| 5 | **Organize** | items → plan | destination paths + copy results | mkdir/copy IO |
| 6 | **Content index** | file bytes | chunk rows → FTS | text extraction (CPU) |
| 7 | **Search/read** | user queries | rows | SQLite (fine as-is) |
| 8 | **Maintenance** | catalog + disk | reports/repairs | same as 1–3 |

Key observation: **everything is a relation.** `Item` is a row, evidence is
a row, a chunk is a row. Nothing in the domain needs objects with identity
and behavior — every "thing" is a value with fields.

## 2. What shape is the data really?

Measured distributions (not guesses):

- **File sizes**: 55% under 1 MB (1,991 files), 30% 1–10 MB, 13% 10–50 MB,
  2% over 50 MB. So most scan work is *metadata-bound* (small files),
  and most byte-work is concentrated in the 82 big files.
- **Fields**: 45% of items have no authors; titles: 63% from embedded
  metadata, 34% from first-page text, 3% filename. Authors and year are
  the sparse fields → enrichment targets a *subset*, not everything.
- **Evidence**: ~3 rows per item. This is the provenance log — every
  transform should keep appending rows here, never mutate in place.
- **Chunks**: ~60 rows per indexed item. Batch inserts are the only sane
  way to write these.
- **Duplicates**: 1,040 shared content hashes (the rename reconciliation
  re-added renamed sources). Dedupe is a *group-by*, not an algorithm.

Shape conclusion: the working set per pass is narrow columns —
`path, size, hash, title, authors`. Column-major thinking (arrays of
paths, arrays of sizes) beats loading 3,600 fat row objects when doing
bulk passes.

## 3. How the current code fights this

- **Service objects are anagrams for functions.** `ScanningService`,
  `OrganizationService`, `EnrichmentService`, `SettingsService` hold no
  state; each is a class wrapping one function. They add `this.db` to
  every call and hide the fact that they are pure pipelines over tables.
- **N+1 queries everywhere.** `prepare()` inserts one row per item;
  `apply()` updates one row per entry; reconciliation stats and hashes
  candidates one at a time; `enrichMissing()` serially awaited each API.
- **The reconciliation is O(missing × disk).** For each missing item it
  re-walks *all* disk paths checking size, then hashing candidates. With
  1,300 missing files that's thousands of redundant stats and hashes —
  exactly what made the rename migration slow.
- **Domain logic lives in `DB`.** `upsertItem` is an 80-line method on
  the connection wrapper, doing row-mapping, evidence recording, and
  lock handling per call — a row-at-a-time UPDATE inside an object.

## 4. The restructure: functions over arrays, batched

### 4.1 Pure functions, plain data

```ts
// Every stage: (relation slice) -> (relation slice). No methods, no `this`.
type FileFact  = { path: string; size: number; mtime: number; ext: string };
type Meta      = { title?: string; authors?: string; year?: number;
                   isbn?: string; doi?: string; source: string; confidence: number };
type Class     = { workType: "book" | "paper" | "thesis" | "needs_review";
                   confidence: number; reason: string };

walkFs(roots: string[], depth = 10): FileFact[]                      // stage 1
hashFile(path: string): Promise<{ path: string; hash: string }>      // stage 1
extractMeta(fact: FileFact): Promise<Meta>                           // stage 1
classify(item: ItemRow, evidence: EvidenceRow[]): Class              // stage 5
planDestination(item: ItemRow, root: string, kind: Class): string    // stage 5
chunkText(text: string, opts): ChunkRow[]                            // stage 6
```

Modules export functions; the "service" classes disappear. `DB` stays —
as a connection handle — but domain code uses `query(db, sql, params)`
and `upsertItems(db, rows[])`, not `item.save()`.

### 4.2 Set-based SQL instead of N+1

- Reconciliation becomes a **hash join**: hash every disk file *once*
  (parallel), build `Map<size, Map<hash, path>>`, then each missing item
  is an O(1) lookup. Complexity drops from O(n²) hashing to O(n) hashing
  plus one lookup per item.
- Dedupe is one GROUP BY:
  ```sql
  SELECT content_hash, MIN(id) AS canonical, COUNT(*) n, GROUP_CONCAT(id) ids
  FROM items WHERE content_hash != '' GROUP BY content_hash HAVING n > 1;
  ```
  Canonical = the managed row (else min id); repairs applied in one
  transaction with `WHERE id IN (...)`.
- `prepare()`/`apply()` write inside one transaction with multi-row
  `VALUES` batches (or a prepared loop inside `BEGIN IMMEDIATE`).
- Evidence is read with a single grouped query, not per-item lookups.

### 4.3 Exploiting the CPU honestly

The work splits into three regimes; each wants a different tool:

| Regime | Work | Exploit |
|--------|------|---------|
| **Memory-bandwidth** | SHA-256 over 22 GB | parallel worker pool (one per core); each file streams in 1 MiB chunks so nothing accumulates. Wall-clock ≈ 22 GB ÷ (cores × SSD seq read). 8 workers ≈ 8× faster than the serial loop. |
| **Process-spawn bound** | pdfinfo/pdftotext per file (~50 ms overhead each, 2,000+ calls) | N workers each spawning subprocesses concurrently; batch by extension so workers sort files by size (big files start first, tail fills in — longest-processing-time-first scheduling) |
| **Network-latency** | enrichment APIs | small concurrency cap (4), timeout + retry, and only for items *missing* fields (45% of catalog) — never re-fetch for items with confident evidence |

Practical CPU details that matter here:

- Hashing and chunking are the only CPU-heavy *JS* work. `createHash`
  already runs in C++; don't reimplement. The JS-side win is **not
  re-walking strings with regex in hot loops** — precompile patterns at
  module scope (already done in `scanner.ts`), and in first-page parsing
  slice once (`Uint8Array`/substring windows) instead of splitting the
  whole document.
- Concurrency ≠ threads in Deno: worker pool = `Worker` per core for the
  hashing stage; async subprocess pool for the extraction stage. Both
  are just functions mapping over an array with a semaphore.
- Batch size tuned to the *cache*, not vibes: process files in groups of
  ~64 so per-group allocations stay small; SQLite writes in 512-row
  transactions (WAL is already on).

### 4.4 What we deliberately delete

- `ScanningService`, `OrganizationService`, `EnrichmentService`,
  `SettingsService` classes → exported functions.
- Per-item `upsertItem` → `upsertItems(db, rows)` bulk with one lock
  check query joining on ids.
- Row-at-a-time reconciliation → hash join + batched UPDATE.
- "Objects with methods" for Item — `Item` is a `type` (already is);
  no behavior, no identity, no `this`.

## 5. Order of attack (each step is measurable)

1. **Dedupe the 1,040 duplicate hashes** with the GROUP BY plan — fixes
   the live catalog damage and proves the set-based approach. (small)
2. **Hash-join reconciliation** in `scanDirectory` — removes the O(n²)
   pass; re-run the rename reconciliation to verify identical results.
   (medium, big win)
3. **Bulk upserts + transactions** for scan/prepare/apply/chunks.
   (medium)
4. **Worker pool for hashing + extraction** — wall-clock scan time ÷
   cores. (medium)
5. **De-class the services** — mechanical, do last. (small)

Success criteria: full rescan of the 22 GB corpus wall-clock < 5 min on
this machine; zero duplicate hashes after step 1; identical reconciliation
results before/after step 2 on the same tree.
