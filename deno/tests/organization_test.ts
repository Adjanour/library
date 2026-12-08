import { assertEquals, assertExists } from "@std/assert";
import { basename, join } from "@std/path";
import { DB } from "../src/db.ts";
import { calculateContentHash, scanDirectory } from "../src/scanner.ts";
import { EnrichmentService } from "../src/application/enrichment.ts";
import { OrganizationService } from "../src/application/organization.ts";

Deno.test("organization plans and verifies a canonical copy without deleting its source", async () => {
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
    assertEquals(item.value.source_path, source);
    assertEquals(await calculateContentHash(item.value.path), hash);
    assertEquals(basename(item.value.path).endsWith(".pdf"), true);
  }
  assertExists(await Deno.stat(source));
  const rescanned = await scanDirectory(db, [temp]);
  assertEquals(rescanned.ok, true);
  assertEquals(db.getAllItems().length, 1);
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
