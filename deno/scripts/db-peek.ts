// Read-only peek at the live library DB: counts and path roots.
import { DB } from "../src/db.ts";

const db = new DB(`${Deno.env.get("HOME")}/.local/share/library/library.db`);
const tables = db.connection.prepare(
  "SELECT name FROM sqlite_master WHERE type=? ORDER BY name",
).all("table").map((r: Record<string, string>) => r.name);
console.log("tables:", tables.join(", "));

const total = db.connection.prepare("SELECT COUNT(*) n FROM items").get() as { n: number };
const managed = db.connection.prepare(
  "SELECT COUNT(*) n FROM items WHERE managed=1",
).get() as { n: number };
const missing = db.connection.prepare(
  "SELECT COUNT(*) n FROM items WHERE missing_at IS NOT NULL",
).get() as { n: number };
console.log({ total: total.n, managed: managed.n, missing: missing.n });

const roots = db.connection.prepare(
  `SELECT
     CASE WHEN path LIKE '%ManagedLibrary%' THEN 'managedlibrary'
          WHEN path LIKE '%/Documents/%' THEN 'documents'
          WHEN path LIKE '%/Downloads/%' THEN 'downloads'
          WHEN path LIKE '%/Books/%' THEN 'books-dir'
          ELSE 'other' END AS root,
     COUNT(*) n
   FROM items GROUP BY root ORDER BY n DESC`,
).all();
console.log(roots);

const stale = db.connection.prepare(
  `SELECT COUNT(*) n FROM items
   WHERE path LIKE '%/ManagedLibrary/Books/%' AND missing_at IS NULL`,
).get() as { n: number };
console.log({ books_under_managedlibrary: stale.n });

const sample = db.connection.prepare(
  `SELECT path, title, authors FROM items
   WHERE path LIKE '%/ManagedLibrary/Books/%' LIMIT 5`,
).all();
for (const row of sample) console.log(" ", row);
db.close();
