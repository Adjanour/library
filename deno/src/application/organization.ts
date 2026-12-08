import { basename, dirname, extname, isAbsolute, join, normalize } from "@std/path";
import type { DB } from "../db.ts";
import type { Item } from "../types.ts";
import { calculateContentHash } from "../scanner.ts";
import { EnrichmentService } from "./enrichment.ts";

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

function safeSegment(value: string, fallback: string): string {
  const cleaned = value.replace(forbidden, " ").replace(/\s+/g, " ").replace(/[. ]+$/g, "").trim();
  return (cleaned || fallback).slice(0, 160);
}

function primaryAuthor(authors: string): string {
  return safeSegment(authors.split(/,|\band\b/i)[0] ?? "", "Unknown author");
}

function classify(item: Item): { type: WorkType; confidence: number; reason: string } {
  const text = `${item.title} ${item.authors} ${item.description} ${item.path}`.toLowerCase();
  if (/\b(thesis|dissertation)\b/.test(text)) return { type: "thesis", confidence: 0.9, reason: "thesis/dissertation metadata" };
  if (item.doi || item.arxiv_id || /\b(journal|proceedings|conference|preprint|arxiv)\b/.test(text)) {
    return { type: "paper", confidence: item.doi || item.arxiv_id ? 0.95 : 0.7, reason: item.doi ? "DOI" : item.arxiv_id ? "arXiv identifier" : "academic metadata" };
  }
  if (item.isbn || [".epub", ".mobi"].includes(extname(item.path).toLowerCase())) {
    return { type: "book", confidence: item.isbn ? 0.98 : 0.78, reason: item.isbn ? "ISBN" : "ebook format" };
  }
  if (item.title && item.authors) return { type: "book", confidence: 0.6, reason: "catalog title and author" };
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

/** Plans and applies managed-copy changes. It never deletes a source file. */
export class OrganizationService {
  constructor(private readonly db: DB, private readonly enrichment: EnrichmentService) {}

  managedRoot(): string { return this.db.getSetting("managed_library_root") ?? ""; }
  async saveManagedRoot(root: string) {
    const path = normalize(root.trim());
    if (!isAbsolute(path)) return { ok: false as const, error: "Managed library folder must be an absolute path." };
    try { await Deno.mkdir(path, { recursive: true }); } catch { return { ok: false as const, error: "Managed library folder cannot be created." }; }
    this.db.setSetting("managed_library_root", path);
    return { ok: true as const, root: path };
  }

  prepare(): { id: string; entries: OrganizationEntry[] } | { error: string } {
    const root = this.managedRoot();
    if (!root) return { error: "Set a managed library folder before preparing an organization batch." };
    const id = crypto.randomUUID();
    const insertBatch = this.db.connection.prepare("INSERT INTO organization_batches (id, status) VALUES (?, 'review')");
    const insert = this.db.connection.prepare(`INSERT INTO organization_entries (batch_id,item_id,selected,status,work_type,destination_path,reason,confidence) VALUES (?,?,?,?,?,?,?,?)`);
    insertBatch.run(id);
    for (const item of this.db.getAllItems()) {
      if (item.ignored || item.managed || !supported.has(extname(item.path).toLowerCase())) continue;
      const kind = classify(item);
      const destination = target(root, item, kind.type);
      let status = kind.type === "needs_review" ? "needs_review" : "planned";
      try { Deno.statSync(destination); status = "conflict"; } catch { /* target is available */ }
      insert.run(id, item.id, status === "planned" ? 1 : 0, status, kind.type, destination, kind.reason, kind.confidence);
      this.db.connection.prepare("UPDATE items SET work_type=?, organization_status=? WHERE id=?").run(kind.type, status === "planned" ? "planned" : "needs_review", item.id);
    }
    return { id, entries: this.entries(id) };
  }

  entries(batchID: string): OrganizationEntry[] {
    return this.db.connection.prepare(`SELECT e.*, i.id AS catalog_item_id, i.title, i.authors, i.year, i.path, i.filename, i.type, i.category, i.tags, i.purpose, i.description, i.publisher, i.language, i.doi, i.isbn, i.arxiv_id, i.content_hash, i.size, i.added_at, i.updated_at FROM organization_entries e JOIN items i ON i.id=e.item_id WHERE e.batch_id=? ORDER BY e.status, i.title`).all(batchID).map((row) => {
      const item = { ...row } as unknown as Item & OrganizationEntry & { catalog_item_id: number };
      const { id, batch_id, item_id, selected, status, work_type, destination_path, reason, confidence, result_json, catalog_item_id, ...itemFields } = item;
      return { id, batch_id, item_id, selected, status, work_type, destination_path, reason, confidence, result_json, item: { ...itemFields, id: catalog_item_id } as Item };
    });
  }

  async enrichMissing(): Promise<{ attempted: number; saved: number }> {
    let attempted = 0, saved = 0;
    for (const item of this.db.getAllItems()) {
      if (item.ignored || item.managed || item.enrichment_attempted_at || !supported.has(extname(item.path).toLowerCase())) continue;
      attempted++;
      const suggestions = await this.enrichment.enrich(item, true);
      const result = this.db.saveMetadataSuggestions(item.id, suggestions);
      if (result.ok) saved += result.value;
      this.db.connection.prepare("UPDATE items SET enrichment_attempted_at=CURRENT_TIMESTAMP WHERE id=?").run(item.id);
    }
    return { attempted, saved };
  }

  async apply(batchID: string, itemIDs: number[]): Promise<{ applied: number; skipped: number; errors: string[] }> {
    const entries = this.entries(batchID).filter((entry) => entry.status === "planned" && entry.selected && itemIDs.includes(entry.item_id));
    let applied = 0, skipped = 0;
    const errors: string[] = [];
    for (const entry of entries) {
      const item = entry.item!;
      try {
        const duplicate = item.content_hash ? this.db.connection.prepare("SELECT id FROM items WHERE managed=1 AND content_hash=? LIMIT 1").get(item.content_hash) as { id: number } | undefined : undefined;
        if (duplicate) {
          this.db.connection.prepare("UPDATE organization_entries SET status='duplicate', result_json=? WHERE id=?").run(JSON.stringify({ canonical_item_id: duplicate.id }), entry.id);
          skipped++; continue;
        }
        try { await Deno.stat(entry.destination_path); errors.push(`${item.title}: destination already exists`); continue; } catch { /* safe */ }
        await Deno.mkdir(dirname(entry.destination_path), { recursive: true });
        await Deno.copyFile(item.path, entry.destination_path);
        const hash = await calculateContentHash(entry.destination_path);
        if (item.content_hash && hash !== item.content_hash) { await Deno.remove(entry.destination_path); throw new Error("copy verification failed"); }
        this.db.connection.prepare(`UPDATE items SET path=?, filename=?, source_path=CASE WHEN source_path='' THEN path ELSE source_path END, managed=1, organization_status='managed', work_type=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(entry.destination_path, basename(entry.destination_path), entry.work_type, item.id);
        this.db.connection.prepare("UPDATE organization_entries SET status='applied', result_json=? WHERE id=?").run(JSON.stringify({ path: entry.destination_path, content_hash: hash }), entry.id);
        applied++;
      } catch (error) { errors.push(`${item.title}: ${error instanceof Error ? error.message : String(error)}`); }
    }
    this.db.connection.prepare("UPDATE organization_batches SET status=?, applied_at=CURRENT_TIMESTAMP, summary_json=? WHERE id=?").run(errors.length ? "completed_with_errors" : "applied", JSON.stringify({ applied, skipped, errors }), batchID);
    return { applied, skipped, errors };
  }
}
