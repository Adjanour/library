import { Hono } from "hono";
import { DB } from "./db.ts";
import { Err, match } from "./result.ts";
import type { Result } from "./result.ts";
import { AppError } from "./result.ts";
import {
  AnnotationSchema,
  BookmarkSchema,
  BulkItemUpdateSchema,
  CollectionCreateSchema,
  CollectionItemUpdateSchema,
  CollectionReorderSchema,
  CollectionUpdateSchema,
  IdParamSchema,
  ItemUpdateSchema,
  ReaderPreferencesSchema,
  ReadingProgressUpdateSchema,
  SearchQuerySchema,
  SettingsSchema,
} from "./validate.ts";
import { dirname, fromFileUrl, join } from "@std/path";
import { appCacheRoot, defaultScanDirectories } from "./platform.ts";
import { Application } from "./application/lifecycle.ts";
import { createRuntimeRoutes } from "./http/routes.ts";
import { ReadingService } from "./application/reading.ts";
import { QueueService } from "./application/queue.ts";
import { LibraryService } from "./application/library.ts";
import {
  catalogPageSize,
  readerPreferences,
  saveCatalogPageSize,
  saveReaderPreferences,
  saveScanDirectories,
  scanDirectories as configuredScanDirectories,
} from "./application/settings.ts";
import { scanDirectory } from "./scanner.ts";
import { FilesService } from "./application/files.ts";
import { pruneOldVersions, pruneStaleCefDirs } from "./application/versions.ts";
import {
  clearCloudConfig,
  type CloudConfig,
  defaultSecretsPath,
  loadCloudConfig,
  publicCloudStatus,
  saveCloudConfig,
  testCloudConnection,
  uploadMissingBlobs,
} from "./application/cloud.ts";
import { ThumbnailService } from "./application/thumbnails.ts";
import { extractDocumentContent } from "./content.ts";
import { enrichItem } from "./application/enrichment.ts";
import { GrobidService } from "./application/grobid.ts";
import {
  applyOrganizationBatch,
  enrichMissingMetadata,
  managedRoot,
  organizationEntries,
  prepareOrganizationBatch,
  saveManagedRoot,
} from "./application/organization.ts";

const moduleStartedAt = performance.now();
let moduleReadyElapsedMs: number | null = null;
const app = new Hono();
app.use("/api/*", async (context, next) => {
  const startedAt = performance.now();
  await next();
  const durationMs = performance.now() - startedAt;
  context.header("Server-Timing", `runtime;dur=${durationMs.toFixed(2)}`);
  if (durationMs > 100) {
    console.info(JSON.stringify({
      event: "http.slow",
      method: context.req.method,
      path: context.req.path.replace(/\/\d+(?=\/|$)/g, "/:id"),
      status: context.res.status,
      duration_ms: Math.round(durationMs * 100) / 100,
    }));
  }
});
const databaseStartedAt = performance.now();
const db = new DB(Deno.env.get("LIBRARY_DB_PATH") || undefined);
const APP_VERSION = "0.4.0";
const application = new Application(db);
application.recordStage("database", performance.now() - databaseStartedAt);
application.transition("DatabaseReady");
const servicesStartedAt = performance.now();
const reading = new ReadingService(db);
const queue = new QueueService(db);
const library = new LibraryService(db);

const files = new FilesService(db);
const thumbnails = new ThumbnailService(db);

const grobid = new GrobidService();
const epubDiagnostics: Array<Record<string, unknown>> = [];
const performanceDiagnostics: Array<Record<string, unknown>> = [];
const performanceTraceEnabled = Deno.env.get("LIBRARY_DIAGNOSTICS") !== "false";
const performanceSessionPath = join(
  appCacheRoot(),
  "library",
  "performance-session.jsonl",
);
application.recordStage("services", performance.now() - servicesStartedAt);

app.route(
  "/",
  createRuntimeRoutes(db, application, APP_VERSION, performanceTraceEnabled),
);

function respond<T>(result: Result<T>): Response {
  return match(result, {
    ok: (data) =>
      data === undefined ? Response.json({ ok: true }) : Response.json(data),
    err: (e) =>
      Response.json(
        { error: e.message },
        { status: e.code === "NOT_FOUND" ? 404 : 500 },
      ),
  });
}

function parseId(param: string): Result<number> {
  const result = IdParamSchema.safeParse({ id: param });
  if (!result.success) {
    return { ok: false, error: AppError("VALIDATION", result.error.message) };
  }
  return { ok: true, value: result.data.id };
}

app.get("/api/health", (c) => {
  return c.json({
    status: "ok",
    fts: db.fts,
    version: APP_VERSION,
    lifecycle_state: application.state,
  });
});

app.get("/api/search", (c) => {
  const result = SearchQuerySchema.safeParse({
    q: c.req.query("q"),
    type: c.req.query("type"),
    category: c.req.query("category"),
    tag: c.req.query("tag"),
    purpose: c.req.query("purpose"),
    year: c.req.query("year"),
    sort: c.req.query("sort"),
    order: c.req.query("order"),
    page: c.req.query("page"),
    limit: c.req.query("limit"),
    cursor: c.req.query("cursor"),
    status: c.req.query("status"),
    types: c.req.queries("type"),
    categories: c.req.queries("category"),
    tags: c.req.queries("tag"),
    purposes: c.req.queries("purpose"),
  });
  if (!result.success) {
    return Response.json({ error: result.error.message }, { status: 400 });
  }
  return respond(library.search(result.data));
});

app.get("/api/search/content", (c) => {
  const query = (c.req.query("q") ?? "").trim();
  if (query.length < 2 || query.length > 500) {
    return Response.json({ error: "q must be between 2 and 500 characters" }, {
      status: 400,
    });
  }
  const limit = Number(c.req.query("limit") ?? "8");
  return respond(
    library.contentSearch(query, Number.isFinite(limit) ? limit : 8),
  );
});

app.get(
  "/api/content-index/stats",
  () => Response.json(db.getContentIndexStats()),
);

app.get("/api/stats", () => respond(library.stats()));
app.get("/api/categories", () => respond(library.categories()));
app.get("/api/tags", () => respond(library.tags()));
app.get("/api/purposes", () => respond(library.purposes()));

app.get("/api/items/:id/suggestions", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const item = library.item(id.value);
  if (!item.ok) return respond(item);
  return Response.json(library.suggestions(id.value));
});

app.get(
  "/api/metadata-suggestions/pending/count",
  () => Response.json({ count: library.pendingSuggestionCount() }),
);

app.get(
  "/api/metadata-suggestions/pending",
  () => Response.json(library.pendingSuggestions()),
);

app.post("/api/items/:id/enrich", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const item = library.item(id.value);
  if (!item.ok) return respond(item);
  const body = await c.req.json().catch(() => ({}));
  const allowTitleLookup = Boolean(
    body && typeof body === "object" && "allow_title_lookup" in body &&
      body.allow_title_lookup,
  );
  const suggestions = await enrichItem(item.value, allowTitleLookup);
  const saved = library.saveSuggestions(id.value, suggestions);
  if (!saved.ok) return respond(saved);
  return Response.json({
    saved: saved.value,
    suggestions: library.suggestions(id.value),
  });
});

app.post(
  "/api/organization/enrich-missing",
  async () => Response.json(await enrichMissingMetadata(db)),
);

app.post("/api/organization/prepare", () => {
  const prepared = prepareOrganizationBatch(db);
  return "error" in prepared
    ? Response.json({ error: prepared.error }, { status: 400 })
    : Response.json(prepared, { status: 201 });
});

app.get(
  "/api/organization/:id",
  (c) =>
    Response.json({
      id: c.req.param("id"),
      entries: organizationEntries(db, c.req.param("id")),
    }),
);

app.post("/api/organization/:id/apply", async (c) => {
  const body = await c.req.json().catch(() => null);
  const itemIDs = body && typeof body === "object" &&
      Array.isArray((body as { item_ids?: unknown }).item_ids)
    ? (body as { item_ids: unknown[] }).item_ids.filter((id): id is number =>
      typeof id === "number" && Number.isInteger(id) && id > 0
    )
    : [];
  if (!itemIDs.length) {
    return Response.json({ error: "Select at least one planned item." }, {
      status: 400,
    });
  }
  return Response.json(
    await applyOrganizationBatch(db, c.req.param("id"), itemIDs),
  );
});

app.post("/api/items/:id/extract-grobid", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const item = library.item(id.value);
  if (!item.ok) return respond(item);
  if (!grobid.configured) {
    return Response.json({ error: "GROBID_URL is not configured" }, {
      status: 503,
    });
  }
  try {
    const candidates = await grobid.extract(item.value);
    const saved = library.saveSuggestions(id.value, candidates);
    if (!saved.ok) return respond(saved);
    return Response.json({
      saved: saved.value,
      suggestions: library.suggestions(id.value),
    });
  } catch (error) {
    return Response.json(
      {
        error: error instanceof Error
          ? error.message
          : "GROBID extraction failed",
      },
      { status: 502 },
    );
  }
});

app.post("/api/metadata-suggestions/:id/:action", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const action = c.req.param("action");
  if (action !== "apply" && action !== "reject") {
    return Response.json({ error: "action must be apply or reject" }, {
      status: 400,
    });
  }
  return respond(library.resolveSuggestion(id.value, action === "apply"));
});

app.get("/api/settings", () =>
  Response.json({
    scan_directories: configuredScanDirectories(db, defaultScanDirectories()),
    catalog_page_size: catalogPageSize(db),
    platform: Deno.build.os,
    version: APP_VERSION,
    smoke_item_id: Number(
      Deno.env.get("LIBRARY_SMOKE_ITEM_ID") ||
        Deno.env.get("LIBRARY_EPUB_SMOKE_ID"),
    ) || undefined,
    smoke_prewarm: Deno.env.get("LIBRARY_SMOKE_PREWARM") === "1",
    reading_preferences: readerPreferences(db),
    grobid_configured: grobid.configured,
    managed_library_root: managedRoot(db),
  }));

app.put("/api/settings/reading", async (c) => {
  const parsed = ReaderPreferencesSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) {
    return Response.json({ error: parsed.error.message }, { status: 400 });
  }
  saveReaderPreferences(db, parsed.data);
  return Response.json(parsed.data);
});

if (performanceTraceEnabled) {
  app.get("/api/diagnostics/epub", () => Response.json(epubDiagnostics));
  app.get("/api/diagnostics/startup", () =>
    Response.json({
      module_elapsed_ms: moduleReadyElapsedMs ??
        Math.round((performance.now() - moduleStartedAt) * 100) / 100,
      stages: application.stageLog,
    }));

  app.post("/api/diagnostics/epub", async (c) => {
    const payload = await c.req.json().catch(() => ({}));
    epubDiagnostics.push({
      timestamp: new Date().toISOString(),
      ...(payload && typeof payload === "object" ? payload : { payload }),
    });
    if (epubDiagnostics.length > 200) epubDiagnostics.splice(0, 100);
    return c.json({ ok: true }, 201);
  });

  app.get("/api/diagnostics/performance", () => {
    if (!performanceTraceEnabled) {
      return Response.json({ error: "not enabled" }, { status: 404 });
    }
    return Response.json(performanceDiagnostics);
  });

  app.post("/api/diagnostics/performance", async (c) => {
    if (!performanceTraceEnabled) {
      return Response.json({ error: "not enabled" }, { status: 404 });
    }
    const body = await c.req.json().catch(() => null);
    const entries = body && typeof body === "object" &&
        Array.isArray((body as { entries?: unknown }).entries)
      ? (body as { entries: unknown[] }).entries
      : [];
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const candidate = entry as Record<string, unknown>;
      const kind = typeof candidate.kind === "string" ? candidate.kind : "";
      const name = typeof candidate.name === "string"
        ? candidate.name.slice(0, 120)
        : "";
      const duration = typeof candidate.duration === "number" &&
          Number.isFinite(candidate.duration)
        ? Math.round(candidate.duration * 100) / 100
        : null;
      if (
        !name || duration === null ||
        !["stage", "long-task", "long-frame"].includes(kind)
      ) continue;
      const sanitized = {
        timestamp: new Date().toISOString(),
        kind,
        name,
        duration,
        ...(candidate.journey === "startup" || candidate.journey === "epub" ||
            candidate.journey === "pdf"
          ? { journey: candidate.journey }
          : {}),
      };
      performanceDiagnostics.push(sanitized);
      await Deno.mkdir(dirname(performanceSessionPath), { recursive: true });
      await Deno.writeTextFile(
        performanceSessionPath,
        `${JSON.stringify(sanitized)}\n`,
        { create: true, append: true },
      );
    }
    if (performanceDiagnostics.length > 400) {
      performanceDiagnostics.splice(0, 200);
    }
    return c.json({ ok: true }, 201);
  });
}

app.put("/api/settings", async (c) => {
  const parsed = SettingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: parsed.error.message }, { status: 400 });
  }
  const saved = await saveScanDirectories(db, parsed.data.scan_directories);
  if (!saved.ok) return Response.json({ error: saved.error }, { status: 400 });
  if (parsed.data.catalog_page_size) {
    saveCatalogPageSize(db, parsed.data.catalog_page_size);
  }
  return Response.json({
    scan_directories: saved.directories,
    catalog_page_size: catalogPageSize(db),
    platform: Deno.build.os,
    version: APP_VERSION,
  });
});

function cloudConfigFromInput(
  body: unknown,
): { config: CloudConfig } | { error: string } {
  if (!body || typeof body !== "object") {
    return { error: "Request body must be an object." };
  }
  const record = body as Record<string, unknown>;
  const text = (
    key: string,
  ) => (typeof record[key] === "string" ? (record[key] as string).trim() : "");
  const bucket = text("bucket");
  const accessKeyId = text("accessKeyId");
  const secretAccessKey = text("secretAccessKey");
  const accountId = text("accountId");
  const endpointInput = text("endpoint").replace(/\/$/, "");
  const endpoint = endpointInput ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "");
  if (!bucket) return { error: "Bucket name is required." };
  if (!/^[a-z0-9][a-z0-9.-]{1,61}$/.test(bucket)) {
    return {
      error:
        "Bucket names use lowercase letters, numbers, dots, and hyphens (3–63 characters).",
    };
  }
  if (!accessKeyId) return { error: "Access Key ID is required." };
  if (secretAccessKey.length < 8) {
    return {
      error:
        "Secret Access Key looks too short — paste the full secret from your R2 token.",
    };
  }
  if (!endpoint) {
    return { error: "Account ID (or a custom endpoint) is required." };
  }
  try {
    new URL(endpoint);
  } catch {
    return { error: "Endpoint is not a valid URL." };
  }
  return {
    config: {
      endpoint,
      bucket,
      accessKeyId,
      secretAccessKey,
      region: text("region") || "auto",
    },
  };
}

app.get("/api/settings/cloud", async () => {
  return Response.json(publicCloudStatus(await loadCloudConfig(db)));
});

app.post("/api/settings/cloud/test", async (c) => {
  const body = await c.req.json().catch(() => null);
  let config: CloudConfig | null = null;
  if (
    body && typeof body === "object" && Object.keys(body as object).length > 0
  ) {
    const parsed = cloudConfigFromInput(body);
    if ("error" in parsed) {
      return Response.json({ error: parsed.error }, { status: 400 });
    }
    config = parsed.config;
  } else {
    config = await loadCloudConfig(db);
  }
  if (!config) {
    return Response.json({
      error:
        "No cloud configuration to test yet — paste your R2 details first.",
    }, { status: 400 });
  }
  const result = await testCloudConnection(config);
  return Response.json(result, { status: result.ok ? 200 : 400 });
});

app.put("/api/settings/cloud", async (c) => {
  const parsed = cloudConfigFromInput(await c.req.json().catch(() => null));
  if ("error" in parsed) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }
  const test = await testCloudConnection(parsed.config);
  if (!test.ok) return Response.json({ error: test.message }, { status: 400 });
  await saveCloudConfig(db, defaultSecretsPath(), parsed.config);
  files.resetStore();
  return Response.json({
    ...publicCloudStatus({ ...parsed.config, source: "settings" }),
    latencyMs: test.latencyMs,
  });
});

app.delete("/api/settings/cloud", async () => {
  await clearCloudConfig(db);
  files.resetStore();
  return Response.json({ configured: false, source: null });
});

app.post("/api/cloud/sync", async () => {
  const config = await loadCloudConfig(db);
  if (!config) {
    return Response.json({ error: "Cloud storage is not connected." }, {
      status: 400,
    });
  }
  const managed = db.getAllItems().filter((item) =>
    item.managed && !item.ignored && item.content_hash
  );
  const summary = await uploadMissingBlobs(
    config,
    managed,
    fetch,
    undefined,
    (entry) => db.markCloudSynced(entry.hash),
  );
  return Response.json(summary, { status: summary.error ? 502 : 200 });
});

app.put("/api/settings/managed-library", async (c) => {
  const body = await c.req.json().catch(() => null);
  const root = body && typeof body === "object" &&
      typeof (body as { root?: unknown }).root === "string"
    ? (body as { root: string }).root
    : "";
  const saved = await saveManagedRoot(db, root);
  return saved.ok
    ? Response.json({ managed_library_root: saved.root })
    : Response.json({ error: saved.error }, { status: 400 });
});

// Collections

app.get("/api/collections", () => respond(library.collections()));

app.post("/api/collections", async (c) => {
  const parsed = CollectionCreateSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) {
    return Response.json({ error: parsed.error.message }, { status: 400 });
  }
  const created = library.createCollection(
    parsed.data.name,
    parsed.data.description,
  );
  return match(created, {
    ok: (collection) => Response.json(collection, { status: 201 }),
    err: (e) => respond(Err(e)),
  });
});

app.put("/api/collections/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const parsed = CollectionUpdateSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) {
    return Response.json({ error: parsed.error.message }, { status: 400 });
  }
  return respond(
    library.updateCollection(
      id.value,
      parsed.data.name,
      parsed.data.description,
    ),
  );
});

app.delete("/api/collections/:id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const deleted = library.deleteCollection(id.value);
  return match(deleted, {
    ok: () => Response.json({ status: "deleted" }),
    err: (e) => respond(Err(e)),
  });
});

app.get("/api/collections/:id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  return respond(library.collection(id.value));
});

app.get("/api/collections/:id/items", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  return respond(library.collectionItems(id.value));
});

app.post("/api/collections/:id/items", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const parsed = CollectionItemUpdateSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) {
    return Response.json({ error: parsed.error.message }, { status: 400 });
  }
  const added = library.addToCollection(id.value, parsed.data.item_id);
  return match(added, {
    ok: () => Response.json({ status: "added" }),
    err: (e) => respond(Err(e)),
  });
});

app.delete("/api/collections/:id/items/:item_id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const itemId = parseId(c.req.param("item_id"));
  if (!itemId.ok) return respond(itemId);
  const removed = library.removeFromCollection(id.value, itemId.value);
  return match(removed, {
    ok: () => Response.json({ status: "removed" }),
    err: (e) => respond(Err(e)),
  });
});
app.post("/api/collections/:id/reorder", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const parsed = CollectionReorderSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) {
    return Response.json({ error: parsed.error.message }, { status: 400 });
  }
  return respond(library.reorderCollectionItems(id.value, parsed.data.ids));
});

app.get("/api/items/:id/evidence", (c) => {
  const id = parseId(c.req.param("id"));
  return id.ok ? Response.json(library.evidence(id.value)) : respond(id);
});

app.get("/api/items/:id/related", (c) => {
  const id = parseId(c.req.param("id"));
  return id.ok ? respond(library.relatedCopies(id.value)) : respond(id);
});

app.get("/api/items/:id", (c) => {
  const id = parseId(c.req.param("id"));
  return id.ok ? respond(library.item(id.value)) : respond(id);
});

app.put("/api/items/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);

  const body = await c.req.json();
  const parsed = ItemUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.message }, { status: 400 });
  }
  const result = library.update(id.value, parsed.data);
  if (!result.ok) return respond(result);
  return respond(library.item(id.value));
});

app.delete("/api/items/:id", (c) => {
  const id = parseId(c.req.param("id"));
  return id.ok ? respond(library.delete(id.value)) : respond(id);
});

app.post("/api/items/:id/restore", (c) => {
  const id = parseId(c.req.param("id"));
  return id.ok ? respond(library.restore(id.value)) : respond(id);
});

app.delete("/api/items/:id/permanent", (c) => {
  const id = parseId(c.req.param("id"));
  return id.ok ? respond(library.permanentlyDelete(id.value)) : respond(id);
});

app.patch("/api/items/bulk", async (c) => {
  const parsed = BulkItemUpdateSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) {
    return Response.json({ error: parsed.error.message }, { status: 400 });
  }
  const result = library.bulkUpdate(parsed.data.ids, parsed.data.updates);
  return respond(result);
});

app.post("/api/edits/:batch_id/undo", (c) => {
  return respond(library.undo(c.req.param("batch_id")));
});

app.on(["GET", "POST"], "/api/open/:id", (c) => {
  const id = parseId(c.req.param("id"));
  return id.ok ? respond(files.open(id.value)) : respond(id);
});

function fileMetaHeaders(filename: string, total: number, mtime: number) {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const mimeTypes: Record<string, string> = {
    pdf: "application/pdf",
    epub: "application/epub+zip",
    mobi: "application/x-mobipocket-ebook",
    djvu: "image/vnd.djvu",
  };
  return {
    "content-type": mimeTypes[ext] ?? "application/octet-stream",
    "accept-ranges": "bytes",
    "etag": `"${total}-${mtime}"`,
    "last-modified": mtime
      ? new Date(mtime).toUTCString()
      : new Date(0).toUTCString(),
  };
}

// HEAD serves metadata only so the PDF reader can learn the file length
// (and range support) without downloading anything.
async function fileHead(c: any) {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return Response.json({ error: "invalid id" }, { status: 400 });
  const item = files.item(id.value);
  if (!item.ok) return Response.json({ error: "not found" }, { status: 404 });
  const stat = await (await files.store()).stat(item.value);
  if (!stat) return Response.json({ error: "file not found" }, { status: 404 });
  const headers = fileMetaHeaders(item.value.filename, stat.size, stat.mtimeMs);
  return new Response(null, {
    headers: { ...headers, "content-length": String(stat.size) },
  });
}
app.on("HEAD", "/api/file/:id", fileHead);

app.get("/api/thumbnail/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return Response.json({ error: "invalid id" }, { status: 400 });
  const thumbnail = await thumbnails.get(id.value);
  if (!thumbnail) {
    return Response.json({ error: "thumbnail unavailable" }, { status: 404 });
  }
  const etag = `"${thumbnail.etag}"`;
  if (c.req.header("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: { etag } });
  }
  const file = await Deno.open(thumbnail.path, { read: true });
  return new Response(file.readable, {
    headers: {
      "content-type": thumbnail.contentType,
      "cache-control": "private, max-age=3600",
      etag,
    },
  });
});

app.get("/api/file/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return Response.json({ error: "invalid id" }, { status: 400 });
  const item = files.item(id.value);
  if (!item.ok) return Response.json({ error: "not found" }, { status: 404 });
  const stat = await (await files.store()).stat(item.value);
  if (!stat) return Response.json({ error: "file not found" }, { status: 404 });
  const total = stat.size;
  const meta = fileMetaHeaders(item.value.filename, total, stat.mtimeMs);
  const contentType = meta["content-type"];
  const range = c.req.header("range");
  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (match) {
      const rawStart = match[1] ?? "";
      const rawEnd = match[2] ?? "";
      let start = rawStart === "" ? null : parseInt(rawStart, 10);
      let end = rawEnd === "" ? null : parseInt(rawEnd, 10);
      if (start === null && end !== null) {
        start = Math.max(0, total - end);
        end = total - 1;
      } else {
        start = start ?? 0;
        end = end === null || end >= total ? total - 1 : end;
      }
      if (start >= 0 && end >= start && start < total) {
        const bytes = await (await files.store()).readRange(
          item.value,
          start,
          end,
        );
        if (!bytes) {
          return Response.json({ error: "file not found" }, { status: 404 });
        }
        return new Response(bytes, {
          status: 206,
          headers: {
            ...meta,
            "content-type": contentType,
            "content-length": String(bytes.length),
            "content-range": `bytes ${start}-${
              start + bytes.length - 1
            }/${total}`,
          },
        });
      }
      return new Response("Range Not Satisfiable", {
        status: 416,
        headers: { "content-range": `bytes */${total}` },
      });
    }
  }
  // Stream the file instead of buffering it: pdf.js opens every document
  // with a full GET before switching to ranges, then aborts it. Buffering
  // a 130MB file for an aborted response stalls the event loop and wastes
  // memory; streaming makes the abort nearly free.
  const stream = await (await files.store()).openStream(item.value);
  if (!stream) {
    return Response.json({ error: "file not found" }, { status: 404 });
  }
  return new Response(stream, {
    headers: {
      ...meta,
      "content-type": contentType,
      "content-length": String(total),
    },
  });
});

// Reading routes

app.get("/api/reading/progress", () => {
  return Response.json(db.getAllReadingProgress());
});

app.get("/api/reading/progress/:id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const progress = db.getReadingProgress(id.value);
  if (!progress) {
    return Response.json({
      item_id: id.value,
      status: "unread",
      progress_percent: 0,
      current_page: 0,
      total_pages: 0,
      started_at: null,
      finished_at: null,
      last_read_at: null,
      updated_at: new Date().toISOString(),
    });
  }
  return Response.json(progress);
});

app.post("/api/reading/progress/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const parsed = ReadingProgressUpdateSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) {
    return Response.json({ error: parsed.error.message }, { status: 400 });
  }
  return Response.json(reading.progress(id.value, parsed.data));
});

app.post("/api/reading/start/:id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const session = reading.start(id.value);
  return Response.json(session);
});

app.post("/api/reading/heartbeat/:id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  return Response.json(reading.heartbeat(id.value));
});

app.get("/api/reading/bookmarks/:id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  return Response.json(db.getBookmarks(id.value));
});

app.post("/api/reading/bookmarks/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const parsed = BookmarkSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: parsed.error.message }, { status: 400 });
  }
  return Response.json(
    db.addBookmark(
      id.value,
      parsed.data.location,
      parsed.data.label,
      parsed.data.percent,
    ),
  );
});

app.delete("/api/reading/bookmarks/:id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const location = c.req.query("location");
  if (!location) {
    return Response.json({ error: "location is required" }, { status: 400 });
  }
  return Response.json({ removed: db.removeBookmark(id.value, location) });
});

app.get("/api/reading/annotations/:id", (c) => {
  const id = parseId(c.req.param("id"));
  return id.ok ? Response.json(db.getAnnotations(id.value)) : respond(id);
});
app.post("/api/reading/annotations/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const parsed = AnnotationSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) {
    return Response.json({ error: parsed.error.message }, { status: 400 });
  }
  return Response.json(
    db.addAnnotation(
      id.value,
      parsed.data.cfi_range,
      parsed.data.text,
      parsed.data.note,
    ),
  );
});
app.delete("/api/reading/annotations/:id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const range = c.req.query("cfi_range");
  if (!range) {
    return Response.json({ error: "cfi_range is required" }, { status: 400 });
  }
  return Response.json({ removed: db.removeAnnotation(id.value, range) });
});

app.post("/api/reading/stop/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const session = db.getActiveSession(id.value);
  if (!session) {
    return Response.json({ error: "no active session" }, { status: 404 });
  }
  const body = await c.req.json().catch(() => ({ pages_read: 0 }));
  db.stopReadingSession(session.id, body.pages_read ?? 0);
  return Response.json({ status: "stopped" });
});

app.get("/api/reading/sessions/:id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  return Response.json(db.getReadingSessions(id.value, 20));
});

app.get("/api/reading/queue", () => {
  return Response.json(queue.list());
});

app.post("/api/reading/queue", async (c) => {
  const body = await c.req.json();
  queue.add(body);
  return Response.json(body);
});

app.delete("/api/reading/queue/:id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  queue.remove(id.value);
  return Response.json({ status: "removed" });
});

app.post("/api/reading/queue/reorder", async (c) => {
  const body = await c.req.json();
  queue.reorder(body.ids);
  return Response.json({ status: "reordered" });
});

app.get("/api/reading/dashboard", () => {
  return Response.json(db.getReadingDashboard());
});

app.post("/api/reading/finish/:id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const nextItemId = reading.finish(id.value);
  return Response.json({ status: "finished", next_item_id: nextItemId });
});

app.post("/api/reading/drop/:id", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  reading.drop(id.value);
  return Response.json({ status: "dropped" });
});

// Stub endpoints (Phase 5 integrations - not yet implemented)

app.post("/api/reading/sync-focusd", () => {
  return Response.json({ error: "FocusD integration not implemented" }, {
    status: 501,
  });
});

app.get("/api/reading/readest-status", () => {
  return Response.json({ enabled: false });
});

app.post("/api/reading/sync-readest", () => {
  return Response.json({ error: "Readest integration not implemented" }, {
    status: 501,
  });
});

app.post("/api/quit", async () => {
  // The desktop shell does not reliably exit when its window closes, so
  // offer an explicit quit: respond first, then terminate the process.
  // The single-instance pidfile is removed so the next launch starts clean.
  await application.shutdown("api/quit");
  setTimeout(async () => {
    try {
      await Deno.remove(pidFile);
    } catch { /* non-fatal */ }
    Deno.exit(0);
  }, 200);
  return Response.json({ status: "quitting" });
});

app.post("/api/scan", async (c) => {
  let dirs = configuredScanDirectories(db, defaultScanDirectories());
  let force = false;
  let metadataOnly = false;
  try {
    const body = await c.req.json();
    if (body.dirs) dirs = body.dirs;
    if (body.force) force = body.force;
    if (body.metadata_only) metadataOnly = true;
  } catch {
    // No body sent — use defaults
  }
  let total = 0;
  const result = await scanDirectory(
    db,
    dirs,
    (_current, t) => {
      total = t;
    },
    force,
    metadataOnly,
  );
  return match(result, {
    ok: ({ indexed, removed, moved }) =>
      Response.json({ indexed, removed, moved, total }),
    err: (e) =>
      Response.json(
        { error: e.message },
        { status: e.code === "NOT_FOUND" ? 404 : 500 },
      ),
  });
});

app.get("/api/items/:id/content-index", (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const item = library.item(id.value);
  if (!item.ok) return respond(item);
  return Response.json(library.contentIndexState(id.value));
});

app.post("/api/items/:id/content-index", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id.ok) return respond(id);
  const item = library.item(id.value);
  if (!item.ok) return respond(item);
  const body = await c.req.json().catch(() => ({}));
  const ocr = Boolean(
    body && typeof body === "object" && "ocr" in body && body.ocr,
  );
  const extracted = await extractDocumentContent(item.value, ocr);
  const saved = library.replaceDocumentContent(
    id.value,
    item.value.content_hash ?? "",
    extracted.status,
    extracted.chunks,
    extracted.error,
  );
  if (!saved.ok) return respond(saved);
  return Response.json({
    status: extracted.status,
    chunks: extracted.chunks.length,
    error: extracted.error ?? "",
  });
});

// Static file serving for frontend

const staticDir = join(
  dirname(fromFileUrl(import.meta.url)),
  "..",
  "..",
  "web",
  "static",
);
const webDevUrl = Deno.env.get("LIBRARY_WEB_DEV_URL")?.replace(/\/$/, "");

app.get("/*", async (c) => {
  const path = c.req.path;
  if (webDevUrl) {
    try {
      const upstream = await fetch(
        `${webDevUrl}${path}${
          c.req.url.includes("?") ? new URL(c.req.url).search : ""
        }`,
      );
      return new Response(upstream.body, {
        status: upstream.status,
        headers: upstream.headers,
      });
    } catch {
      return new Response("The Vite development server is unavailable.", {
        status: 503,
      });
    }
  }

  const filePath = join(staticDir, path === "/" ? "index.html" : path);
  try {
    const file = await Deno.readFile(filePath);
    const ext = filePath.split(".").pop() ?? "";
    const mimeTypes: Record<string, string> = {
      html: "text/html",
      css: "text/css",
      js: "application/javascript",
      mjs: "application/javascript",
      wasm: "application/wasm",
      json: "application/json",
      png: "image/png",
      jpg: "image/jpeg",
      svg: "image/svg+xml",
      ico: "image/x-icon",
      woff: "font/woff",
      woff2: "font/woff2",
    };
    return new Response(file, {
      headers: { "content-type": mimeTypes[ext] ?? "application/octet-stream" },
    });
  } catch {
    // SPA fallback - serve index.html for non-file routes
    try {
      const indexPath = join(staticDir, "index.html");
      const file = await Deno.readFile(indexPath);
      return new Response(file, { headers: { "content-type": "text/html" } });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  }
});

// Single-instance guard: closing the desktop window does not always stop
// the background server (upstream webview rough edge), so stale instances
// pile up — each running the code from when it was launched, which makes
// "relaunch to get the fix" silently open the old build. A new instance
// therefore terminates any predecessor before serving.
const pidDir = join(appCacheRoot(), "library");
const pidFile = join(pidDir, "library.pid");
application.setPidFile(pidFile);
const instanceStartedAt = performance.now();
try {
  await Deno.mkdir(pidDir, { recursive: true });
  const prev = parseInt((await Deno.readTextFile(pidFile)).trim(), 10);
  if (Number.isFinite(prev) && prev !== Deno.pid) {
    try {
      Deno.kill(prev, "SIGTERM");
      // The application shutdown path is synchronous apart from pid cleanup;
      // a short grace period avoids adding a full second to every stale-window
      // recovery while still allowing SQLite sessions to close cleanly.
      await new Promise((r) => setTimeout(r, 250));
      try {
        Deno.kill(prev, "SIGKILL");
      } catch { /* exited after TERM */ }
      console.log(`Terminated previous instance (pid ${prev})`);
    } catch { /* already gone */ }
  }
} catch { /* no pid file yet */ }
try {
  await Deno.writeTextFile(pidFile, String(Deno.pid));
} catch { /* non-fatal */ }
application.recordStage(
  "single_instance",
  performance.now() - instanceStartedAt,
);

const port = parseInt(Deno.args[0] ?? "3000");
const addr = Deno.env.get("DENO_SERVE_ADDRESS");
const actualPort = addr ? parseInt(addr.split(":").pop()!) : port;
console.log(`Library server running on http://localhost:${actualPort}`);
application.transition("HttpReady");
application.transition("Ready");
const server = Deno.serve({ port }, app.fetch);
application.recordStage("module_to_http", performance.now() - moduleStartedAt);
moduleReadyElapsedMs = Math.round((performance.now() - moduleStartedAt) * 100) /
  100;
application.transition("Running");

// Desktop installs accumulate ~400MB per version and nothing pruned
// them; clean up old builds in the background (keeps current + running
// + newest backup) so launches stay fast and disks stay sane.
void pruneOldVersions().then((result) => {
  if (result.removed.length > 0) {
    console.info(
      JSON.stringify({ event: "versions.pruned", removed: result.removed }),
    );
  }
}).catch(() => {});

// The CEF backend leaks /tmp/laufey_cef_<pid> on every launch and never
// removes it (see versions.ts); sweep dirs left by dead instances so
// they don't accumulate as RAM on tmpfs /tmp.
void pruneStaleCefDirs().then((result) => {
  if (result.removed.length > 0) {
    console.info(
      JSON.stringify({ event: "cef_dirs.pruned", removed: result.removed }),
    );
  }
}).catch(() => {});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  Deno.addSignalListener(signal, () => {
    void application.shutdown(signal).finally(() => server.shutdown());
  });
}

// Close the desktop app when the window is closed (SUPER+W, titlebar X, etc.)
// The Deno 2.9.6 desktop runtime cannot complete a native close request on its
// own (denoland/deno#36715: laufey 0.7.0 defers the close and the CEF backend
// never finishes it), so the shell event is only a notification — this side
// must exit the process. The first BrowserWindow constructed adopts the
// shell's initial window; its "close" event is that close request.
interface DesktopRuntime {
  BrowserWindow?: new () => {
    windowId: number;
    addEventListener(type: "close", listener: () => void): void;
  };
}
const desktop = Deno as unknown as DesktopRuntime;
if (typeof desktop.BrowserWindow === "function") {
  const win = new desktop.BrowserWindow();
  // Adopting the window also makes us its close-requested handler, so the
  // runtime routes SUPER+W / titlebar-X here; exiting the process closes it.
  win.addEventListener("close", () => {
    void application.shutdown("window-close");
    setTimeout(() => {
      try {
        Deno.remove(pidFile);
      } catch { /* non-fatal */ }
      Deno.exit(0);
    }, 200);
  });
}
