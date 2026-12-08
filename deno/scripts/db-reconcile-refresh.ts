// One-off maintenance for the live library DB after the mass file rename:
// 1. repair stale managed-copy source_path entries by content hash
// 2. reconcile renamed files (delegates to scanDirectory)
// 3. refresh title/authors/year from the fixed parser + pdfinfo/EPUB OPF
//    while preserving content_hash so the document-content index stays valid.
import { basename, extname } from "@std/path";
import { DB } from "../src/db.ts";
import {
  calculateContentHash,
  extractEPUBMetadata,
  extractPDFMetadata,
  extractTitle,
  extractAuthors,
  extractYear,
  scanDirectory,
} from "../src/scanner.ts";
import type { Item, MetadataEvidence } from "../src/types.ts";

const HOME = Deno.env.get("HOME")!;
const DB_PATH = `${HOME}/.local/share/library/library.db`;
const DIRS = [
  `${HOME}/Documents`,
  `${HOME}/Downloads`,
  `${HOME}/Books`,
  `${HOME}/ManagedLibrary`,
];
const DRY = Deno.args.includes("--dry-run");

const db = new DB(DB_PATH);

function diskFiles(dir: string, depth = 0): Map<string, string[]> {
  const byName = new Map<string, string[]>();
  if (depth > 10) return byName;
  try {
    for (const entry of Deno.readDirSync(dir)) {
      if (entry.name.startsWith(".")) continue;
      const full = `${dir}/${entry.name}`;
      if (entry.isDirectory) {
        for (const [name, paths] of diskFiles(full, depth + 1)) {
          const arr = byName.get(name) ?? [];
          arr.push(...paths);
          byName.set(name, arr);
        }
      } else if ([".pdf", ".epub", ".mobi", ".djvu"].includes(extname(entry.name).toLowerCase())) {
        const arr = byName.get(entry.name) ?? [];
        arr.push(full);
        byName.set(entry.name, arr);
      }
    }
  } catch { /* unreadable dir */ }
  return byName;
}

console.log("== step 1: repair stale managed source_path entries ==");
const all = db.getAllItems() as Item[];
const disk = new Map<string, string[]>();
for (const dir of DIRS) for (const [name, paths] of diskFiles(dir)) {
  const arr = disk.get(name) ?? [];
  arr.push(...paths);
  disk.set(name, arr);
}
const claimed = new Set<string>(all.map((i) => i.path));
let repairedSources = 0;
for (const item of all) {
  if (!item.managed || !item.source_path) continue;
  try {
    Deno.statSync(item.source_path);
    continue; // source still where it was
  } catch { /* stale */ }
  const parent = item.source_path.replace(/[^/]+$/, "");
  const candidates = (disk.get(basename(item.source_path)) ?? [])
    .filter((p) => p.startsWith(parent) && !claimed.has(p));
  let match: string | undefined;
  if (item.content_hash) {
    for (const candidate of candidates) {
      try {
        if (await calculateContentHash(candidate) === item.content_hash) {
          match = candidate;
          break;
        }
      } catch { /* candidate vanished (broken symlink or rename race) */ }
    }
  }
  if (match) {
    claimed.add(match);
    if (!DRY) {
      db.connection.prepare("UPDATE items SET source_path=? WHERE id=?").run(match, item.id);
    }
    repairedSources++;
  }
}
console.log({ repairedSources, dryRun: DRY });

if (!DRY) {
  console.log("== step 2: scanDirectory reconciliation over scan dirs + managed root ==");
  const result = await scanDirectory(db, DIRS, undefined, false);
  if (!result.ok) {
    console.error("scan failed:", result.error);
    Deno.exit(1);
  }
  console.log(result.value);
}

console.log("== step 3: metadata refresh from filenames + embedded metadata ==");
const FOR_TRUE_EPUB = /\s*\(for\s+True\s+Epub\)\s*$/gi;
const FOR_PAREN = /\s*\(\s*for(?:\s|[^A-Za-z)\w])*\)\s*$/gi;
const BAD_TITLE_RES = [
  /^(page\s+\d|untitled|djvu document|microsoft word|\(anonymous\)|0\d{9})/i,
];
function isBadTitle(title: string): boolean {
  if (!title) return true;
  const t = title.trim();
  if (t.length < 4) return true;
  if (!/[A-Za-z]{3}/.test(t)) return true;
  if (t === "(anonymous)") return true;
  if (FOR_TRUE_EPUB.test(t)) return true;
  return BAD_TITLE_RES.some((re) => re.test(t));
}
function decentTitle(title: string): boolean {
  if (isBadTitle(title)) return false;
  // Filename-derived titles collect DOI brackets and punctuation soup.
  if (/\[\d{2}\.\d{4,9}/.test(title)) return false;
  return title.length >= 4 && /\s/.test(title);
}
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
function decentAuthor(author: string): boolean {
  const s = author.replaceAll(INVISIBLE, "").trim();
  if (!s || s.length > 80) return false;
  if (!/\p{L}{3}/u.test(s)) return false;
  if (/^[A-Z]{2,4}$/.test(s) || /^(unknown( author)?|anonymous|\(anonymous\)|n\/a|user|slides|untitled|document|output|draft|\W+|\.{2,}|-+)$/i.test(s) || s.includes("@")) {
    return false;
  }
  return /\s/.test(s) || /[.A-Z]/.test(s);
}
function nameLikeFileAuthor(author: string, title: string): boolean {
  const s = author.trim();
  if (!s) return false;
  const words = s.split(/\s+/);
  if (words.length > 5) return false;
  const okCase = words.every((w) =>
    /^[A-Z([]/.test(w) || w === "and" || w === "&" || /^[A-Z]\.$/.test(w)
  );
  if (!okCase) return false;
  const norm = (x: string) => x.toLowerCase().replaceAll(/[^a-z0-9]+/g, "");
  if (!norm(s) || norm(title).includes(norm(s)) || norm(s).includes(norm(title))) {
    return false;
  }
  return decentAuthor(s);
}

const items = db.getAllItems() as Item[];
let updated = 0, kept = 0, errors = 0, titleChanged = 0;
for (const item of items) {
  if (item.ignored) continue;
  try {
    let stat: Deno.FileInfo;
    try {
      stat = Deno.statSync(item.path);
    } catch {
      continue; // missing/managed-source paths are handled elsewhere
    }
    if (!stat.isFile) continue;

    const filename = basename(item.path);
    const ext = extname(filename).toLowerCase();

    // Candidate metadata (only used when it is actually decent).
    let metaTitle = "", metaAuthor = "", metaYear = 0, metaSource = "";
    if (ext === ".pdf") {
      try {
        const meta = await extractPDFMetadata(item.path);
        metaTitle = (meta.title ?? "").replaceAll(INVISIBLE, "").replaceAll(FOR_TRUE_EPUB, "").replaceAll(FOR_PAREN, "").trim();
        metaAuthor = (meta.author ?? "").replaceAll(INVISIBLE, "").trim();
        metaSource = "pdf_docinfo";
      } catch { /* filename fallback stands */ }
    } else if (ext === ".epub") {
      try {
        const meta = await extractEPUBMetadata(item.path);
        metaTitle = (meta.title ?? "").replaceAll(INVISIBLE, "").replaceAll(FOR_TRUE_EPUB, "").replaceAll(FOR_PAREN, "").trim();
        metaAuthor = (meta.author ?? "").replaceAll(INVISIBLE, "").trim();
        metaYear = meta.year ?? 0;
        metaSource = "epub_opf";
      } catch { /* filename fallback stands */ }
    }

    const existingTitle = (item.title ?? "").replaceAll(INVISIBLE, "").replaceAll(FOR_TRUE_EPUB, "").replaceAll(FOR_PAREN, "").trim();
    const existingAuthors = (item.authors ?? "").trim();
    const existingBad = isBadTitle(existingTitle);
    const fileTitle = extractTitle(filename);
    const fileAuthors = extractAuthors(filename);

    let title = existingTitle;
    let authors = existingAuthors;
    let titleSource = "metadata";

    if (decentTitle(metaTitle) && (existingBad || existingTitle === fileTitle)) {
      title = metaTitle;
    } else if (existingBad && decentTitle(fileTitle)) {
      title = fileTitle;
      titleSource = "filename";
    } else {
      titleSource = "metadata";
    }

    if (!existingAuthors) {
      const candidate = decentAuthor(metaAuthor) ? metaAuthor : "";
      authors = candidate || (nameLikeFileAuthor(fileAuthors, title) ? fileAuthors : "");
    }

    let year = item.year;
    if (!year && metaYear) year = metaYear;
    if (!year) year = extractYear(filename);

    if (title === existingTitle && authors === existingAuthors && year === item.year) {
      kept++;
      continue;
    }

    if (title !== existingTitle) titleChanged++;
    if (DRY) {
      console.log(`DRY ${item.id}: "${item.title}" -> "${title}" | authors "${item.authors}" -> "${authors}"`);
      continue;
    }
    const evidence: MetadataEvidence[] = [];
    if (title) {
      evidence.push({
        field: "title",
        value: title,
        source: titleSource === "metadata" ? "pdf_docinfo" : "filename",
        confidence: titleSource === "metadata" ? 0.9 : 0.45,
        extractor_version: "local-v2",
      });
    }
    if (authors) {
      evidence.push({
        field: "authors",
        value: authors,
        source: titleSource === "metadata" ? "pdf_docinfo" : "filename",
        confidence: titleSource === "metadata" ? 0.85 : 0.4,
        extractor_version: "local-v2",
      });
    }
    await db.upsertItem({
      ...item,
      title,
      authors,
      year,
      title_source: titleSource,
      filename,
      size: stat.size,
      content_hash: item.content_hash ?? "",
      metadata_evidence: evidence,
    } as Item);
    updated++;
  } catch (error) {
    errors++;
    if (errors < 5) console.error("ERR", item.id, error);
  }
}
console.log({ updated, kept, titleChanged, errors, dryRun: DRY });
db.close();
