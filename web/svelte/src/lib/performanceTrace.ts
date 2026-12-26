export type PerformanceTrace = {
  id: number;
  kind: "request" | "navigation" | "stage" | "long-task" | "long-frame" | "paint" | "interaction";
  name: string;
  duration: number;
  at: number;
  journey?: "startup" | "epub" | "pdf";
  status?: number;
  serverDuration?: number;
  bytes?: number;
};

const maximumEntries = 120;
let nextId = 1;
let entries: PerformanceTrace[] = [];
let observing = false;
let bridgeEnabled = false;
let bridgeTimer: ReturnType<typeof setTimeout> | null = null;
let bridgedEntryId = 0;
// Capture starts at client boot so startup and first-render timings are never missed.
let recording = true;
const listeners = new Set<(entries: PerformanceTrace[]) => void>();

function flushPerformanceBridge() {
  bridgeTimer = null;
  if (!bridgeEnabled) return;
  const next = entries.filter((entry) => entry.id > bridgedEntryId);
  if (!next.length) return;
  bridgedEntryId = next.at(-1)?.id ?? bridgedEntryId;
  void fetch("/api/diagnostics/performance", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entries: next }),
    keepalive: true,
  }).catch(() => {});
}

/** Test-only bridge; disabled unless the local runtime explicitly enables it. */
export function configurePerformanceTraceBridge(enabled: boolean) {
  bridgeEnabled = enabled;
  if (enabled) recording = true;
  if (enabled) flushPerformanceBridge();
}
export function isPerformanceRecording() { return recording; }
export function setPerformanceRecording(enabled: boolean) {
  recording = enabled;
  if (enabled) { clearPerformanceTrace(); startPerformanceObservers(); }
}

function notify() {
  const snapshot = entries.slice();
  listeners.forEach((listener) => listener(snapshot));
}

export function subscribePerformanceTrace(listener: (entries: PerformanceTrace[]) => void) {
  listeners.add(listener);
  listener(entries.slice());
  return () => listeners.delete(listener);
}

export function clearPerformanceTrace() {
  entries = [];
  notify();
}

export function recordPerformanceTrace(entry: Omit<PerformanceTrace, "id" | "at">) {
  if (!recording) return;
  entries = [...entries, { ...entry, id: nextId++, at: Date.now() }].slice(-maximumEntries);
  notify();
  if (bridgeEnabled && bridgeTimer === null) bridgeTimer = setTimeout(flushPerformanceBridge, 50);
}

/** Records cumulative milestones for a single user-visible journey. */
export function startPerformanceJourney(journey: NonNullable<PerformanceTrace["journey"]>) {
  const started = globalThis.performance?.now?.() ?? Date.now();
  const recorded = new Set<string>();
  return {
    stage(name: string) {
      if (recorded.has(name)) return;
      recorded.add(name);
      recordPerformanceTrace({
        kind: "stage",
        journey,
        name: `${journey} · ${name}`,
        duration: (globalThis.performance?.now?.() ?? Date.now()) - started,
      });
    },
  };
}

export function markPerformanceWorkflow(name: string) {
  recordPerformanceTrace({ kind: "stage", name: `workflow · ${name}`, duration: 0 });
}

function serverDuration(response: Response): number | undefined {
  const match = response.headers.get("server-timing")?.match(/runtime;dur=([0-9.]+)/);
  return match ? Number(match[1]) : undefined;
}

/** Removes query values and numeric identifiers before traces leave transport code. */
export function performanceRequestName(path: string, method = "GET") {
  const pathname = path.split("?")[0] ?? path;
  return `${method.toUpperCase()} ${pathname.replace(/\/\d+(?=\/|$)/g, "/:id")}`;
}

export async function traceRequest<T>(path: string, method: string, run: () => Promise<T>): Promise<T> {
  const started = globalThis.performance?.now?.() ?? Date.now();
  try {
    const response = await run();
    recordPerformanceTrace({
      kind: "request",
      name: performanceRequestName(path, method),
      duration: (globalThis.performance?.now?.() ?? Date.now()) - started,
      status: response instanceof Response ? response.status : undefined,
      serverDuration: response instanceof Response ? serverDuration(response) : undefined,
    });
    return response;
  } catch (error) {
    recordPerformanceTrace({
      kind: "request",
      name: performanceRequestName(path, method),
      duration: (globalThis.performance?.now?.() ?? Date.now()) - started,
      status: 0,
    });
    throw error;
  }
}

let navigationStartedAt: number | null = null;
export function startNavigationTrace() {
  navigationStartedAt = globalThis.performance?.now?.() ?? Date.now();
}
export function finishNavigationTrace(pathname: string) {
  if (navigationStartedAt === null) return;
  recordPerformanceTrace({
    kind: "navigation",
    name: pathname,
    duration: (globalThis.performance?.now?.() ?? Date.now()) - navigationStartedAt,
  });
  navigationStartedAt = null;
}

export function startPerformanceObservers() {
  if (observing || typeof PerformanceObserver === "undefined") return;
  observing = true;
  // Paint + interaction timing: first paint / FCP / LCP (render times are
  // startTime, not duration) and slow input events (INP candidates).
  for (const type of ["paint", "largest-contentful-paint"]) {
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          recordPerformanceTrace({ kind: "paint", name: `paint · ${entry.name}`, duration: entry.startTime });
        }
      }).observe({ type, buffered: true } as PerformanceObserverInit);
    } catch { /* older embedded webviews may not expose each observer type */ }
  }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        recordPerformanceTrace({ kind: "interaction", name: `interaction · ${entry.name}`, duration: entry.duration });
      }
    }).observe({ type: "event", durationThreshold: 40, buffered: true } as PerformanceObserverInit);
  } catch { /* event timing unavailable in this webview */ }
  for (const [type, kind] of [["longtask", "long-task"], ["long-animation-frame", "long-frame"]] as const) {
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          // Long-animation-frame durations inflate while the tab is hidden
          // (rAF throttling, laptop sleep) and say nothing about real jank.
          if (kind === "long-frame" && document.hidden) continue;
          recordPerformanceTrace({ kind, name: type, duration: entry.duration });
        }
      }).observe({ type, buffered: true } as PerformanceObserverInit);
    } catch {
      // Older embedded webviews may not expose each observer type.
    }
  }
}
