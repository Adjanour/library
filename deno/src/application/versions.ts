import { dirname, join } from "@std/path";
import { appDataRoot } from "../platform.ts";

/**
 * Desktop version pruning.
 *
 * Every install lands in `desktop/versions/<version>/` (~400MB of CEF
 * runtime each) and the pointer-style launcher only ever switches
 * `current.txt` — nothing ever deleted the old ones, so builds
 * accumulated indefinitely (31 dirs observed). On startup the server
 * prunes all but: the `current.txt` target, the version this process
 * is running from, and the newest `keepNewest` others (rollback room).
 * Best-effort by design: failures are swallowed per-directory (a locked
 * or partially present tree must never block launch).
 */

export interface VersionEntry {
  name: string;
  mtimeMs: number;
}

/** Pure selection: which version directories may be deleted. */
export function selectVersionsToPrune(
  entries: VersionEntry[],
  protectedNames: ReadonlySet<string>,
  keepNewest: number,
): string[] {
  const sorted = [...entries].sort((a, b) => b.mtimeMs - a.mtimeMs);
  const prune: string[] = [];
  let extrasKept = 0;
  for (const entry of sorted) {
    if (protectedNames.has(entry.name)) continue;
    if (extrasKept < keepNewest) {
      extrasKept++;
      continue;
    }
    prune.push(entry.name);
  }
  return prune;
}

/** `.../desktop/versions/<version>/app/<exe>` → `<version>`, else null. */
export function runningVersionFromExecPath(execPath: string): string | null {
  const parts = execPath.split(/[\\/]/);
  const index = parts.lastIndexOf("versions");
  if (index < 0 || index + 1 >= parts.length) return null;
  return parts[index + 1] || null;
}

export function defaultVersionsDir(): string {
  return join(appDataRoot(), "library", "desktop", "versions");
}

export async function pruneOldVersions(options?: {
  versionsDir?: string;
  keepNewest?: number;
  execPath?: string;
}): Promise<{ removed: string[]; kept: string[] }> {
  const versionsDir = options?.versionsDir ?? defaultVersionsDir();
  const keepNewest = options?.keepNewest ?? 1;
  const protectedNames = new Set<string>();

  try {
    const current =
      (await Deno.readTextFile(join(dirname(versionsDir), "current.txt")))
        .trim();
    if (current) protectedNames.add(current);
  } catch { /* no pointer file: desktop layout not in use */ }

  const running = runningVersionFromExecPath(
    options?.execPath ?? Deno.execPath(),
  );
  if (running) protectedNames.add(running);

  const entries: VersionEntry[] = [];
  try {
    for await (const entry of Deno.readDir(versionsDir)) {
      if (!entry.isDirectory) continue;
      let mtimeMs = 0;
      try {
        mtimeMs =
          (await Deno.stat(join(versionsDir, entry.name))).mtime?.getTime() ??
            0;
      } catch { /* keep 0: oldest wins the prune */ }
      entries.push({ name: entry.name, mtimeMs });
    }
  } catch {
    return { removed: [], kept: [] };
  }
  if (entries.length === 0) return { removed: [], kept: [] };

  const prune = selectVersionsToPrune(entries, protectedNames, keepNewest);
  const removed: string[] = [];
  for (const name of prune) {
    try {
      await Deno.remove(join(versionsDir, name), { recursive: true });
      removed.push(name);
    } catch { /* locked by a running instance: skip silently */ }
  }
  const kept = entries.map((e) => e.name).filter((name) =>
    !removed.includes(name)
  );
  return { removed, kept };
}

/**
 * CEF temp-dir pruning (Linux).
 *
 * The CEF backend creates `/tmp/laufey_cef_<pid>` as its root cache on
 * every launch and never removes it: graceful window-close exits via
 * `Deno.exit()` before CEF shutdown, and the single-instance guard
 * SIGKILLs predecessors that are slow to die. Each leaked dir holds a
 * CEF profile/cache (~50-300MB; 68 dirs = 3.7GB observed), and where
 * /tmp is a tmpfs that memory is RAM. On startup, delete every such
 * dir whose pid — ours excluded — no longer exists under /proc.
 * Best-effort like the version pruning above: per-directory failures
 * are swallowed, and liveness is rechecked right before each removal
 * so a just-started instance's fresh dir is never swept.
 */
const CEF_DIR_PATTERN = /^laufey_cef_(\d+)$/;

/** Pure selection: which `laufey_cef_<pid>` names belong to dead pids. */
export function staleCefDirNames(
  names: readonly string[],
  ownPid: number,
  livePids: ReadonlySet<number>,
): string[] {
  const stale: string[] = [];
  for (const name of names) {
    const match = CEF_DIR_PATTERN.exec(name);
    if (!match) continue;
    const pid = Number(match[1]);
    if (pid !== ownPid && !livePids.has(pid)) stale.push(name);
  }
  return stale;
}

export async function pruneStaleCefDirs(options?: {
  tmpDir?: string;
  procRoot?: string;
  ownPid?: number;
}): Promise<{ removed: string[] }> {
  if (Deno.build.os !== "linux") return { removed: [] };
  const tmpDir = options?.tmpDir ?? "/tmp";
  const procRoot = options?.procRoot ?? "/proc";
  const ownPid = options?.ownPid ?? Deno.pid;

  const isLive = async (pid: number): Promise<boolean> => {
    try {
      await Deno.stat(join(procRoot, String(pid)));
      return true;
    } catch {
      return false;
    }
  };

  const names: string[] = [];
  const livePids = new Set<number>([ownPid]);
  // If /proc itself is unreadable, liveness cannot be determined — bail
  // out rather than treat every pid (including live instances') as dead.
  try {
    await Deno.stat(procRoot);
  } catch {
    return { removed: [] };
  }
  try {
    for await (const entry of Deno.readDir(tmpDir)) {
      if (!entry.isDirectory || entry.isSymlink) continue;
      const match = CEF_DIR_PATTERN.exec(entry.name);
      if (!match) continue;
      names.push(entry.name);
      const pid = Number(match[1]);
      if (await isLive(pid)) livePids.add(pid);
    }
  } catch {
    return { removed: [] };
  }

  const removed: string[] = [];
  for (const name of staleCefDirNames(names, ownPid, livePids)) {
    const pid = Number(CEF_DIR_PATTERN.exec(name)![1]);
    if (await isLive(pid)) continue; // rechecked: raced with a fresh instance
    try {
      await Deno.remove(join(tmpDir, name), { recursive: true });
      removed.push(name);
    } catch { /* locked by a running instance: skip silently */ }
  }
  return { removed };
}
