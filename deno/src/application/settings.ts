import { isAbsolute, normalize } from "@std/path";
import type { DB } from "../db.ts";
import { ReaderPreferencesSchema } from "../validate.ts";

export function scanDirectories(db: DB, defaults: string[]): string[] {
  const raw = db.getSetting("scan_directories");
  if (!raw) return defaults;
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) && value.length > 0 ? value : defaults;
  } catch {
    return defaults;
  }
}

export function readerPreferences(db: DB) {
  const raw = db.getSetting("reader_preferences");
  if (!raw) return undefined;
  try {
    const parsed = ReaderPreferencesSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** How many items the All Library page shows per page (clamped 12–96). */
export function catalogPageSize(db: DB): number {
  const raw = db.getSetting("catalog_page_size");
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(parsed) ? Math.min(96, Math.max(12, parsed)) : 24;
}

export function saveCatalogPageSize(db: DB, size: number): void {
  const clamped = Math.min(96, Math.max(12, Math.round(size)));
  db.setSetting("catalog_page_size", String(clamped));
}

export function saveReaderPreferences(db: DB, preferences: unknown) {
  const parsed = ReaderPreferencesSchema.safeParse(preferences);
  if (!parsed.success) return parsed;
  db.setSetting("reader_preferences", JSON.stringify(parsed.data));
  return parsed;
}

export async function saveScanDirectories(db: DB, input: string[]) {
  const directories = [
    ...new Set(input.map((path) => normalize(path.trim()))),
  ];
  for (const path of directories) {
    if (!isAbsolute(path)) {
      return {
        ok: false as const,
        error: `Scan folders must be absolute paths: ${path}`,
      };
    }
    try {
      const info = await Deno.stat(path);
      if (!info.isDirectory) {
        return { ok: false as const, error: `Not a folder: ${path}` };
      }
    } catch {
      return {
        ok: false as const,
        error: `Folder does not exist or cannot be read: ${path}`,
      };
    }
  }
  db.setSetting("scan_directories", JSON.stringify(directories));
  return { ok: true as const, directories };
}
