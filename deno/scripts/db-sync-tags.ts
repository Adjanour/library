// One-off: resync the item_tags facet table from items.tags for every row
// (the facet table previously only ever got a one-time seed at DB creation,
// so tags written by later scans never reached the UI tag filter).
import { DB } from "../src/db.ts";

const HOME = Deno.env.get("HOME")!;
const DRY = Deno.args.includes("--dry-run");
const db = new DB(`${HOME}/.local/share/library/library.db`);

db.connection.exec("BEGIN IMMEDIATE");
try {
  const before = (db.connection.prepare("SELECT COUNT(*) c FROM item_tags").get() as { c: number }).c;
  db.connection.exec("DELETE FROM item_tags");
  const rows = db.connection.prepare(
    "SELECT id, tags FROM items WHERE ignored=0 AND tags != ''",
  ).all() as { id: number; tags: string }[];
  const insert = db.connection.prepare(
    "INSERT OR IGNORE INTO item_tags (item_id, tag) VALUES (?, ?)",
  );
  let written = 0;
  for (const row of rows) {
    for (const tag of row.tags.split(",")) {
      const trimmed = tag.trim();
      if (trimmed) {
        insert.run(row.id, trimmed);
        written++;
      }
    }
  }
  const after = (db.connection.prepare("SELECT COUNT(*) c FROM item_tags").get() as { c: number }).c;
  console.log(JSON.stringify({ rows: rows.length, facetsWritten: written, before, after, dryRun: DRY }));
  if (DRY) {
    db.connection.exec("ROLLBACK");
  } else {
    db.connection.exec("COMMIT");
  }
} catch (error) {
  db.connection.exec("ROLLBACK");
  throw error;
}
db.close();
