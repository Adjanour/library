import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import {
  pruneStaleCefDirs,
  staleCefDirNames,
} from "../src/application/versions.ts";

Deno.test("staleCefDirNames selects only dead-pid laufey_cef dirs", () => {
  const names = [
    "laufey_cef_111", // dead: pruned
    "laufey_cef_222", // live: kept
    "laufey_cef_333", // own pid: kept
    "laufey_cef_abc", // not a pid: ignored
    "laufey_cef_444x", // trailing junk: ignored
    "laufey-tray-555", // different dir family: ignored
    "unrelated",
  ];
  assertEquals(
    staleCefDirNames(names, 333, new Set([222, 333])),
    ["laufey_cef_111"],
  );
});

Deno.test("pruneStaleCefDirs removes dead-pid dirs recursively, keeps live and own", async () => {
  const tmpDir = await Deno.makeTempDir();
  const procRoot = await Deno.makeTempDir();
  try {
    // A live instance: present under the fake /proc.
    await Deno.mkdir(join(procRoot, "777"));
    await Deno.mkdir(join(tmpDir, "laufey_cef_777"));
    // Our own instance.
    await Deno.mkdir(join(tmpDir, "laufey_cef_424242"));
    // A dead instance with junk inside.
    await Deno.mkdir(join(tmpDir, "laufey_cef_999999", "Cache"), {
      recursive: true,
    });
    await Deno.writeTextFile(
      join(tmpDir, "laufey_cef_999999", "Cache", "data"),
      "x",
    );
    // A lookalike file, not a directory: never touched.
    await Deno.writeTextFile(join(tmpDir, "laufey_cef_888888"), "x");

    const result = await pruneStaleCefDirs({
      tmpDir,
      procRoot,
      ownPid: 424242,
    });
    assertEquals(result.removed, ["laufey_cef_999999"]);

    const remaining: string[] = [];
    for await (const entry of Deno.readDir(tmpDir)) remaining.push(entry.name);
    remaining.sort();
    assertEquals(remaining, [
      "laufey_cef_424242",
      "laufey_cef_777",
      "laufey_cef_888888",
    ]);
  } finally {
    await Deno.remove(tmpDir, { recursive: true }).catch(() => {});
    await Deno.remove(procRoot, { recursive: true }).catch(() => {});
  }
});
