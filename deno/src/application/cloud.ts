import type { Item } from "../types.ts";
import { cloudKeyForHash } from "./storage.ts";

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
