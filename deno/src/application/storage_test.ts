import { LocalFileStore } from "./storage.ts";
import type { Item } from "../types.ts";

function assert(condition: boolean, label: string) {
  if (!condition) throw new Error(`assertion failed: ${label}`);
}

Deno.test("LocalFileStore stats, ranges, and streams a real file", async () => {
  const path = await Deno.makeTempFile({ suffix: ".epub" });
  try {
    await Deno.writeTextFile(path, "0123456789abcdef");
    const store = new LocalFileStore();
    const item = { path, filename: "x.epub" } as Item;

    const stat = await store.stat(item);
    assert(stat?.size === 16, "stat size");
    assert(stat?.ref.kind === "local", "local ref");

    const range = await store.readRange(item, 4, 9);
    assert(new TextDecoder().decode(range ?? undefined) === "456789", "range bytes");

    const stream = await store.openStream(item);
    assert(stream !== null, "stream opens");
    const text = await new Response(stream).text();
    assert(text === "0123456789abcdef", "stream content");

    const missing = await store.stat({ path: `${path}.missing`, filename: "x.epub" } as Item);
    assert(missing === null, "missing file stats null");
  } finally {
    await Deno.remove(path);
  }
});
