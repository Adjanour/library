import {
  pruneOldVersions,
  runningVersionFromExecPath,
  selectVersionsToPrune,
} from "./versions.ts";

function assertEq<T>(actual: T, expected: T, label: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `${label}: expected ${JSON.stringify(expected)}, got ${
        JSON.stringify(actual)
      }`,
    );
  }
}

Deno.test("versions: selection keeps protected + newest backup, prunes the rest", () => {
  const entries = [
    { name: "v1-oldest", mtimeMs: 100 },
    { name: "v2", mtimeMs: 200 },
    { name: "v3-backup", mtimeMs: 300 },
    { name: "v4-current", mtimeMs: 400 },
  ];
  const prune = selectVersionsToPrune(entries, new Set(["v4-current"]), 1);
  assertEq(
    prune,
    ["v2", "v1-oldest"],
    "prunes everything except current + newest backup",
  );
});

Deno.test("versions: running version is protected even when old", () => {
  const entries = [
    { name: "running-old", mtimeMs: 50 },
    { name: "mid", mtimeMs: 200 },
    { name: "current", mtimeMs: 300 },
  ];
  const prune = selectVersionsToPrune(
    entries,
    new Set(["current", "running-old"]),
    0,
  );
  assertEq(prune, ["mid"], "only the unprotected middle version goes");
});

Deno.test("versions: exec path parsing", () => {
  assertEq(
    runningVersionFromExecPath(
      "/home/u/.local/share/library/desktop/versions/0.3.0/app/app",
    ),
    "0.3.0",
    "desktop layout",
  );
  assertEq(
    runningVersionFromExecPath("/usr/bin/deno"),
    null,
    "dev runtime has no version",
  );
  assertEq(
    runningVersionFromExecPath(
      "C:\\Users\\u\\desktop\\versions\\0.3.1\\app\\app.exe",
    ),
    "0.3.1",
    "windows layout",
  );
});

Deno.test("versions: pruneOldVersions removes old dirs on disk, keeps current + backup", async () => {
  const root = await Deno.makeTempDir();
  const versionsDir = `${root}/desktop/versions`;
  try {
    for (const name of ["v-old", "v-mid", "v-backup", "v-current"]) {
      await Deno.mkdir(`${versionsDir}/${name}/app`, { recursive: true });
      await Deno.writeTextFile(`${versionsDir}/${name}/app/marker.txt`, name);
    }
    // Set mtimes oldest→newest for deterministic ordering.
    const base = Date.now() - 10_000;
    const stamps: Record<string, number> = {
      "v-old": base,
      "v-mid": base + 1000,
      "v-backup": base + 2000,
      "v-current": base + 3000,
    };
    for (const [name, ms] of Object.entries(stamps)) {
      const atime = new Date(ms);
      await Deno.utime(`${versionsDir}/${name}`, atime, atime);
    }
    await Deno.writeTextFile(`${root}/desktop/current.txt`, "v-current\n");

    const result = await pruneOldVersions({
      versionsDir,
      keepNewest: 1,
      execPath: "/x/versions/v-current/app/app",
    });
    assertEq(result.removed.sort(), ["v-mid", "v-old"], "old versions removed");
    assertEq(
      result.kept.sort(),
      ["v-backup", "v-current"],
      "current + backup kept",
    );

    let vOldGone = false;
    try {
      await Deno.stat(`${versionsDir}/v-old`);
    } catch {
      vOldGone = true;
    }
    assertEq(vOldGone, true, "old dir actually deleted");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("versions: missing versions dir is a no-op", async () => {
  const result = await pruneOldVersions({
    versionsDir: "/nonexistent/library/desktop/versions",
  });
  assertEq(result, { removed: [], kept: [] }, "no-op result");
});
