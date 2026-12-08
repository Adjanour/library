import { basename, dirname, extname, isAbsolute, join, normalize } from "@std/path";
import type { DB } from "../db.ts";
import type { Item } from "../types.ts";
import { calculateContentHash } from "../scanner.ts";
import { enrichItem } from "./enrichment.ts";

export type WorkType = "book" | "paper" | "thesis" | "needs_review";

export interface OrganizationEntry {
  id: number;
  batch_id: string;
  item_id: number;
  selected: number;
  status: string;
  work_type: WorkType;
  destination_path: string;
  reason: string;
  confidence: number;
  result_json: string;
  item?: Item;
}

const supported = new Set([".pdf", ".epub", ".mobi", ".djvu"]);
const forbidden = /[<>:"/\\|?*\x00-\x1f]/g;

/** node:sqlite has no transaction helper; run `fn` atomically. */
function inTransaction(db: DB, fn: () => void): void {
  db.connection.exec("BEGIN IMMEDIATE");
  try {
    fn();
    db.connection.exec("COMMIT");
  } catch (error) {
    db.connection.exec("ROLLBACK");
    throw error;
  }
}

function safeSegment(value: string, fallback: string): string {
  const cleaned = value.replace(forbidden, " ").replace(/\s+/g, " ").replace(/[. ]+$/g, "").trim();
  return (cleaned || fallback).slice(0, 160);
}

function primaryAuthor(authors: string): string {
  return safeSegment(authors.split(/,|\band\b/i)[0] ?? "", "Unknown author");
}

type FieldEvidence = Map<string, { value: string; confidence: number }>;

function loadEvidence(db: DB): Map<number, FieldEvidence> {
  const rows = db.connection.prepare(
    `SELECT item_id, field, value, MAX(confidence) AS confidence
       FROM metadata_evidence GROUP BY item_id, field`,
  ).all() as { item_id: number; field: string; value: string; confidence: number }[];
  const byItem = new Map<number, FieldEvidence>();
  for (const row of rows) {
    const fields = byItem.get(row.item_id) ?? new Map();
    fields.set(row.field, { value: row.value, confidence: row.confidence });
    byItem.set(row.item_id, fields);
  }
  return byItem;
}

function classify(
  item: Item,
  evidence: FieldEvidence | undefined,
): { type: WorkType; confidence: number; reason: string } {
  const text = `${item.title} ${item.authors} ${item.description} ${item.path}`.toLowerCase();
  const evidenced = (field: string): number | undefined =>
    evidence?.get(field)?.confidence;
  const has = (field: string): boolean =>
    Boolean(evidence?.get(field)?.value) ||
    Boolean(
      field === "doi" ? item.doi : field === "arxiv_id" ? item.arxiv_id : field === "isbn" ? item.isbn : "",
    );

  if (/\b(thesis|dissertation)\b/.test(text)) {
    return { type: "thesis", confidence: 0.9, reason: "thesis/dissertation metadata" };
  }
  if (has("doi")) {
    const confidence = evidenced("doi") ?? 0.95;
    return { type: "paper", confidence, reason: "DOI evidence" };
  }
  if (has("arxiv_id")) {
    const confidence = evidenced("arxiv_id") ?? 0.95;
    return { type: "paper", confidence, reason: "arXiv identifier evidence" };
  }
  if (/\b(journal|proceedings|conference|preprint)\b/.test(text)) {
    return { type: "paper", confidence: 0.7, reason: "academic wording" };
  }
  if (has("isbn")) {
    const confidence = evidenced("isbn") ?? 0.98;
    return { type: "book", confidence, reason: "ISBN evidence" };
  }
  if ([".epub", ".mobi"].includes(extname(item.path).toLowerCase())) {
    return { type: "book", confidence: 0.78, reason: "ebook format" };
  }
  const titleEvidence = Math.max(evidenced("title") ?? 0, item.title ? 0.5 : 0);
  const authorsEvidence = Math.max(evidenced("authors") ?? 0, item.authors ? 0.5 : 0);
  if (titleEvidence >= 0.5 && authorsEvidence >= 0.5) {
    return {
      type: "book",
      confidence: Math.min(0.85, (titleEvidence + authorsEvidence) / 2 + 0.1),
      reason: "evidenced title and authors",
    };
  }
  if (item.title && item.authors) {
    return { type: "book", confidence: 0.6, reason: "catalog title and author" };
  }
  return { type: "needs_review", confidence: 0.2, reason: "insufficient reliable metadata" };
}

function target(root: string, item: Item, type: WorkType): string {
  const ext = extname(item.path).toLowerCase();
  const author = primaryAuthor(item.authors);
  const year = item.year > 0 ? String(item.year) : "Undated";
  const title = safeSegment(item.title, "Untitled");
  const identifier = type === "book" ? item.isbn : item.doi || item.arxiv_id;
  const name = safeSegment(`${title} - ${author}${item.year > 0 && type !== "paper" ? ` (${year})` : ""}${identifier ? ` [${identifier.replaceAll("/", "-")}]` : ""}`, "Untitled") + ext;
  if (type === "book") return join(root, "Books", author, name);
  if (type === "paper") return join(root, "Papers", year, name);
  if (type === "thesis") return join(root, "Theses", year, name);
  return join(root, "Needs review", safeSegment(basename(item.path), "unknown") );
}

/** Plans and applies managed-copy changes. It never deletes a source file:
 * apply() moves the file into the managed root and the catalog row follows it. */
export function managedRoot(db: DB): string {
  return db.getSetting("managed_library_root") ?? "";
}

export async function saveManagedRoot(db: DB, root: string) {
  const path = normalize(root.trim());
  if (!isAbsolute(path)) return { ok: false as const, error: "Managed library folder must be an absolute path." };
  try { await Deno.mkdir(path, { recursive: true }); } catch { return { ok: false as const, error: "Managed library folder cannot be created." }; }
  db.setSetting("managed_library_root", path);
  return { ok: true as const, root: path };
}

export function prepareOrganizationBatch(db: DB): { id: string; entries: OrganizationEntry[] } | { error: string } {
    const root = managedRoot(db);
    if (!root) return { error: "Set a managed library folder before preparing an organization batch." };
    const id = crypto.randomUUID();
    const evidenceByItem = loadEvidence(db);
    const insertBatch = db.connection.prepare("INSERT INTO organization_batches (id, status) VALUES (?, 'review')");
    const insert = db.connection.prepare(`INSERT INTO organization_entries (batch_id,item_id,selected,status,work_type,destination_path,reason,confidence) VALUES (?,?,?,?,?,?,?,?)`);
    const markItem = db.connection.prepare("UPDATE items SET work_type=?, organization_status=? WHERE id=?");
    inTransaction(db, () => {
      insertBatch.run(id);
      for (const item of db.getAllItems()) {
        if (item.ignored || item.managed || !supported.has(extname(item.path).toLowerCase())) continue;
        const kind = classify(item, evidenceByItem.get(item.id));
        const destination = target(root, item, kind.type);
        let status = kind.type === "needs_review" ? "needs_review" : "planned";
        try { Deno.statSync(destination); status = "conflict"; } catch { /* target is available */ }
        insert.run(id, item.id, status === "planned" ? 1 : 0, status, kind.type, destination, kind.reason, kind.confidence);
        markItem.run(kind.type, status === "planned" ? "planned" : "needs_review", item.id);
      }
    });
    return { id, entries: organizationEntries(db, id) };
  }

export function organizationEntries(db: DB, batchID: string): OrganizationEntry[] {
    return db.connection.prepare(`SELECT e.*, i.id AS catalog_item_id, i.title, i.authors, i.year, i.path, i.filename, i.type, i.category, i.tags, i.purpose, i.description, i.publisher, i.language, i.doi, i.isbn, i.arxiv_id, i.content_hash, i.size, i.added_at, i.updated_at FROM organization_entries e JOIN items i ON i.id=e.item_id WHERE e.batch_id=? ORDER BY e.status, i.title`).all(batchID).map((row) => {
      const item = { ...row } as unknown as Item & OrganizationEntry & { catalog_item_id: number };
      const { id, batch_id, item_id, selected, status, work_type, destination_path, reason, confidence, result_json, catalog_item_id, ...itemFields } = item;
      return { id, batch_id, item_id, selected, status, work_type, destination_path, reason, confidence, result_json, item: { ...itemFields, id: catalog_item_id } as Item };
    });
  }

export async function enrichMissingMetadata(
  db: DB,
  options: { limit?: number; concurrency?: number } = {},
): Promise<{ attempted: number; saved: number }> {
    const limit = options.limit ?? 200;
    const concurrency = Math.max(1, Math.min(8, options.concurrency ?? 4));
    const candidates = (db.getAllItems() as Item[])
      .filter((item) =>
        !item.ignored && !item.managed && !item.enrichment_attempted_at &&
        supported.has(extname(item.path).toLowerCase())
      )
      .slice(0, limit);
    let attempted = 0, saved = 0;
    let index = 0;
    const attemptOne = async (item: Item) => {
      attempted++;
      const suggestions = await enrichItem(item, true);
      const result = db.saveMetadataSuggestions(item.id, suggestions);
      if (result.ok) saved += result.value;
      db.connection.prepare("UPDATE items SET enrichment_attempted_at=CURRENT_TIMESTAMP WHERE id=?").run(item.id);
    };
    const workers = Array.from({ length: Math.min(concurrency, candidates.length) }, async () => {
      while (true) {
        const current = index++;
        if (current >= candidates.length) return;
        try {
          await attemptOne(candidates[current]!);
        } catch { /* keep draining the queue */ }
      }
    });
    await Promise.all(workers);
    return { attempted, saved };
  }

export async function applyOrganizationBatch(
  db: DB,
  batchID: string,
  itemIDs: number[],
): Promise<{ applied: number; skipped: number; errors: string[] }> {
    const entries = organizationEntries(db, batchID).filter((entry) => entry.status === "planned" && entry.selected && itemIDs.includes(entry.item_id));
    let applied = 0, skipped = 0;
    const errors: string[] = [];
    const updates: { entryId: number; status: string; resultJson: string }[] = [];
    const itemUpdates: { destination: string; filename: string; workType: string; itemId: number }[] = [];
    for (const entry of entries) {
      const item = entry.item!;
      try {
        const duplicate = item.content_hash ? db.connection.prepare("SELECT id FROM items WHERE managed=1 AND content_hash=? LIMIT 1").get(item.content_hash) as { id: number } | undefined : undefined;
        if (duplicate) {
          updates.push({
            entryId: entry.id,
            status: "duplicate",
            resultJson: JSON.stringify({ canonical_item_id: duplicate.id }),
          });
          skipped++;
          continue;
        }
        let stat: Deno.FileInfo;
        try {
          stat = await Deno.stat(item.path);
        } catch {
          errors.push(`${item.title}: source file is missing`);
          continue;
        }
        if (!stat.isFile) {
          errors.push(`${item.title}: source is not a regular file`);
          continue;
        }
        try {
          await Deno.stat(entry.destination_path);
          errors.push(`${item.title}: destination already exists`);
          continue;
        } catch { /* safe */ }
        await Deno.mkdir(dirname(entry.destination_path), { recursive: true });
        // Move, don't copy: the catalog record follows the file, so disk space
        // is not duplicated. rename is atomic within a filesystem; across
        // filesystems we fall back to copy + verify + remove.
        try {
          await Deno.rename(item.path, entry.destination_path);
        } catch {
          await Deno.copyFile(item.path, entry.destination_path);
          const moved = await calculateContentHash(entry.destination_path);
          const original = await calculateContentHash(item.path);
          if (moved !== original) {
            await Deno.remove(entry.destination_path);
            throw new Error("cross-device move verification failed");
          }
          await Deno.remove(item.path);
        }
        const hash = await calculateContentHash(entry.destination_path);
        if (item.content_hash && hash !== item.content_hash) {
          // The catalog expects this exact content; put the file back.
          await Deno.rename(entry.destination_path, item.path);
          throw new Error("move verification failed");
        }
        itemUpdates.push({
          destination: entry.destination_path,
          filename: basename(entry.destination_path),
          workType: entry.work_type,
          itemId: item.id,
        });
        updates.push({
          entryId: entry.id,
          status: "applied",
          resultJson: JSON.stringify({ path: entry.destination_path, content_hash: hash }),
        });
        applied++;
      } catch (error) {
        errors.push(`${item.title}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const markEntry = db.connection.prepare(
      "UPDATE organization_entries SET status=?, result_json=? WHERE id=?",
    );
    const markItem = db.connection.prepare(
      `UPDATE items SET path=?, filename=?, source_path=CASE WHEN source_path='' THEN path ELSE source_path END,
         managed=1, organization_status='managed', work_type=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
    );
    inTransaction(db, () => {
      for (const item of itemUpdates) markItem.run(item.destination, item.filename, item.workType, item.itemId);
      for (const update of updates) markEntry.run(update.status, update.resultJson, update.entryId);
      db.connection.prepare("UPDATE organization_batches SET status=?, applied_at=CURRENT_TIMESTAMP, summary_json=? WHERE id=?")
        .run(errors.length ? "completed_with_errors" : "applied", JSON.stringify({ applied, skipped, errors }), batchID);
    });
    return { applied, skipped, errors };
}
