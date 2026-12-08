// One-off: dedupe the live catalog by content hash (set-based, data-oriented).
//
// For each content_hash group:
//   - canonical row = the row whose path sits under the managed root
//     (prefer rows already managed), else the lowest id with an existing file.
//   - a managed row whose path is NOT the managed-root copy gets repointed
//     to that copy; its source_path is repaired to an existing non-managed
//     sibling (the true source) when possible.
//   - every other row is folded into ignored=1 (no rows are deleted, so
//     reading history and evidence survive).
import { basename, extname } from "@std/path";
import { DB } from "../src/db.ts";
import type { Item } from "../src/types.ts";

const HOME = Deno.env.get("HOME")!;
const DB_PATH = `${HOME}/.local/share/library/library.db`;
const MANAGED_ROOT = `${HOME}/ManagedLibrary`;
const SUPPORTED = new Set([".pdf", ".epub", ".mobi", ".djvu"]);
const DRY = Deno.args.includes("--dry-run");

const db = new DB(DB_PATH);

const exists = (path: string): boolean => {
  try {
    return Deno.statSync(path).isFile;
  } catch {
    return false;
  }
};

const groups = (db.connection.prepare(
  `SELECT content_hash, COUNT(*) n
     FROM items WHERE content_hash != '' GROUP BY content_hash HAVING n > 1`,
).all() as { content_hash: string; n: number }[]).map((g) => g.content_hash);

const stmtItem = db.connection.prepare("SELECT * FROM items WHERE content_hash = ?");
const setIgnored = db.connection.prepare("UPDATE items SET ignored=1 WHERE id=?");
const parkStmt = db.connection.prepare("UPDATE items SET path=? WHERE id=?");
const moveManagedStmt = db.connection.prepare(
  "UPDATE items SET path=?, filename=?, source_path=? WHERE id=?",
);
const foldStmt = db.connection.prepare(
  "UPDATE items SET path=?, filename=?, ignored=1 WHERE id=?",
);
const foldDetachedStmt = db.connection.prepare(
  "UPDATE items SET ignored=1 WHERE id=?",
);

let groupsTouched = 0;
let repointedCount = 0;
let ignoredCount = 0;
const skippedNoFile: string[] = [];

if (!DRY) db.connection.exec("BEGIN IMMEDIATE");
try {
for (const hash of groups) {
  const rows = stmtItem.all(hash) as unknown as Item[];
  const onDisk = rows.filter((r) => exists(r.path));
  if (onDisk.length === 0) {
    skippedNoFile.push(hash);
    continue;
  }
  const underRoot = (r: Item) => r.path.startsWith(MANAGED_ROOT) && SUPPORTED.has(extname(r.path).toLowerCase());
  const canonical =
    onDisk.find((r) => underRoot(r) && r.managed) ??
    onDisk.find(underRoot) ??
    onDisk.sort((a, b) => a.id - b.id)[0]!;

  const changes: { id: number; ignored: true }[] = [];
  let repointTo: { path: string; source: string } | null = null;

  const managedRow = rows.find((r) => r.managed);
  if (managedRow && managedRow.id !== canonical.id) {
    const sourceCandidates = onDisk.filter((r) => r.id !== canonical.id && !underRoot(r));
    const source = sourceCandidates.find((r) => exists(r.source_path ?? ""))?.source_path ??
      sourceCandidates[0]?.path ?? "";
    repointTo = { path: canonical.path, source };
  }

  for (const row of rows) {
    if (row.id === canonical.id) continue;
    if (managedRow && row.id === managedRow.id) continue; // repointed, not folded
    if (row.ignored) continue;
    changes.push({ id: row.id, ignored: true });
  }

  groupsTouched++;
  if (DRY) {
    console.log(
      `hash=${hash.slice(0, 10)} canonical=${canonical.id} "${canonical.title}" ` +
        `repoint=${repointTo ? "yes" : "no"} ignore=[${changes.map((c) => c.id).join(",")}]`,
    );
    continue;
  }
  // Fold duplicates (frees nothing by itself), then atomically swap paths so
  // the managed row owns the managed-root copy and the folded row takes its
  // stale path. Swapping in one UPDATE avoids the UNIQUE(path) violation.
  for (const change of changes) {
    setIgnored.run(change.id);
    ignoredCount++;
  }
  if (repointTo) {
    // SQLite validates UNIQUE per row, so free the canonical row's path first
    // (parked), give it to the managed row, then land the folded row on the
    // stale path — or detach it if a third row already owns that path.
    parkStmt.run(`${canonical.path} #folded#${canonical.id}`, canonical.id);
    moveManagedStmt.run(canonical.path, basename(canonical.path), repointTo.source, managedRow.id);
    try {
      foldStmt.run(managedRow.path, managedRow.filename, canonical.id);
    } catch {
      // The stale path is occupied by an unrelated row: detach the folded row
      // from the filesystem instead of colliding. It keeps its history rows.
      foldDetachedStmt.run(canonical.id);
    }
    repointedCount++;
  }
}

} catch (error) {
  if (!DRY) db.connection.exec("ROLLBACK");
  throw error;
}
if (!DRY) db.connection.exec("COMMIT");

const summary = {
  groupsTouched,
  repointed: repointedCount,
  ignored: ignoredCount,
  skippedNoFileGroups: skippedNoFile.length,
  dryRun: DRY,
};
console.log(JSON.stringify(summary));
db.close();
