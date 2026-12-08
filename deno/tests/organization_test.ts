import { assertEquals, assertExists } from "@std/assert";
import { basename, join } from "@std/path";
import { DB } from "../src/db.ts";
import { calculateContentHash, scanDirectory } from "../src/scanner.ts";
import { EnrichmentService } from "../src/application/enrichment.ts";
import { OrganizationService } from "../src/application/organization.ts";

Deno.test("organization moves a canonical copy into place and frees the source", async () => {
  const temp = await Deno.makeTempDir();
  const source = join(temp, "source.pdf");
  const managed = join(temp, "Managed Library");
  await Deno.writeTextFile(source, "a local paper");
  const hash = await calculateContentHash(source);
  const db = new DB(":memory:");
  db.connection.prepare(`INSERT INTO items (title,authors,year,path,filename,type,doi,content_hash,size) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run("A Reliable Paper", "Ada Lovelace", 2024, source, "source.pdf", "book", "10.1000/example", hash, 13);
  const service = new OrganizationService(db, new EnrichmentService());
  const root = await service.saveManagedRoot(managed);
  assertEquals(root.ok, true);
  const prepared = service.prepare();
  if ("error" in prepared) throw new Error(prepared.error);
  assertEquals(prepared.entries.length, 1);
  assertEquals(prepared.entries[0]?.work_type, "paper");
  assertEquals(prepared.entries[0]?.status, "planned");
  const result = await service.apply(prepared.id, [1]);
  assertEquals(result.applied, 1);
  const item = db.getItem(1);
  assertEquals(item.ok, true);
  if (item.ok) {
    assertEquals(item.value.managed, 1);
    // Move semantics: source_path records the origin, but the file itself now
    // lives only at the managed destination.
    assertEquals(item.value.source_path, source);
    assertEquals(await calculateContentHash(item.value.path), hash);
    assertEquals(basename(item.value.path).endsWith(".pdf"), true);
  }
  const sourceGone = await (async () => {
    try {
      await Deno.stat(source);
      return false;
    } catch {
      return true;
    }
  })();
  assertEquals(sourceGone, true);
  const rescanned = await scanDirectory(db, [temp]);
  assertEquals(rescanned.ok, true);
  // The moved file is the same catalog row — no duplicate reappears.
  assertEquals(db.getAllItems().filter((i) => !i.ignored).length, 1);
  db.close();
  await Deno.remove(temp, { recursive: true });
});

Deno.test("organization classify prefers recorded metadata evidence", async () => {
  const temp = await Deno.makeTempDir();
  const source = join(temp, "evidence.pdf");
  await Deno.writeTextFile(source, "evidence-backed");
  const db = new DB(":memory:");
  db.connection.prepare(
    "INSERT INTO items (title,authors,path,filename,type,size) VALUES (?,?,?,?,?,?)",
  ).run("A Paper Title", "Some Author", source, "evidence.pdf", "book", 15);
  const id = (db.connection.prepare("SELECT id FROM items LIMIT 1").get() as { id: number }).id;
  const insertEvidence = db.connection.prepare(
    `INSERT INTO metadata_evidence (item_id, field, value, source, confidence, extractor_version)
     VALUES (?,?,?,?,?,?)`,
  );
  insertEvidence.run(id, "doi", "10.1000/evidence", "pdf_text", 0.98, "local-v1");
  const service = new OrganizationService(db, new EnrichmentService());
  await service.saveManagedRoot(join(temp, "managed"));
  const prepared = service.prepare();
  if ("error" in prepared) throw new Error(prepared.error);
  assertEquals(prepared.entries[0]?.work_type, "paper");
  assertEquals(prepared.entries[0]?.reason, "DOI evidence");
  db.close();
  await Deno.remove(temp, { recursive: true });
});

Deno.test("organization holds unsafe or uncertain records for review", async () => {
  const temp = await Deno.makeTempDir();
  const source = join(temp, "unknown.pdf");
  await Deno.writeTextFile(source, "unknown");
  const db = new DB(":memory:");
  db.connection.prepare("INSERT INTO items (title,path,filename,type,size) VALUES (?,?,?,?,?)")
    .run("", source, "unknown.pdf", "book", 7);
  const service = new OrganizationService(db, new EnrichmentService());
  await service.saveManagedRoot(join(temp, "managed"));
  const prepared = service.prepare();
  if ("error" in prepared) throw new Error(prepared.error);
  assertEquals(prepared.entries[0]?.status, "needs_review");
  assertEquals(prepared.entries[0]?.selected, 0);
  db.close();
  await Deno.remove(temp, { recursive: true });
});
