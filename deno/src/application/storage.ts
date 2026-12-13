import type { Item } from "../types.ts";

/**
 * Blob storage seam.
 *
 * The catalog identifies files by path today; the cloud design identifies
 * them by content hash. This interface is the one place that resolves an
 * item to bytes, so a future R2-backed store can sit behind it without
 * touching routes, the scanner, or the frontend: local first, cloud
 * fallback by hash, ranges streamed either way.
 */
export type BlobRef =
  | { kind: "local"; path: string }
  | { kind: "cloud"; key: string };

export interface BlobStat {
  ref: BlobRef;
  size: number;
  mtimeMs: number;
}

export interface FileStore {
  stat(item: Item): Promise<BlobStat | null>;
  readRange(item: Item, start: number, end: number): Promise<Uint8Array<ArrayBuffer> | null>;
  openStream(item: Item): Promise<ReadableStream<Uint8Array> | null>;
}

/** Content-addressed key for a blob hash (sharded by the first byte). */
export function cloudKeyForHash(hash: string): string {
  return `blobs/sha256/${hash.slice(0, 2)}/${hash}`;
}

export class LocalFileStore implements FileStore {
  async stat(item: Item): Promise<BlobStat | null> {
    try {
      const stat = await Deno.stat(item.path);
      return {
        ref: { kind: "local", path: item.path },
        size: stat.size,
        mtimeMs: stat.mtime?.getTime() ?? 0,
      };
    } catch {
      return null;
    }
  }

  async readRange(item: Item, start: number, end: number): Promise<Uint8Array<ArrayBuffer> | null> {
    const len = end - start + 1;
    if (len <= 0) return null;
    let file: Deno.FsFile | null = null;
    try {
      file = await Deno.open(item.path, { read: true });
      await file.seek(start, Deno.SeekMode.Start);
      const buf = new Uint8Array(len);
      let read = 0;
      while (read < len) {
        const n = await file.read(buf.subarray(read));
        if (n === null) break;
        read += n;
      }
      return buf.subarray(0, read);
    } catch {
      return null;
    } finally {
      file?.close();
    }
  }

  async openStream(item: Item): Promise<ReadableStream<Uint8Array> | null> {
    try {
      const file = await Deno.open(item.path, { read: true });
      return file.readable;
    } catch {
      return null;
    }
  }
}
