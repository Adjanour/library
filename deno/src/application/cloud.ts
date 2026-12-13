import { dirname, join } from "@std/path";
import type { DB } from "../db.ts";
import { appCacheRoot, appDataRoot } from "../platform.ts";
import type { Item } from "../types.ts";
import {
  cloudKeyForHash,
  LocalFileStore,
  type BlobRef,
  type BlobStat,
  type FileStore,
} from "./storage.ts";

/**
 * Cloud blob sync (Phase 1): manifest diffing + S3-compatible signing for
 * Cloudflare R2. Deliberately inert until LIBRARY_R2_* env vars are set —
 * local storage remains the default and nothing in the read path changes.
 * Uploads are content-addressed by SHA-256, so re-runs are idempotent and
 * copies/editions of the same bytes upload once.
 */
export interface CloudConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
}

export function cloudConfigFromEnv(env: (key: string) => string | undefined = (key) => Deno.env.get(key)): CloudConfig | null {
  const endpoint = env("LIBRARY_R2_ENDPOINT")?.replace(/\/$/, "");
  const bucket = env("LIBRARY_R2_BUCKET");
  const accessKeyId = env("LIBRARY_R2_ACCESS_KEY_ID");
  const secretAccessKey = env("LIBRARY_R2_SECRET_ACCESS_KEY");
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return { endpoint, bucket, accessKeyId, secretAccessKey, region: env("LIBRARY_R2_REGION") ?? "auto" };
}

export interface ManifestEntry {
  hash: string;
  key: string;
  size: number;
}

/** Unique blobs referenced by a set of items (copies collapse by hash). */
export function manifestFromItems(items: Item[]): ManifestEntry[] {
  const byHash = new Map<string, ManifestEntry>();
  for (const item of items) {
    const hash = item.content_hash;
    if (!hash) continue;
    if (!byHash.has(hash)) {
      byHash.set(hash, { hash, key: cloudKeyForHash(hash), size: item.size });
    }
  }
  return [...byHash.values()];
}

export function diffManifest(
  manifest: ManifestEntry[],
  remoteKeys: ReadonlySet<string>,
): { missing: ManifestEntry[]; present: number; bytesMissing: number } {
  const missing = manifest.filter((entry) => !remoteKeys.has(entry.key));
  return {
    missing,
    present: manifest.length - missing.length,
    bytesMissing: missing.reduce((sum, entry) => sum + entry.size, 0),
  };
}

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hmacSha256(key: Uint8Array<ArrayBuffer> | string, data: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    typeof key === "string" ? new TextEncoder().encode(key) : key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(data));
}

async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes: Uint8Array<ArrayBuffer> = typeof data === "string"
    ? new TextEncoder().encode(data)
    : data as Uint8Array<ArrayBuffer>;
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}

/**
 * AWS Signature Version 4 signing for S3-compatible R2 requests.
 * Pure apart from the injected clock, so it is unit-testable offline.
 */
export async function signS3Request(options: {
  config: CloudConfig;
  method: string;
  url: string;
  headers?: Record<string, string>;
  bodyHash?: string;
  now?: Date;
}): Promise<Record<string, string>> {
  const { config, method, url } = options;
  const parsed = new URL(url);
  const now = options.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    host: parsed.host,
    "x-amz-content-sha256": options.bodyHash ?? "UNSIGNED-PAYLOAD",
    "x-amz-date": amzDate,
    ...(options.headers ?? {}),
  };
  const signedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderNames.map((name) => `${name}:${headers[name]!.trim()}\n`).join("");
  const signedHeaders = signedHeaderNames.join(";");
  const canonicalRequest = [
    method.toUpperCase(),
    parsed.pathname,
    parsed.search ? parsed.search.slice(1) : "",
    canonicalHeaders,
    signedHeaders,
    headers["x-amz-content-sha256"]!,
  ].join("\n");
  const scope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonicalRequest)].join("\n");
  const kDate = await hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = await hmacSha256(new Uint8Array(kDate), config.region);
  const kService = await hmacSha256(new Uint8Array(kRegion), "s3");
  const kSigning = await hmacSha256(new Uint8Array(kService), "aws4_request");
  const signature = hex(await hmacSha256(new Uint8Array(kSigning), stringToSign));
  return {
    ...headers,
    authorization:
      `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export interface StoredCloudConfig extends CloudConfig {
  source: "env" | "settings";
}

export function defaultSecretsPath(): string {
  return join(appDataRoot(), "library", "cloud-secrets.json");
}

const SETTING_KEYS = {
  endpoint: "cloud_endpoint",
  bucket: "cloud_bucket",
  accessKeyId: "cloud_access_key_id",
  region: "cloud_region",
} as const;

/**
 * Resolve cloud config: environment variables win (headless/server
 * deployments), then in-app Settings. The secret lives in a separate
 * 0600 file, never in the database, so DB backups cannot leak it.
 */
export async function loadCloudConfig(
  db: DB,
  secretsPath: string = defaultSecretsPath(),
): Promise<StoredCloudConfig | null> {
  const fromEnv = cloudConfigFromEnv();
  if (fromEnv) return { ...fromEnv, source: "env" };
  const endpoint = db.getSetting(SETTING_KEYS.endpoint);
  const bucket = db.getSetting(SETTING_KEYS.bucket);
  const accessKeyId = db.getSetting(SETTING_KEYS.accessKeyId);
  if (!endpoint || !bucket || !accessKeyId) return null;
  let secretAccessKey = "";
  try {
    const parsed = JSON.parse(await Deno.readTextFile(secretsPath)) as { secretAccessKey?: unknown };
    if (typeof parsed.secretAccessKey === "string") secretAccessKey = parsed.secretAccessKey;
  } catch {
    return null;
  }
  if (!secretAccessKey) return null;
  return {
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    region: db.getSetting(SETTING_KEYS.region) ?? "auto",
    source: "settings",
  };
}

export async function saveCloudConfig(
  db: DB,
  secretsPath: string,
  config: CloudConfig,
): Promise<void> {
  db.setSetting(SETTING_KEYS.endpoint, config.endpoint);
  db.setSetting(SETTING_KEYS.bucket, config.bucket);
  db.setSetting(SETTING_KEYS.accessKeyId, config.accessKeyId);
  db.setSetting(SETTING_KEYS.region, config.region);
  await Deno.mkdir(dirname(secretsPath), { recursive: true });
  await Deno.writeTextFile(
    secretsPath,
    JSON.stringify({ secretAccessKey: config.secretAccessKey }),
    { mode: 0o600, create: true },
  );
  try {
    await Deno.chmod(secretsPath, 0o600);
  } catch { /* best effort (non-POSIX filesystems) */ }
}

export async function clearCloudConfig(db: DB, secretsPath: string = defaultSecretsPath()): Promise<void> {
  for (const key of Object.values(SETTING_KEYS)) db.deleteSetting(key);
  try {
    await Deno.remove(secretsPath);
  } catch { /* already gone */ }
}

export interface PublicCloudStatus {
  configured: boolean;
  source: "env" | "settings" | null;
  bucket?: string;
  endpointHost?: string;
  region?: string;
  accessKeyHint?: string;
}

export function publicCloudStatus(config: StoredCloudConfig | null): PublicCloudStatus {
  if (!config) return { configured: false, source: null };
  let endpointHost = config.endpoint;
  try {
    endpointHost = new URL(config.endpoint).host;
  } catch { /* keep raw */ }
  return {
    configured: true,
    source: config.source,
    bucket: config.bucket,
    endpointHost,
    region: config.region,
    accessKeyHint: config.accessKeyId.slice(-4),
  };
}

export interface CloudTestResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  message: string;
}

function errorMessageForStatus(status: number): string {
  if (status === 401 || status === 403) return "Credentials rejected — check the access key ID and secret, and that the token allows this bucket.";
  if (status === 404) return "Bucket not found — check the bucket name and account ID.";
  return `R2 responded with HTTP ${status}.`;
}

export async function testCloudConnection(
  config: CloudConfig,
  fetchFn: typeof fetch = fetch,
): Promise<CloudTestResult> {
  const url = `${config.endpoint}/${config.bucket}`;
  const started = performance.now();
  try {
    const signed = await signS3Request({ config, method: "HEAD", url });
    const { host: _host, ...headers } = signed;
    const response = await fetchFn(url, { method: "HEAD", headers });
    const latencyMs = Math.round(performance.now() - started);
    return response.ok
      ? { ok: true, status: response.status, latencyMs, message: `Bucket reachable in ${latencyMs}ms.` }
      : { ok: false, status: response.status, latencyMs, message: errorMessageForStatus(response.status) };
  } catch {
    return {
      ok: false,
      status: 0,
      latencyMs: Math.round(performance.now() - started),
      message: "Could not reach the R2 endpoint — check the account ID and your connection.",
    };
  }
}

function decodeXml(value: string): string {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

export function parseListObjectsXml(xml: string): { keys: string[]; isTruncated: boolean; nextToken?: string } {
  const keys = [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => decodeXml(m[1]!));
  const isTruncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
  const token = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1];
  return { keys, isTruncated, nextToken: token ? decodeXml(token) : undefined };
}

export async function listRemoteKeys(
  config: CloudConfig,
  fetchFn: typeof fetch = fetch,
): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  for (let page = 0; page < 50; page++) {
    const params = new URLSearchParams({ "list-type": "2", prefix: "blobs/", "max-keys": "1000" });
    if (token) params.set("continuation-token", token);
    const sorted = [...params.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
    const url = `${config.endpoint}/${config.bucket}?${sorted}`;
    const signed = await signS3Request({ config, method: "GET", url });
    const { host: _host, ...headers } = signed;
    const response = await fetchFn(url, { method: "GET", headers });
    if (!response.ok) throw new Error(`Listing bucket failed: HTTP ${response.status}`);
    const parsed = parseListObjectsXml(await response.text());
    keys.push(...parsed.keys);
    if (!parsed.isTruncated || !parsed.nextToken || parsed.nextToken === token) break;
    token = parsed.nextToken;
  }
  return keys;
}

export interface CloudSyncSummary {
  uploaded: number;
  alreadyPresent: number;
  bytesUploaded: number;
  error?: string;
}

/**
 * Upload every managed blob missing from the bucket. Sequential by
 * design (resumable: re-running skips what already landed), stops at
 * the first failure so partial progress is reported honestly.
 */
export async function uploadMissingBlobs(
  config: CloudConfig,
  items: Item[],
  fetchFn: typeof fetch = fetch,
  onProgress?: (done: number, total: number) => void,
  onUploaded?: (entry: ManifestEntry) => void,
): Promise<CloudSyncSummary> {
  const manifest = manifestFromItems(items);
  const remote = new Set(await listRemoteKeys(config, fetchFn));
  const { missing, present } = diffManifest(manifest, remote);
  const byHash = new Map<string, Item>();
  for (const item of items) {
    if (item.content_hash && !byHash.has(item.content_hash)) byHash.set(item.content_hash, item);
  }
  let uploaded = 0;
  let bytesUploaded = 0;
  for (const entry of missing) {
    const item = byHash.get(entry.hash);
    if (!item) continue;
    const url = `${config.endpoint}/${config.bucket}/${entry.key}`;
    const signed = await signS3Request({
      config,
      method: "PUT",
      url,
      headers: { "content-length": String(entry.size), "content-type": "application/octet-stream" },
    });
    const { host: _host, ...headers } = signed;
    const file = await Deno.open(item.path, { read: true });
    try {
      const response = await fetchFn(url, { method: "PUT", headers, body: file.readable });
      if (!response.ok) {
        return { uploaded, alreadyPresent: present, bytesUploaded, error: `Upload failed (${entry.key}): HTTP ${response.status}` };
      }
    } catch (error) {
      return { uploaded, alreadyPresent: present, bytesUploaded, error: `Upload failed (${entry.key}): ${error instanceof Error ? error.message : String(error)}` };
    } finally {
      try { file.close(); } catch { /* stream owns it after handoff */ }
    }
    uploaded++;
    bytesUploaded += entry.size;
    onUploaded?.(entry);
    onProgress?.(uploaded, missing.length);
  }
  return { uploaded, alreadyPresent: present, bytesUploaded };
}

export function defaultCacheDir(): string {
  return join(appCacheRoot(), "library", "blobs");
}

/**
 * Local-first hybrid store: the item's own path, then the on-device
 * blob cache (content-addressed downloads), then R2 by hash.
 * Full downloads (EPUB opens) write through to the cache; range reads
 * (PDF) stream straight from R2 without caching partial bytes.
 */
export class HybridFileStore implements FileStore {
  private readonly local = new LocalFileStore();

  constructor(
    private readonly config: CloudConfig,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly cacheDir: string = defaultCacheDir(),
  ) {}

  private cachePathFor(hash: string): string {
    return join(this.cacheDir, "sha256", hash.slice(0, 2), hash);
  }

  private cachedItem(item: Item): Item | null {
    if (!item.content_hash) return null;
    return { ...item, path: this.cachePathFor(item.content_hash) };
  }

  private async signedFetch(url: string, init: { method: string; headers?: Record<string, string> }): Promise<Response> {
    const signed = await signS3Request({
      config: this.config,
      method: init.method,
      url,
      headers: init.headers,
    });
    const { host: _host, ...headers } = signed;
    return this.fetchFn(url, { method: init.method, headers });
  }

  private cloudUrl(key: string): string {
    return `${this.config.endpoint}/${this.config.bucket}/${key}`;
  }

  async stat(item: Item): Promise<BlobStat | null> {
    const local = await this.local.stat(item);
    if (local) return local;
    const cached = this.cachedItem(item);
    if (cached) {
      const hit = await this.local.stat(cached);
      if (hit) return hit;
    }
    if (!item.content_hash) return null;
    try {
      const response = await this.signedFetch(this.cloudUrl(cloudKeyForHash(item.content_hash)), { method: "HEAD" });
      if (!response.ok) return null;
      const size = Number(response.headers.get("content-length") ?? item.size ?? 0);
      const modified = response.headers.get("last-modified");
      return {
        ref: { kind: "cloud", key: cloudKeyForHash(item.content_hash) } satisfies BlobRef,
        size,
        mtimeMs: modified ? new Date(modified).getTime() || 0 : 0,
      };
    } catch {
      return null;
    }
  }

  async readRange(item: Item, start: number, end: number): Promise<Uint8Array<ArrayBuffer> | null> {
    const localBytes = await this.local.readRange(item, start, end);
    if (localBytes) return localBytes;
    const cached = this.cachedItem(item);
    if (cached) {
      const hit = await this.local.readRange(cached, start, end);
      if (hit) return hit;
    }
    if (!item.content_hash) return null;
    try {
      const response = await this.signedFetch(this.cloudUrl(cloudKeyForHash(item.content_hash)), {
        method: "GET",
        headers: { range: `bytes=${start}-${end}` },
      });
      if (!response.ok && response.status !== 206) return null;
      return new Uint8Array(await response.arrayBuffer()) as Uint8Array<ArrayBuffer>;
    } catch {
      return null;
    }
  }

  async openStream(item: Item): Promise<ReadableStream<Uint8Array> | null> {
    const local = await this.local.openStream(item);
    if (local) return local;
    const cached = this.cachedItem(item);
    if (cached) {
      const hit = await this.local.openStream(cached);
      if (hit) return hit;
    }
    if (!item.content_hash) return null;
    try {
      const response = await this.signedFetch(this.cloudUrl(cloudKeyForHash(item.content_hash)), { method: "GET" });
      if (!response.ok || !response.body) return null;
      return this.cacheWhileStreaming(response.body, item.content_hash);
    } catch {
      return null;
    }
  }

  private cacheWhileStreaming(source: ReadableStream<Uint8Array>, hash: string): ReadableStream<Uint8Array> {
    const cachePath = this.cachePathFor(hash);
    const tempPath = `${cachePath}.part`;
    const reader = source.getReader();
    let tempFile: Deno.FsFile | null = null;
    let opening: Promise<void> | null = null;
    const ensureTemp = () => {
      opening ??= (async () => {
        await Deno.mkdir(dirname(tempPath), { recursive: true });
        tempFile = await Deno.open(tempPath, { write: true, create: true, truncate: true });
      })();
      return opening;
    };
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          await ensureTemp();
          const { done, value } = await reader.read();
          if (done) {
            try { tempFile?.close(); } catch { /* already closed */ }
            tempFile = null;
            try {
              await Deno.rename(tempPath, cachePath);
            } catch { /* cache is best-effort */ }
            controller.close();
            return;
          }
          if (tempFile && value.byteLength > 0) await tempFile.write(value);
          controller.enqueue(value);
        } catch (error) {
          try { tempFile?.close(); } catch { /* ignore */ }
          try { await Deno.remove(tempPath); } catch { /* ignore */ }
          controller.error(error);
        }
      },
      async cancel() {
        try { await reader.cancel(); } catch { /* ignore */ }
        try { tempFile?.close(); } catch { /* ignore */ }
        try { await Deno.remove(tempPath); } catch { /* ignore */ }
      },
    });
  }
}
