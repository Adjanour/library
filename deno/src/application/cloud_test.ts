import {
  clearCloudConfig,
  cloudConfigFromEnv,
  diffManifest,
  HybridFileStore,
  loadCloudConfig,
  manifestFromItems,
  parseListObjectsXml,
  publicCloudStatus,
  saveCloudConfig,
  signS3Request,
  testCloudConnection,
} from "./cloud.ts";
import { DB } from "../db.ts";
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

Deno.test("cloud: ListObjects XML parsing handles truncation tokens", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult><Name>library-blobs</Name><Prefix>blobs/</Prefix><KeyCount>2</KeyCount>
<Contents><Key>blobs/sha256/ab/abcdef0123</Key><Size>100</Size></Contents>
<Contents><Key>blobs/sha256/12/1234567890</Key><Size>50</Size></Contents>
<IsTruncated>true</IsTruncated><NextContinuationToken>tok/en+abc=</NextContinuationToken></ListBucketResult>`;
  const parsed = parseListObjectsXml(xml);
  assertEq(parsed.keys, ["blobs/sha256/ab/abcdef0123", "blobs/sha256/12/1234567890"], "keys");
  assertEq(parsed.isTruncated, true, "truncated");
  assertEq(parsed.nextToken, "tok/en+abc=", "token decoded");
});

Deno.test("cloud: config round-trips through settings + secrets file, secret never in status", async () => {
  const db = new DB(":memory:");
  const dir = await Deno.makeTempDir();
  const secretsPath = `${dir}/cloud-secrets.json`;
  try {
    assertEq(await loadCloudConfig(db, secretsPath), null, "empty at first");
    await saveCloudConfig(db, secretsPath, {
      endpoint: "https://acct.r2.cloudflarestorage.com",
      bucket: "library-blobs",
      accessKeyId: "AKIDEXAMPLE1234",
      secretAccessKey: "supersecretvalue",
      region: "auto",
    });
    const loaded = await loadCloudConfig(db, secretsPath);
    assertEq(loaded?.bucket, "library-blobs", "bucket loaded");
    assertEq(loaded?.secretAccessKey, "supersecretvalue", "secret loaded from file");
    const status = publicCloudStatus(loaded);
    assertEq(status.configured, true, "status configured");
    assert(!JSON.stringify(status).includes("supersecretvalue"), "secret never exposed");
    assertEq(status.accessKeyHint, "1234", "hint is last 4 of access key");
    await clearCloudConfig(db, secretsPath);
    assertEq(await loadCloudConfig(db, secretsPath), null, "cleared");
  } finally {
    db.close();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("cloud: connection test classifies success and auth failure", async () => {
  const config = {
    endpoint: "https://acct.r2.cloudflarestorage.com",
    bucket: "library-blobs",
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: "secretsecretsecretsecretsecretse",
    region: "auto",
  };
  const okFetch = (() => Promise.resolve(new Response(null, { status: 200 }))) as typeof fetch;
  const ok = await testCloudConnection(config, okFetch);
  assertEq(ok.ok, true, "200 is ok");

  const forbiddenFetch = (() => Promise.resolve(new Response(null, { status: 403 }))) as typeof fetch;
  const bad = await testCloudConnection(config, forbiddenFetch);
  assertEq(bad.ok, false, "403 not ok");
  assert(bad.message.includes("Credentials rejected"), "403 message guides to credentials");

  const downFetch = (() => Promise.reject(new Error("dns"))) as unknown as typeof fetch;
  const down = await testCloudConnection(config, downFetch);
  assertEq(down.ok, false, "network error not ok");
  assert(down.message.includes("Could not reach"), "network message");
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

Deno.test("cloud: hybrid store falls back to R2 by hash and caches full downloads", async () => {
  const config = {
    endpoint: "https://acct.r2.cloudflarestorage.com",
    bucket: "library-blobs",
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: "secretsecretsecretsecretsecretse",
    region: "auto",
  };
  const hash = `ab${"c".repeat(62)}`;
  const body = "0123456789abcdef";
  let fullGets = 0;
  let seenRange = "";
  const stubFetch = ((url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (method === "HEAD") {
      return Promise.resolve(new Response(null, {
        status: 200,
        headers: { "content-length": String(body.length), "last-modified": "Wed, 01 Jan 2026 00:00:00 GMT" },
      }));
    }
    seenRange = headers.range ?? "";
    if (seenRange) {
      const match = /bytes=(\d+)-(\d+)/.exec(seenRange);
      const slice = body.slice(Number(match![1]), Number(match![2]) + 1);
      return Promise.resolve(new Response(slice, { status: 206 }));
    }
    fullGets++;
    return Promise.resolve(new Response(body, { status: 200 }));
  }) as typeof fetch;

  const cacheDir = await Deno.makeTempDir();
  try {
    const store = new HybridFileStore(config, stubFetch, cacheDir);
    const missing = { path: `${cacheDir}/nope.epub`, filename: "x.epub", content_hash: hash, size: 16 } as Item;

    const stat = await store.stat(missing);
    assertEq(stat?.ref.kind, "cloud", "stat resolves cloud ref");
    assertEq(stat?.size, 16, "cloud size from HEAD");

    const range = await store.readRange(missing, 4, 9);
    assertEq(new TextDecoder().decode(range ?? undefined), "456789", "range bytes from R2");
    assertEq(seenRange, "bytes=4-9", "range header forwarded");

    const text1 = await new Response(await store.openStream(missing)).text();
    assertEq(text1, body, "full stream from R2");
    const text2 = await new Response(await store.openStream(missing)).text();
    assertEq(text2, body, "second stream served from cache");
    assertEq(fullGets, 1, "R2 full GET happened exactly once (cache write-through)");
  } finally {
    await Deno.remove(cacheDir, { recursive: true });
  }
});
