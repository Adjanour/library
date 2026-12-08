import { basename } from "@std/path";
import { DB } from "../src/db.ts";

const [dbPath, sourcePath] = Deno.args;
if (!dbPath || !sourcePath) {
  console.error("usage: deno run --allow-all deno/scripts/seed-reader-smoke.ts <db-path> <source-path>");
  Deno.exit(2);
}

const stat = await Deno.stat(sourcePath);
if (!stat.isFile) throw new Error("reader smoke source must be a file");
const filename = basename(sourcePath);
const extension = filename.split(".").pop()?.toLowerCase();
if (extension !== "epub" && extension !== "pdf") throw new Error("reader smoke source must be an EPUB or PDF");
const db = new DB(dbPath);
const result = db.upsertItem({
  id: 0,
  title: `Reader smoke: ${filename}`,
  authors: "Library Test",
  year: 2026,
  path: sourcePath,
  filename,
  type: extension === "epub" ? "ebook" : "document",
  category: "test",
  tags: "smoke",
  purpose: "desktop validation",
  description: "References a local source file without changing it.",
  size: stat.size,
  added_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
});
if (!result.ok) throw new Error(result.error.message);
const item = db.getItemByPath(sourcePath);
if (!item.ok) throw new Error(item.error.message);
console.log(JSON.stringify({ item_id: item.value.id, source_path: sourcePath, bytes: stat.size }));
db.close();
