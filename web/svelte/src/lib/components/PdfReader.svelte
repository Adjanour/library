<script lang="ts">
    import { onMount, onDestroy, tick, untrack } from "svelte";
    import ReaderWorkspace from "$lib/components/ReaderWorkspace.svelte";
    import { api } from "$lib/api";
    import { invalidate } from "$lib/queryInvalidation";
    import { queryClient } from "$lib/queryClient";
    import { runtimeQueries } from "$lib/runtimeQueries";
    import { startPerformanceJourney, recordPerformanceTrace, markPerformanceWorkflow } from "$lib/performanceTrace";
    import { DEFAULT_READER_PREFERENCES, loadReaderPreferences } from "$lib/readerPreferences";
    import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
    import { warmPdfEngine } from "$lib/pdfWarm";

    let {
        item,
        onClose,
        onReady,
        onProgress,
    }: {
        item: { id: number; title: string; filename: string };
        onClose: () => void;
        onReady?: (totalPages: number) => void;
        onProgress?: (currentPage: number, totalPages: number) => void;
    } = $props();

    let container: HTMLDivElement | null = null;
    let viewerEl: HTMLDivElement | null = null;

    let loading = $state(true);
    let error = $state("");
    let totalPages = $state(0);
    let currentPage = $state(1);
    let defaultScale = $state(DEFAULT_READER_PREFERENCES.pdfZoom);
    let scalePct = $state(DEFAULT_READER_PREFERENCES.pdfZoom);
    let zoomMode = $state("");
    // The fit mode the user explicitly chose (page-width/page-fit), kept
    // across outline/link navigation whose destinations carry their own
    // zoom — pdf.js would otherwise reset the view to the destination zoom.
    let userZoomMode = "";
    function preserveZoomMode() {
        if (userZoomMode && pdfViewer) pdfViewer.currentScaleValue = userZoomMode;
    }
    let searchInput = $state<HTMLInputElement>();
    let searchButton = $state<HTMLButtonElement>();
    let showSearch = $state(false);
    let searchQuery = $state("");
    let matchCurrent = $state(0);
    let matchTotal = $state(0);
    let noMatches = $state(false);
    let panel = $state<"contents" | "bookmarks" | null>(null);
    const panelId = $props.id();
    let panelTitle = $derived(panel === "bookmarks" ? "Bookmarks" : "Contents");
    let contentsButton = $state<HTMLButtonElement>();
    let panelCloseButton = $state<HTMLButtonElement>();
    function readPanelPinned() {
        try { return localStorage.getItem("library:panel-pinned") === "1"; } catch { return false; }
    }
    let panelPinned = $state(readPanelPinned());
    function togglePanelPin() {
        panelPinned = !panelPinned;
        try { localStorage.setItem("library:panel-pinned", panelPinned ? "1" : "0"); } catch {}
    }
    let outline = $state<{ title: string; dest: any; depth: number }[]>([]);
    let bookmarks = $state<{ id: number; location: string; label: string; percent: number }[]>([]);
    let pdfInvert = $state(false);
    $effect(() => {
        let stored = false;
        try { stored = localStorage.getItem(`library:pdf-invert:${item.id}`) === '1'; } catch {}
        untrack(() => { pdfInvert = stored; });
        applyInvert();
    });
    const portalCache = new Map<number, string>();
    let portal = $state<{ x: number; y: number; page: number; url: string } | null>(null);
    let portalTimer: ReturnType<typeof setTimeout> | undefined;
    function applyInvert() {
        if (viewerEl) viewerEl.style.filter = pdfInvert ? 'invert(0.92) hue-rotate(180deg)' : '';
    }
    function toggleInvert() {
        pdfInvert = !pdfInvert;
        try { localStorage.setItem(`library:pdf-invert:${item.id}`, pdfInvert ? '1' : '0'); } catch {}
        applyInvert();
    }
    function schedulePortalHide() {
        if (portalTimer) clearTimeout(portalTimer);
        portalTimer = setTimeout(() => { portal = null; }, 180);
    }
    // Internal links in most PDFs are named destinations (#fn-1,
    // #chapter.3, ...), not #page=N hrefs. pdf.js drops destinations
    // whose page reference is null (common in hyperref PDFs), so the
    // catalog lookup often misses: fall back to suffixed-name prefix
    // matches in the destination map, then to outline headings whose
    // leading number matches the destination name (subsection.1.2.1
    // -> the "1.2.1 ..." outline entry).
    let destMapPromise: Promise<Record<string, any> | null> | null = null;
    const destPageCache = new Map<string, number | null>();
    async function destToPage(dest: any): Promise<number | null> {
        if (!pdfDoc || !dest) return null;
        if (typeof dest === 'string') return resolveNamedDestination(dest);
        if (!Array.isArray(dest)) return null;
        const ref = dest[0];
        if (typeof ref === 'number') return ref + 1;
        if (ref && typeof ref === 'object') {
            const cached = pdfDoc.cachedPageNumber?.(ref);
            if (cached) return cached;
            try { return (await pdfDoc.getPageIndex(ref)) + 1; } catch { return null; }
        }
        return null;
    }
    const resolvingDests = new Set<string>();
    async function resolveNamedDestination(name: string): Promise<number | null> {
        if (!pdfDoc) return null;
        if (destPageCache.has(name)) return destPageCache.get(name) ?? null;
        if (resolvingDests.has(name)) return null;
        resolvingDests.add(name);
        let result: number | null = null;
        try { result = await resolveNamedDestinationUncached(name); }
        finally { resolvingDests.delete(name); }
        destPageCache.set(name, result);
        return result;
    }
    async function resolveNamedDestinationUncached(name: string): Promise<number | null> {
        destMapPromise ??= pdfDoc.getDestinations().catch(() => null);
        const map = await destMapPromise;
        const direct = map?.[name] ?? (pdfDoc.getDestination ? await pdfDoc.getDestination(name).catch(() => null) : null);
        const directPage = await destToPage(direct);
        if (directPage) return directPage;
        if (map) {
            // Suffixed variants (subsection.21.4.2.0k for subsection.21.4.2):
            // every variant anchors on the same page as the plain name.
            const base = name.replace(/\.[A-Za-z0-9]{2}$/, '');
            for (const candidate of [name, base]) {
                const key = Object.keys(map).find((k) => k.startsWith(`${candidate}.`));
                if (key) {
                    const page = await destToPage(map[key]);
                    if (page) return page;
                }
            }
        }
        // Outline fallback: match the dotted number in the name against
        // heading titles ("1.2.1 What Is an Operating System?").
        const numMatch = /^(?:chapter|section|subsection|subsubsection|paragraph|subparagraph|part|appendix)\.(\d+(?:\.\d+)*)/.exec(name);
        if (numMatch) {
            if (outline.length === 0) {
                try { outline = flattenOutline(await pdfDoc.getOutline(), 0, []); } catch {}
            }
            const num = numMatch[1];
            const entry = outline.find((o) => {
                const title = o.title.trim();
                return title.startsWith(`${num} `) || title.startsWith(`${num} `) || title === num ||
                    new RegExp(`^Chapter\\s+${num.replaceAll('.', '\\.')}\\b`, 'i').test(title);
            });
            if (entry) {
                const page = await destToPage(entry.dest);
                if (page) return page;
            }
        }
        return null;
    }

    // Geometric hit-test: glyphs under the cursor belong to the text
    // layer, a sibling of the annotation <a> elements, so closest('a')
    // misses whenever a text span wins the hit test. Test the point
    // against anchor rects in the hovered page instead, with a small
    // tolerance, and report the specific line rect under the cursor.
    function findAnchorAt(clientX: number, clientY: number, target: Element | null): { anchor: HTMLAnchorElement; rect: DOMRect } | null {
        const direct = target?.closest?.('a') as HTMLAnchorElement | null;
        const scope = (direct ?? target?.closest?.('.page') ?? viewerEl) as Element | null;
        if (!scope) return null;
        const anchors = direct ? [direct] : [...scope.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
        for (const anchor of anchors) {
            const rects = anchor.getClientRects();
            for (const rect of rects) {
                if (clientX >= rect.left - 3 && clientX <= rect.right + 3 && clientY >= rect.top - 3 && clientY <= rect.bottom + 3) {
                    return { anchor, rect };
                }
            }
            if (rects.length === 0) {
                const rect = anchor.getBoundingClientRect();
                if (clientX >= rect.left - 3 && clientX <= rect.right + 3 && clientY >= rect.top - 3 && clientY <= rect.bottom + 3) {
                    return { anchor, rect };
                }
            }
        }
        return null;
    }

    let portalAnchor: HTMLAnchorElement | null = null;
    async function onPortalHover(event: MouseEvent) {
        if (!pdfDoc || loading) return;
        const hit = findAnchorAt(event.clientX, event.clientY, event.target as Element | null);
        if (!hit) { portalAnchor = null; schedulePortalHide(); return; }
        const href = hit.anchor.getAttribute('href') || '';
        if (!href.startsWith('#')) { portalAnchor = null; schedulePortalHide(); return; }
        let targetPage: number | null = null;
        const pageMatch = /#page=(\d+)/.exec(href);
        if (pageMatch) targetPage = parseInt(pageMatch[1], 10);
        else {
            try { targetPage = await resolveNamedDestination(decodeURIComponent(href.slice(1))); }
            catch { targetPage = null; }
        }
        if (!targetPage || targetPage === currentPage) { portalAnchor = hit.anchor; schedulePortalHide(); return; }
        if (portalTimer) clearTimeout(portalTimer);
        portalAnchor = hit.anchor;
        // Anchor below the line actually hovered (not the multi-line
        // union rect, not the cursor), flipping above when space runs out.
        const PORTAL_W = 240, PORTAL_H = 330;
        const x = Math.max(8, Math.min(hit.rect.left, window.innerWidth - PORTAL_W - 8));
        let y = hit.rect.bottom + 10;
        if (y + PORTAL_H > window.innerHeight - 8) y = Math.max(8, hit.rect.top - PORTAL_H - 10);
        const samePage = portal?.page === targetPage;
        portal = { x, y, page: targetPage, url: portalCache.get(targetPage) ?? (samePage ? portal?.url ?? '' : '') };
        if (!portalCache.has(targetPage)) {
            try {
                const target = await pdfDoc.getPage(targetPage);
                const viewport = target.getViewport({ scale: 0.5 });
                const canvas = document.createElement('canvas');
                canvas.width = Math.ceil(viewport.width);
                canvas.height = Math.ceil(viewport.height);
                await target.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
                const url = canvas.toDataURL('image/png');
                portalCache.set(targetPage, url);
                if (portal?.page === targetPage && portalAnchor === hit.anchor) portal = { ...portal, url };
            } catch {}
        }
    }
    let chromeHidden = $state(false);
    let chromeTimer: ReturnType<typeof setTimeout> | undefined;
    function wakeChrome() {
        chromeHidden = false;
        if (chromeTimer) clearTimeout(chromeTimer);
        chromeTimer = setTimeout(() => {
            if (!panel && !showSearch) chromeHidden = true;
        }, 2600);
    }
    function onReaderPointerMove(event: PointerEvent) {
        if (event.pointerType === "mouse") wakeChrome();
    }

    let mounted = true;
    // pdf.js sizes canvas backing stores from window.devicePixelRatio.
    // Embedded webviews on fractional-scaled displays can under-report
    // it, leaving canvases rasterized small and upscaled blurry by the
    // compositor. Floor the reported ratio at 2 while a PDF is open
    // (restored on destroy); on honest HiDPI displays this is a no-op.
    let restoreDpr: (() => void) | null = null;
    function floorDevicePixelRatio() {
        try {
            const reported = window.devicePixelRatio || 1;
            if (reported >= 2) return;
            Object.defineProperty(window, 'devicePixelRatio', {
                configurable: true,
                get: () => 2,
            });
            restoreDpr = () => { delete (window as any).devicePixelRatio; };
        } catch { /* read-only in some webviews: native rendering stands */ }
    }
    let pdfjs: any = null;
    let viewerMod: any = null;
    let pdfViewer: any = null;
    let eventBus: any = null;
    let linkService: any = null;
    let findController: any = null;
    let pdfDoc: any = null;
    let loadingTask: any = null;
    let progressTimer: ReturnType<typeof setTimeout> | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let searchDebounce: ReturnType<typeof setTimeout> | null = null;

    function createRangeTransport(BaseTransport: any, fileUrl: string, length: number, initialData: Uint8Array) {
        const Transport = class extends BaseTransport {
            _tUrl = fileUrl;
            _tCtrl = new AbortController();
            constructor() {
                super(length, initialData);
            }
            async requestDataRange(begin: number, end: number) {
                const started = performance.now();
                const res = await fetch(this._tUrl, {
                    headers: { Range: `bytes=${begin}-${end - 1}` },
                    signal: this._tCtrl.signal,
                });
                if (res.status !== 206) throw new Error(`Range request failed: HTTP ${res.status}`);
                const data = new Uint8Array(await res.arrayBuffer());
                recordPerformanceTrace({ kind: "stage", journey: "pdf", name: "pdf · range transfer", duration: performance.now() - started, bytes: data.byteLength });
                this.onDataRange(begin, data);
            }
            abort() {
                try { this._tCtrl.abort(); } catch {}
                super.abort();
            }
        };
        return new Transport();
    }

    function syncProgress() {
        progressTimer = null;
        const percent = totalPages > 0 ? Math.round((currentPage / totalPages) * 100) : 0;
        if (mounted) onProgress?.(currentPage, totalPages);
        api.updateProgress(item.id, {
            current_page: currentPage,
            total_pages: totalPages,
            progress_percent: percent,
            location: `pdf-page:${currentPage}`,
        })
            .then(() => invalidate.reading(item.id))
            .catch(() => {});
    }

    function queueProgressSync() {
        try {
            localStorage.setItem(`library:pdf-page:${item.id}`, String(currentPage));
        } catch {}
        if (progressTimer) clearTimeout(progressTimer);
        progressTimer = setTimeout(syncProgress, 500);
    }

    function goToPage(n: number) {
        if (!pdfViewer || totalPages === 0) return;
        pdfViewer.currentPageNumber = Math.max(1, Math.min(totalPages, Math.trunc(n)));
        preserveZoomMode();
    }
    function nextPage() {
        goToPage(currentPage + 1);
    }
    function prevPage() {
        goToPage(currentPage - 1);
    }
    function zoomIn() {
        if (!pdfViewer) return;
        userZoomMode = "";
        const next = Math.min(400, Math.round(pdfViewer.currentScale * 100 + 10));
        pdfViewer.currentScaleValue = next / 100;
    }
    function zoomOut() {
        if (!pdfViewer) return;
        userZoomMode = "";
        const next = Math.max(25, Math.round(pdfViewer.currentScale * 100 - 10));
        pdfViewer.currentScaleValue = next / 100;
    }
    function fitWidth() {
        if (!pdfViewer) return;
        userZoomMode = "page-width";
        pdfViewer.currentScaleValue = "page-width";
    }
    function fitPage() {
        if (!pdfViewer) return;
        userZoomMode = "page-fit";
        pdfViewer.currentScaleValue = "page-fit";
    }
    function resetZoom() {
        if (!pdfViewer) return;
        userZoomMode = "";
        pdfViewer.currentScaleValue = defaultScale / 100;
    }
    const bookmarkLocation = () => `pdf-page:${currentPage}`;
    const bookmarked = () => bookmarks.some((bookmark) => bookmark.location === bookmarkLocation());
    async function toggleBookmark() {
        const location = bookmarkLocation();
        if (bookmarked()) {
            await api.removeBookmark(item.id, location);
            bookmarks = bookmarks.filter((bookmark) => bookmark.location !== location);
            return;
        }
        const percent = totalPages ? Math.round((currentPage / totalPages) * 100) : 0;
        const saved = await api.addBookmark(item.id, { location, label: `Page ${currentPage}`, percent });
        bookmarks = [{ id: saved.id, location: saved.location, label: saved.label, percent: saved.percent }, ...bookmarks];
    }
    async function removeBookmark(location: string) {
        await api.removeBookmark(item.id, location);
        bookmarks = bookmarks.filter((bookmark) => bookmark.location !== location);
    }
    async function openBookmark(location: string) {
        const page = Number(location.match(/^pdf-page:(\d+)$/)?.[1]);
        if (!panelPinned) await closePanel();
        if (page) goToPage(page);
    }

    function runSearch() {
        if (!eventBus) return;
        if (!searchQuery.trim()) {
            matchCurrent = 0;
            matchTotal = 0;
            noMatches = false;
            eventBus.dispatch("findbarclose", {});
            return;
        }
        // pdf.js v5 drives find via the event bus (PDFFindController has no
        // executeCommand method): type "" starts a search, "again" repeats it.
        eventBus.dispatch("find", {
            type: "",
            query: searchQuery.trim(),
            caseSensitive: false,
            entireWord: false,
            highlightAll: true,
            findPrevious: false,
        });
    }
    function findNext() {
        eventBus?.dispatch("find", {
            type: "again",
            query: searchQuery.trim(),
            caseSensitive: false,
            entireWord: false,
            highlightAll: true,
            findPrevious: false,
        });
    }
    function findPrev() {
        eventBus?.dispatch("find", {
            type: "again",
            query: searchQuery.trim(),
            caseSensitive: false,
            entireWord: false,
            highlightAll: true,
            findPrevious: true,
        });
    }
    function onSearchInput() {
        matchCurrent = 0;
        matchTotal = 0;
        noMatches = false;
        if (searchDebounce) clearTimeout(searchDebounce);
        searchDebounce = setTimeout(runSearch, 300);
    }

    function flattenOutline(entries: any[], depth: number, out: { title: string; dest: any; depth: number }[]) {
        for (const entry of entries || []) {
            out.push({
                title: String(entry?.title || "Untitled section").trim() || "Untitled section",
                dest: entry?.dest ?? null,
                depth,
            });
            if (entry?.items?.length) flattenOutline(entry.items, depth + 1, out);
        }
        return out;
    }

    async function goToOutlineEntry(dest: any) {
        if (!dest || !linkService) return;
        try {
            if (!panelPinned) await closePanel();
            await linkService.goToDestination(dest);
            preserveZoomMode();
        } catch {}
    }

    async function closePanel() {
        const wasContents = panel === "contents";
        panel = null;
        await tick();
        if (wasContents) contentsButton?.focus({ preventScroll: true });
    }

    async function togglePanel(next: "contents" | "bookmarks") {
        if (panel === next) {
            await closePanel();
            return;
        }
        panel = next;
        if (next === "contents") {
            await tick();
            panelCloseButton?.focus();
        }
    }

    async function toggleSearch() {
        showSearch = !showSearch;
        if (showSearch) {
            await tick();
            searchInput?.focus();
            runSearch();
        } else {
            if (searchDebounce) clearTimeout(searchDebounce);
            eventBus?.dispatch("findbarclose", {});
            searchButton?.focus();
        }
    }

    function onKey(e: KeyboardEvent) {
        if (e.defaultPrevented || e.isComposing) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
            e.preventDefault();
            if (!loading && !error) void toggleSearch();
            return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === "Escape") {
            e.preventDefault();
            if (showSearch) void toggleSearch();
            else if (panel) void closePanel();
            else onClose();
            return;
        }
        if (loading || error || (e.target as Element | null)?.closest?.("input, select, textarea, [contenteditable]")) return;
        switch (e.key.toLowerCase()) {
            case "arrowright":
            case "pagedown": e.preventDefault(); nextPage(); break;
            case "arrowleft":
            case "pageup": e.preventDefault(); prevPage(); break;
            case " ":
                if ((e.target as Element | null)?.closest?.("button, a")) return;
                e.preventDefault(); nextPage(); break;
            case "home": e.preventDefault(); goToPage(1); break;
            case "end": e.preventDefault(); goToPage(totalPages || 1); break;
            case "+":
            case "=": e.preventDefault(); zoomIn(); break;
            case "-": e.preventDefault(); zoomOut(); break;
            case "0": e.preventDefault(); resetZoom(); break;
            case "b": if (!e.repeat) void toggleBookmark(); break;
            case "t": if (!e.repeat) togglePanel("contents"); break;
        }
    }

    onMount(async () => {
        markPerformanceWorkflow("PDF open");
        const profile = startPerformanceJourney("pdf");
        profile.stage("mounted");
        window.addEventListener("keydown", onKey);
        floorDevicePixelRatio();
        const readerState = Promise.all([
            api.bookmarks(item.id).catch(() => []),
            api.settings().catch(() => null),
            queryClient.fetchQuery(runtimeQueries.readingProgress(item.id)).catch(() => null),
        ]);
        try {
            const { pdfjs: pdfjsLib, viewer: viewerLib } = await warmPdfEngine();
            profile.stage("PDF engine ready");
            const [savedBookmarks, appSettings, savedProgress] = await readerState;
            if (!mounted || !container || !viewerEl) return;
            bookmarks = savedBookmarks;
            defaultScale = appSettings?.reading_preferences?.pdfZoom ?? loadReaderPreferences().pdfZoom;
            scalePct = defaultScale;
            profile.stage("reader state ready");
            pdfjs = pdfjsLib;
            viewerMod = viewerLib;
            pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

            eventBus = new viewerMod.EventBus();
            linkService = new viewerMod.PDFLinkService({
                eventBus,
                externalLinkTarget: 2,
                externalLinkRel: "noopener",
                // Keep the reader's current zoom across outline/link jumps;
                // destinations carry their own zoom (often 100% or Fit)
                // which otherwise discards the user's fit-width choice.
                ignoreDestinationZoom: true,
            });
            findController = new viewerMod.PDFFindController({ eventBus, linkService });

            let pendingStartPage = 1;

            pdfViewer = new viewerMod.PDFViewer({
                container,
                viewer: viewerEl,
                eventBus,
                linkService,
                findController,
                annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS,
            });
            linkService.setViewer(pdfViewer);
            resizeObserver = new ResizeObserver(() => {
                if (!loading && (userZoomMode === "page-width" || userZoomMode === "page-fit")) {
                    pdfViewer.currentScaleValue = userZoomMode;
                }
            });
            resizeObserver.observe(container);
            findController.onIsPageVisible = (pageNumber: number) =>
                pdfViewer._getVisiblePages().ids.has(pageNumber);

            eventBus.on("pagesinit", () => {
                if (!mounted) return;
                resetZoom();
                // Pages are only navigable after init; seeking earlier is
                // rejected by PDFViewer, so restore the position here.
                if (pendingStartPage > 1 && pendingStartPage <= pdfViewer.pagesCount) {
                    pdfViewer.currentPageNumber = pendingStartPage;
                }
                loading = false;
                wakeChrome();
                applyInvert();
                onReady?.(totalPages);
                queueProgressSync();
                profile.stage("pages initialized");
            });
            eventBus.on("pagechanging", (e: { pageNumber?: number }) => {
                if (!mounted || typeof e?.pageNumber !== "number") return;
                currentPage = e.pageNumber;
                queueProgressSync();
            });
            let firstPageRendered = false;
            eventBus.on("pagerendered", (e: { cssTransform?: boolean; error?: unknown }) => {
                if (!mounted || firstPageRendered || e.cssTransform || e.error) return;
                firstPageRendered = true;
                profile.stage("first page frame ready");
            });
            eventBus.on("scalechanging", (e: { scale?: number; presetValue?: string }) => {
                if (!mounted || typeof e?.scale !== "number") return;
                scalePct = Math.round(e.scale * 100);
                if (e.presetValue) userZoomMode = e.presetValue;
                zoomMode = e.presetValue ?? "";
            });
            const onMatches = (e: { matchesCount?: { current?: number; total?: number } }) => {
                if (!mounted) return;
                matchCurrent = e?.matchesCount?.current ?? 0;
                matchTotal = e?.matchesCount?.total ?? 0;
            };
            eventBus.on("updatefindmatchescount", onMatches);
            eventBus.on("updatefindcontrolstate", (e: { state: number; rawQuery?: string; matchesCount?: { current?: number; total?: number } }) => {
                if (!mounted || e.rawQuery !== searchQuery.trim()) return;
                onMatches(e);
                noMatches = e.state === viewerMod.FindState.NOT_FOUND;
            });

            // Restore position: localStorage is a fast cache, then durable
            // SQLite progress provides the cross-origin fallback.
            let startPage = 0;
            try {
                const saved = parseInt(localStorage.getItem(`library:pdf-page:${item.id}`) || "", 10);
                if (Number.isFinite(saved) && saved > 0) startPage = saved;
            } catch {}
            try {
                const durablePage = Number(savedProgress?.location?.match(/^pdf-page:(\d+)$/)?.[1] || 0);
                const savedPage = savedProgress?.current_page ?? 0;
                if (startPage === 0 && durablePage > 0) startPage = durablePage;
                if (startPage === 0 && savedPage > 0) startPage = savedPage;
            } catch {}
            profile.stage("position restored");

            const fileUrl = `/api/file/${item.id}`;
            // Open through a custom range transport: pdf.js otherwise starts
            // every document with a full GET (to probe range support) that
            // races the range requests and, on large files, downloads tens of
            // MB before first paint. Only the bytes the worker asks for are
            // fetched instead.
            let transport: any = null;
            try {
                // Single probe: the Content-Range of the first chunk reveals
                // the total length, so no separate HEAD round-trip is needed.
                const first = await fetch(fileUrl, { headers: { Range: "bytes=0-131071" } });
                const total = /\/(\d+)\s*$/.exec(first.headers.get("content-range") || "");
                const length = total ? parseInt(total[1], 10) : NaN;
                if (first.status === 206 && Number.isFinite(length) && length > 0) {
                    const initialData = new Uint8Array(await first.arrayBuffer());
                    transport = createRangeTransport(pdfjs.PDFDataRangeTransport, fileUrl, length, initialData);
                }
            } catch {
                transport = null;
            }
            profile.stage("initial range ready");
            if (!mounted) return;
            const docParams = {
                // Large blocks: the worker rounds its range requests to this
                // granularity, so a big file opens in a handful of round-trips
                // (pdf.js defaults to 64KB, i.e. hundreds of requests).
                rangeChunkSize: 64 * 1024 * 1024,
                // No background full-file crawl; pages load on demand.
                disableAutoFetch: true,
                withCredentials: false,
            };
            loadingTask = transport
                ? pdfjs.getDocument({ ...docParams, range: transport })
                : pdfjs.getDocument({
                      ...docParams,
                      url: fileUrl,
                      disableStream: true,
                  });
            pdfDoc = await loadingTask.promise;
            profile.stage("document parsed");
            if (!mounted) return;
            totalPages = pdfDoc.numPages;
            pendingStartPage = startPage > 1 && startPage <= totalPages ? startPage : 1;
            pdfViewer.setDocument(pdfDoc);
            linkService.setDocument(pdfDoc, null);
            findController.setDocument(pdfDoc);
            void pdfDoc.getOutline()
                .then((entries: any[]) => { outline = flattenOutline(entries, 0, []); profile.stage("outline ready"); })
                .catch(() => { outline = []; });
        } catch (e) {
            if (!mounted) return;
            loading = false;
            error = e instanceof Error ? e.message : "Unable to load this PDF.";
        }
    });

    onDestroy(() => {
        mounted = false;
        if (chromeTimer) clearTimeout(chromeTimer);
        if (portalTimer) clearTimeout(portalTimer);
        restoreDpr?.();
        window.removeEventListener("keydown", onKey);
        resizeObserver?.disconnect();
        if (progressTimer) {
            clearTimeout(progressTimer);
            syncProgress();
        }
        if (searchDebounce) clearTimeout(searchDebounce);
        try {
            pdfViewer?.setDocument(null);
            linkService?.setDocument(null);
        } catch {}
        try {
            pdfDoc?.destroy();
        } catch {}
        try {
            loadingTask?.destroy();
        } catch {}
        pdfViewer?.cleanup?.();
    });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -- pointer movement only wakes the chrome; it activates nothing -->
<div class="flex flex-col h-full min-h-0 bg-surface-0" onpointermove={onReaderPointerMove} onfocusin={wakeChrome} onmousemove={onPortalHover} onmouseleave={schedulePortalHide}>
    <!-- PDF toolbar -->
    <div class="pdf-controls flex flex-wrap items-center gap-1.5 px-3 py-1.5 border-b border-border bg-surface-1 shrink-0 text-xs transition-opacity duration-200" class:opacity-0={chromeHidden && !panel && !showSearch} class:pointer-events-none={chromeHidden && !panel && !showSearch}>
        <button
            class="p-1.5 rounded hover:bg-surface-3 transition-colors disabled:opacity-30"
            title="Previous page (←)"
            aria-label="Previous PDF page"
            disabled={loading || !!error || currentPage <= 1}
            onclick={prevPage}
        >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5"><polyline points="15 18 9 12 15 6" /></svg>
        </button>
        <div class="flex items-center gap-1 shrink-0">
            <input
                class="w-12 px-1.5 py-1 text-center bg-surface-2 border border-border rounded outline-none tabular-nums"
                type="number"
                min="1"
                max={totalPages || 1}
                value={currentPage}
                aria-label="PDF page number"
                disabled={loading || !!error}
                onchange={(e) => {
                    goToPage(e.currentTarget.valueAsNumber || 1);
                    e.currentTarget.value = String(currentPage);
                }}
                onkeydown={(e) => { if (e.key === "Enter" && !e.isComposing) e.currentTarget.blur(); }}
            />
            <span class="text-text-muted tabular-nums">/ {totalPages || "…"}</span>
        </div>
        <button
            class="p-1.5 rounded hover:bg-surface-3 transition-colors disabled:opacity-30"
            title="Next page (→)"
            aria-label="Next PDF page"
            disabled={loading || !!error || (totalPages > 0 && currentPage >= totalPages)}
            onclick={nextPage}
        >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5"><polyline points="9 18 15 12 9 6" /></svg>
        </button>



        <button class="w-7 h-7 rounded bg-surface-2 hover:bg-surface-3 disabled:opacity-30" title="Zoom out (−)" aria-label="Zoom out" disabled={loading || !!error} onclick={zoomOut}>−</button>
        <button class="px-2 py-1 rounded bg-surface-2 hover:bg-surface-3 disabled:opacity-30 tabular-nums" title={`Current zoom — click to reset to ${defaultScale}% (0)`} aria-label="Reset PDF zoom" disabled={loading || !!error} onclick={resetZoom}>{scalePct}%</button>
        <button class="w-7 h-7 rounded bg-surface-2 hover:bg-surface-3 disabled:opacity-30" title="Zoom in (+)" aria-label="Zoom in" disabled={loading || !!error} onclick={zoomIn}>+</button>
        <button class="p-1.5 rounded hover:bg-surface-3 transition-colors disabled:opacity-30" class:bg-surface-3={pdfInvert} title="Invert page colors for dark reading" aria-label="Invert page colors" aria-pressed={pdfInvert} disabled={loading || !!error} onclick={toggleInvert}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z" /></svg></button>
        <button class="px-2 py-1 rounded bg-surface-2 hover:bg-surface-3 disabled:opacity-30" title="Fit to width" aria-pressed={zoomMode === "page-width"} disabled={loading || !!error} onclick={fitWidth}>Width</button>
        <button class="px-2 py-1 rounded bg-surface-2 hover:bg-surface-3 disabled:opacity-30" title="Fit whole page" aria-pressed={zoomMode === "page-fit"} disabled={loading || !!error} onclick={fitPage}>Page</button>



        <button
            class="p-1.5 rounded hover:bg-surface-3 transition-colors shrink-0"
            aria-expanded={panel === "contents"}
            aria-controls={panel === "contents" ? panelId : undefined}
            bind:this={contentsButton}
            title="Contents (T)"
            aria-label="Table of contents"
            disabled={loading || !!error}
            onclick={() => togglePanel("contents")}
        >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="4" y1="6" x2="20" y2="6" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="18" x2="20" y2="18" /></svg>
        </button>
        <button class="p-1.5 rounded hover:bg-surface-3 transition-colors" class:text-accent={bookmarked()} title={bookmarked() ? "Remove bookmark" : "Add bookmark"} aria-label={bookmarked() ? "Remove bookmark" : "Add bookmark"} disabled={loading || !!error} onclick={() => void toggleBookmark()}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill={bookmarked() ? "currentColor" : "none"} stroke="currentColor" stroke-width="1.5"><path d="M6 4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18l-6-3-6 3V4z" /></svg>
        </button>
        <button class="rounded px-2 py-1 text-xs text-text-secondary hover:bg-surface-3" aria-expanded={panel === "bookmarks"} disabled={loading || !!error} title="Show bookmarks" aria-label="Show PDF bookmarks" onclick={() => togglePanel("bookmarks")}>Saved {bookmarks.length}</button>
        <button
            class="p-1.5 rounded hover:bg-surface-3 transition-colors"
            aria-expanded={showSearch}
            disabled={loading || !!error}
            bind:this={searchButton}
            title="Search in document"
            aria-label="Search in PDF"
            onclick={toggleSearch}
        >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.5" y2="16.5" /></svg>
        </button>
    </div>
    {#if showSearch}
        <div class="pdf-controls flex items-center gap-2 border-b border-border bg-surface-1 px-3 py-1.5 text-xs">
            <input
                bind:this={searchInput}
                class="flex-1 min-w-0 px-2 py-1 bg-surface-2 border border-border rounded outline-none"
                type="search"
                placeholder="Search…"
                aria-label="Search PDF text"
                bind:value={searchQuery}
                oninput={onSearchInput}
                onkeydown={(e) => {
                    if (e.key === "Enter" && !e.isComposing) {
                        e.preventDefault();
                        if (e.shiftKey) findPrev();
                        else if (matchTotal > 0) findNext();
                        else runSearch();
                    }
                }}
            />
            {#if noMatches}
                <span role="status" class="text-text-muted">No matches</span>
            {:else if matchTotal > 0}
                <span role="status" class="text-text-muted tabular-nums shrink-0">{matchCurrent}/{matchTotal}</span>
                <button class="p-1 rounded hover:bg-surface-3" title="Previous match (Shift+Enter)" aria-label="Previous match" onclick={findPrev}>↑</button>
                <button class="p-1 rounded hover:bg-surface-3" title="Next match (Enter)" aria-label="Next match" onclick={findNext}>↓</button>
            {/if}
        </div>
    {/if}

    {#snippet panelContent()}
                <div class="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
                    <div>
                        <div class="text-sm font-medium">{panelTitle}</div>
                        <div class="text-xs text-text-muted">{panel === 'bookmarks' ? `${bookmarks.length} saved` : `${outline.length} sections`}</div>
                    </div>
                    <div class="flex items-center gap-1">
                        <button class="p-1.5 rounded hover:bg-surface-3" class:bg-surface-3={panelPinned} class:text-text-primary={panelPinned} aria-pressed={panelPinned} aria-label={panelPinned ? "Unpin panel" : "Keep panel open"} title={panelPinned ? "Pinned — navigating keeps the panel open" : "Keep panel open when you navigate"} onclick={togglePanelPin}>
                            <svg viewBox="0 0 24 24" width="16" height="16" fill={panelPinned ? "currentColor" : "none"} stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M9 4h6v5l3 3H6l3-3z" /><path d="M12 12v8" /></svg>
                        </button>
                        <button class="p-1.5 rounded hover:bg-surface-3" aria-label="Close panel" title="Close" bind:this={panelCloseButton} onclick={closePanel}>
                            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                        </button>
                    </div>
                </div>
                <div class="overflow-y-auto p-2">
                    {#if panel === 'bookmarks' && bookmarks.length === 0}
                        <div class="p-4 text-xs text-text-muted">Save the current page with the bookmark button.</div>
                    {:else if panel === 'contents' && outline.length === 0}
                        <div class="p-4 text-xs text-text-muted">This document does not provide a table of contents.</div>
                    {:else if panel === 'bookmarks'}
                        {#each bookmarks as bookmark}
                            <div class="group flex items-center gap-1 rounded hover:bg-surface-3"><button class="min-w-0 flex-1 px-3 py-2 text-left text-xs text-text-secondary hover:text-text-primary" onclick={() => openBookmark(bookmark.location)}><div>{bookmark.label}</div><div class="mt-0.5 text-xs text-text-muted">{bookmark.percent}%</div></button><button class="p-2 text-text-muted hover:text-error" title="Remove bookmark" aria-label={`Remove ${bookmark.label}`} onclick={() => void removeBookmark(bookmark.location)}>×</button></div>
                        {/each}
                    {:else}
                        <nav aria-label="Document sections">
                        {#each outline as entry}
                            {#if entry.dest}
                                <button
                                    class="w-full text-left px-3 py-2 rounded text-xs text-text-secondary hover:bg-surface-3 hover:text-text-primary transition-colors wrap-anywhere"
                                    style:padding-inline-start={`${0.75 + Math.min(entry.depth, 5) * 0.75}rem`}
                                    title={entry.title}
                                    onclick={() => goToOutlineEntry(entry.dest)}>{entry.title}</button>
                            {:else}
                                <div class="px-3 py-2 text-xs text-text-muted wrap-anywhere" style:padding-inline-start={`${0.75 + Math.min(entry.depth, 5) * 0.75}rem`} title={entry.title}>{entry.title}</div>
                            {/if}
                        {/each}
                        </nav>
                    {/if}
                </div>
    {/snippet}

    <ReaderWorkspace panel={panel ? panelContent : undefined} {panelId} {panelTitle} onDismiss={closePanel}>
        {#if error}
            <div class="absolute inset-0 flex flex-col items-center justify-center text-error text-sm p-8 text-center gap-2">
                <div>Unable to load this PDF.</div>
                <div class="text-xs text-text-muted max-w-md">{error}</div>
            </div>
        {:else if loading}
            <div class="absolute inset-0 flex items-center justify-center text-text-muted text-sm pointer-events-none">Loading PDF…</div>
        {/if}
        <div bind:this={container} class="absolute inset-0 overflow-auto">
            <div bind:this={viewerEl} class="pdfViewer"></div>
        </div>
    </ReaderWorkspace>
    {#if portal}
        <div class="pointer-events-none fixed z-50 w-60 rounded-xl border border-border bg-surface-1 p-2 shadow-raised" style={`left:${portal.x}px;top:${portal.y}px`} role="tooltip">
            {#if portal.url}
                <img src={portal.url} alt="" class="w-full rounded-md border border-border" />
            {:else}
                <div class="aspect-[3/4] w-full animate-pulse rounded-md bg-surface-2"></div>
            {/if}
            <p class="mt-1.5 text-center text-xs text-text-muted">Page {portal.page}</p>
        </div>
    {/if}
</div>

<style>
    /* Skip rendering off-screen pages: opening a 300+ page document builds
       hundreds of page containers up front; without this the browser lays
       out and paints all of them before first paint. pdf.js sets explicit
       page sizes, so no intrinsic-size guess is needed. */
    :global(.pdfViewer .page) {
        content-visibility: auto;
    }

    .pdf-controls :global(button), .pdf-controls :global(input) {
        min-width: 24px;
        min-height: 24px;
    }
    .pdf-controls :global([aria-pressed="true"]), .pdf-controls :global([aria-expanded="true"]) {
        background: var(--color-surface-3);
        box-shadow: inset 0 0 0 1px var(--color-text-muted);
    }
    @media (pointer: coarse) {
        .pdf-controls :global(button), .pdf-controls :global(input) {
            min-width: 44px;
            min-height: 44px;
        }
    }
</style>
