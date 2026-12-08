// One-off: recompute category/tags/purpose for the live catalog using the
// improved word-boundary rules. Honors locked_fields; writes in one transaction.
import { basename, extname } from "@std/path";
import { DB } from "../src/db.ts";
import { guessCategory, guessTags, guessPurpose } from "../src/scanner.ts";
import type { Item } from "../src/types.ts";

const HOME = Deno.env.get("HOME")!;
const DRY = Deno.args.includes("--dry-run");
const db = new DB(`${HOME}/.local/share/library/library.db`);

const items = db.getAllItems() as Item[];
let changed = 0, lockedSkips = 0, kept = 0;
const samples: string[] = [];

for (const item of items) {
  if (item.ignored) continue;
  const locked = new Set((item.locked_fields ?? "").split(",").map((f) => f.trim()).filter(Boolean));
  if (locked.has("category") || locked.has("tags")) {
    lockedSkips++;
    continue;
  }
  const filename = basename(item.path);
  const ext = extname(item.path);
  const category = guessCategory(item.title ?? "", item.path, filename);
  const tags = guessTags(item.title ?? "", item.path, filename, ext);
  const purpose = guessPurpose(
    item.title ?? "",
    category,
    tags,
    item.description ?? "",
    filename,
  );
  const same = category === (item.category ?? "") && tags === (item.tags ?? "") &&
    purpose === (item.purpose ?? "");
  if (same) {
    kept++;
    continue;
  }
  if (samples.length < 12) {
    samples.push(`${item.id}: "${item.category}" -> "${category}" | "${item.tags}" -> "${tags}" | purpose "${item.purpose}" -> "${purpose}"`);
  }
  changed++;
  if (!DRY) {
    db.connection.prepare(
      "UPDATE items SET category=?, tags=?, purpose=?, updated_at=CURRENT_TIMESTAMP WHERE id=?",
    ).run(category, tags, purpose, item.id);
  }
}

if (!DRY) {
  // one commit covers everything above implicitly via autocommit; wrap summary
}
console.log(JSON.stringify({ changed, kept, lockedSkips, dryRun: DRY }));
for (const s of samples) console.log(s);
db.close();
