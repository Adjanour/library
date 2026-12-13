import {
  cloudConfigFromEnv,
  diffManifest,
  manifestFromItems,
  signS3Request,
} from "./cloud.ts";
import type { Item } from "../types.ts";

function assert(condition: boolean, label: string) {
  if (!condition) throw new Error(`assertion failed: ${label}`);
}

function assertEq<T>(actual: T, expected: T, label: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const item = (content_hash: string, size: number) => ({ content_hash, size }) as Item;

Deno.test("cloud: manifest collapses copies by hash and shards keys", () => {
  const manifest = manifestFromItems([
    item("abcdef0123", 100),
    item("abcdef0123", 100), // duplicate copy
    item("1234567890", 50),
    item("", 10), // no hash yet: skipped
  ]);
  assertEq(manifest.length, 2, "duplicates collapse");
  assertEq(manifest[0]?.key, "blobs/sha256/ab/abcdef0123", "sharded key");
});

Deno.test("cloud: diffManifest reports missing blobs and bytes", () => {
  const manifest = manifestFromItems([item("abcdef0123", 100), item("1234567890", 50)]);
  const diff = diffManifest(manifest, new Set(["blobs/sha256/ab/abcdef0123"]));
  assertEq(diff.present, 1, "present count");
  assertEq(diff.missing.length, 1, "missing count");
  assertEq(diff.bytesMissing, 50, "missing bytes");
});

Deno.test("cloud: config requires all R2 env vars", () => {
  assertEq(cloudConfigFromEnv(() => undefined), null, "no env, no cloud");
  const partial = cloudConfigFromEnv((key) => (key === "LIBRARY_R2_BUCKET" ? "books" : undefined));
  assertEq(partial, null, "partial env still disabled");
});

Deno.test("cloud: SigV4 signer produces a well-formed Authorization header", async () => {
  const config = {
    endpoint: "https://account.r2.cloudflarestorage.com",
    bucket: "library-blobs",
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: "secretsecretsecretsecretsecretse",
    region: "auto",
  };
  const headers = await signS3Request({
    config,
    method: "PUT",
    url: "https://account.r2.cloudflarestorage.com/library-blobs/blobs/sha256/ab/abcdef0123",
    headers: { "content-type": "application/epub+zip" },
    bodyHash: "UNSIGNED-PAYLOAD",
    now: new Date("2026-12-13T10:00:00Z"),
  });
  const auth = headers.authorization ?? "";
  assert(auth.startsWith("AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261213/auto/s3/aws4_request"), "credential scope");
  assert(auth.includes("SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date"), "signed headers sorted");
  assert(/Signature=[0-9a-f]{64}$/.test(auth), "64-hex signature");
  assertEq(headers["x-amz-date"], "20261213T100000Z", "amz date");
});
