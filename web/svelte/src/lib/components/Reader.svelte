<script lang="ts">
    import { onMount, onDestroy, tick } from "svelte";
    import { api } from "$lib/api";
    import { invalidate } from "$lib/queryInvalidation";
    import { queryClient } from "$lib/queryClient";
    import { runtimeQueries } from "$lib/runtimeQueries";
    import ReaderWorkspace from "$lib/components/ReaderWorkspace.svelte";
    import { toast } from "$lib/toast.svelte";
    import Select from "$lib/components/Select.svelte";
    import PdfReader from "$lib/components/PdfReader.svelte";
    import { releaseEpub, warmEpub } from "$lib/epubCache";
    import { openWithRenditionFallback, type EpubRenditionMethod } from "$lib/epubRendition";
    import { startPerformanceJourney, markPerformanceWorkflow } from "$lib/performanceTrace";
    // Book iframes are separate documents: the app fonts must be declared
    // inside each one or the chosen family silently falls back.
    import plexSerif400Url from "@fontsource/ibm-plex-serif/files/ibm-plex-serif-latin-400-normal.woff2?url";
    import plexSerif400ItalicUrl from "@fontsource/ibm-plex-serif/files/ibm-plex-serif-latin-400-italic.woff2?url";
    import plexSerif500Url from "@fontsource/ibm-plex-serif/files/ibm-plex-serif-latin-500-normal.woff2?url";
    import plexSerif600Url from "@fontsource/ibm-plex-serif/files/ibm-plex-serif-latin-600-normal.woff2?url";
    import inter400Url from "@fontsource/inter/files/inter-latin-400-normal.woff2?url";
    import inter500Url from "@fontsource/inter/files/inter-latin-500-normal.woff2?url";
    import inter600Url from "@fontsource/inter/files/inter-latin-600-normal.woff2?url";
    import plexSerif500ItalicUrl from "@fontsource/ibm-plex-serif/files/ibm-plex-serif-latin-500-italic.woff2?url";
    import plexSerif600ItalicUrl from "@fontsource/ibm-plex-serif/files/ibm-plex-serif-latin-600-italic.woff2?url";
    import newsreader400Url from "@fontsource/newsreader/files/newsreader-latin-400-normal.woff2?url";
    import newsreader400ItalicUrl from "@fontsource/newsreader/files/newsreader-latin-400-italic.woff2?url";
    import newsreader500Url from "@fontsource/newsreader/files/newsreader-latin-500-normal.woff2?url";
    import newsreader600Url from "@fontsource/newsreader/files/newsreader-latin-600-normal.woff2?url";
    import {
        CONTENT_WIDTHS,
        DEFAULT_READER_PREFERENCES,
        FONT_SIZES,
        LINE_HEIGHTS,
        loadReaderPreferences,
        saveReaderPreferences,
    } from "$lib/readerPreferences";

    let {
        item,
        onClose,
        onFinished,
    }: {
        item: { id: number; title: string; filename: string };
        onClose: () => void;
        onFinished?: (nextItemId?: number) => void;
    } = $props();
    let isPdf = $derived(item.filename.toLowerCase().endsWith(".pdf"));

    let viewer = $state<HTMLDivElement>();
    let rendition: any = null;
    let book: any = null;
    let renditionProfile: any = null;
    let activeMethod: EpubRenditionMethod = "write";
    let ready = $state(false);
    let locationsReady = $state(false);
    let loading = $state(true);
    let error = $state("");
    let currentPercent = $state(0);
    let currentCfi = $state("");
    let currentChapter = $state("");
    let readerMessage = $state("");
    let showSettings = $state(false);
    let showShortcutsHelp = $state(false);
    let helpKeyHandler: ((event: KeyboardEvent) => void) | null = null;
    let scrubPreview = $state<string | null>(null);
    let scrubPercent = $state<number | null>(null);
    let scrubInputEl = $state<HTMLInputElement>();
    // Percent the user dropped the scrubber on, kept until the rendition
    // confirms the jump (relocated) so the thumb never snaps back to the
    // stale percent while the seek is still in flight.
    let pendingSeekPercent = $state<number | null>(null);
    let queuedSeekPercent: number | null = null;
    // The scrubber is uncontrolled while dragging (a bound value would
    // snap the thumb back to the pre-drag percent on every rerender);
    // sync it from the last known position only when not scrubbing.
    $effect(() => {
        if (scrubInputEl && !scrubbing) scrubInputEl.value = String(pendingSeekPercent ?? currentPercent);
    });
    let prevAtEnd = false;
    function noteAtEnd() {
        if (atEnd && !prevAtEnd) {
            wakeChrome();
            toast("You reached the end");
        }
        prevAtEnd = atEnd;
    }
    let showPanel = $state<"contents" | "bookmarks" | "search" | "highlights" | null>(null);
    let navigating = $state(false);
    let focusMode = $state(false);

    // Chrome fades out while reading and returns on any pointer move or
    // focus landing in the toolbar. Panels and settings keep it visible.
    let chromeHidden = $state(false);
    let chromeTimer: ReturnType<typeof setTimeout> | undefined;
    let scrubbing = $state(false);
    function wakeChrome() {
        chromeHidden = false;
        if (chromeTimer) clearTimeout(chromeTimer);
        chromeTimer = setTimeout(() => {
            if (!showSettings && !showPanel && !scrubbing) chromeHidden = true;
        }, 2600);
    }
    function onReaderPointerMove(event: PointerEvent) {
        if (event.pointerType === "mouse") wakeChrome();
    }
    let contents = $state<{ label: string; href: string; depth: number }[]>([]);
    let currentHref = $state("");
    let contentsButton = $state<HTMLButtonElement>();
    let panelCloseButton = $state<HTMLButtonElement>();
    const panelId = $props.id();
    let panelTitle = $derived(showPanel === "contents" ? "Contents" : showPanel === "bookmarks" ? "Bookmarks" : showPanel === "search" ? "Find in book" : "Highlights");
    function readPanelPinned() {
        try { return localStorage.getItem("library:panel-pinned") === "1"; } catch { return false; }
    }
    let panelPinned = $state(readPanelPinned());
    function togglePanelPin() {
        panelPinned = !panelPinned;
        try { localStorage.setItem("library:panel-pinned", panelPinned ? "1" : "0"); } catch {}
        // Pinning alone doesn't resize the pane (only open/close does at
        // wide widths), but realign anyway so toggling the pin state
        // after navigation also settles any stale spread offset.
        scheduleLayoutRealign();
    }
    // Match the current spine href to a TOC entry tolerantly: epubjs
    // location hrefs and navigation hrefs can differ in leading path
    // segments, so fall back from exact to suffix to basename matching.
    let activeContentsIndex = $derived.by(() => {
        if (!currentHref || contents.length === 0) return -1;
        const href = decodeHref(currentHref.split("#")[0] || "");
        const bySuffix = contents.findIndex((entry) => {
            const eh = decodeHref(entry.href.split("#")[0] || "");
            return eh === href || eh.endsWith(href) || href.endsWith(eh);
        });
        if (bySuffix >= 0) return bySuffix;
        const base = href.split("/").pop() ?? "";
        return contents.findIndex((entry) => (decodeHref(entry.href.split("#")[0] || "").split("/").pop() ?? "") === base);
    });
    let bookmarks = $state<{ id?: number; cfi: string; label: string; percent: number }[]>([]);
    let annotations = $state<{ id: number; cfi_range: string; text: string; note: string; created_at: string }[]>([]);
    let searchQuery = $state("");
    let searchResults = $state<{ cfi: string; excerpt: string }[]>([]);
    let searching = $state(false);
    let searchedQuery = $state("");
    let searchError = $state("");
    let pendingHighlight = $state<{ location: string; text: string } | null>(null);
    let pendingPos = $state<{ x: number; y: number; below: boolean } | null>(null);
    let searchMatchCfi: string | null = null;
    function clearPendingSelection() {
        pendingHighlight = null;
        pendingPos = null;
        pendingNote = "";
        lookupResult = null;
    }
    let pendingNote = $state("");
    let lookupLoading = $state(false);
    let lookupResult = $state<{ word: string; phonetic?: string; partOfSpeech?: string; definition?: string; error?: string } | null>(null);
    const definitionCache = new Map<string, NonNullable<typeof lookupResult>>();
    async function lookupWord() {
        const text = pendingHighlight?.text ?? "";
        const word = text.toLowerCase().match(/[a-z][a-z'-]{2,}/)?.[0];
        if (!word) { lookupResult = { word: text.trim().slice(0, 40) || "—", error: "Select a single word to look it up." }; return; }
        const cached = definitionCache.get(word);
        if (cached) { lookupResult = cached; return; }
        lookupLoading = true;
        try {
            const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
            if (!res.ok) throw new Error("not found");
            const data = await res.json() as Array<{ phonetic?: string; meanings?: Array<{ partOfSpeech?: string; definitions?: Array<{ definition?: string }> }> }>;
            const first = data?.[0];
            const meaning = first?.meanings?.find((m) => m.definitions?.[0]?.definition);
            const result = {
                word,
                phonetic: first?.phonetic,
                partOfSpeech: meaning?.partOfSpeech,
                definition: meaning?.definitions?.[0]?.definition,
            };
            if (!result.definition) throw new Error("not found");
            definitionCache.set(word, result);
            lookupResult = result;
        } catch {
            lookupResult = { word, error: "No definition found — try the browser dictionary below." };
        } finally {
            lookupLoading = false;
        }
    }
    let savingHighlight = $state(false);
    let resizeObserver: ResizeObserver | null = null;
    let progressTimer: ReturnType<typeof setTimeout> | null = null;
    let epubProgressWrite: Promise<unknown> = Promise.resolve();
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let activeSeconds = 0;
    let paceToastShown = false;
    let heartbeatHandler: (() => void) | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let activityHandler: (() => void) | null = null;
    let resumeActivity: (() => void) | null = null;
    let idle = $state(false);
    let mounted = true;
    let sessionStarted = false;
    let sessionStart: Promise<unknown> = Promise.resolve();
    let loadingStage = $state("Opening book…");
    const READER_BUILD = "epub-reader-9";
    // Milestones are retained for diagnostics, but are not shown in normal
    // reader errors. This keeps recovery messages useful and non-technical.
    let trace: string[] = [];
    let traceT0 = 0;
    let diagnosticText = $state("");
    let copiedDiagnostics = $state(false);
    function report(event: string, detail: Record<string, unknown> = {}) {
        void api.epubDiagnostic({
            event,
            item_id: item.id,
            build: READER_BUILD,
            elapsed_ms: traceT0 ? Math.round(performance.now() - traceT0) : 0,
            user_agent: navigator.userAgent,
            ...detail,
        }).catch(() => {});
    }
    function note(step: string) {
        if (!traceT0) traceT0 = performance.now();
        trace.push(`${step}@${Math.round(performance.now() - traceT0)}ms`);
        report("milestone", { step });
    }
    function fail(message: string) {
        diagnosticText = JSON.stringify({
            build: READER_BUILD,
            item_id: item.id,
            message,
            trace,
            user_agent: navigator.userAgent,
        }, null, 2);
        error = "Unable to open this EPUB. Try reopening it. If the problem continues, copy diagnostics and report it.";
        report("failure", { message, trace });
    }

    async function copyDiagnostics() {
        try {
            await navigator.clipboard.writeText(diagnosticText);
            copiedDiagnostics = true;
            setTimeout(() => copiedDiagnostics = false, 2000);
        } catch {
            copiedDiagnostics = false;
        }
    }

    function renditionDomState(viewerElement: HTMLDivElement) {
        const frames = [...viewerElement.querySelectorAll("iframe")];
        return {
            viewer_children: viewerElement.children.length,
            iframe_count: frames.length,
            frames: frames.map((frame) => {
                try {
                    return {
                        src: frame.getAttribute("src") || "",
                        srcdoc_length: frame.srcdoc?.length || 0,
                        ready_state: frame.contentDocument?.readyState || "none",
                        body_length: frame.contentDocument?.body?.textContent?.length || 0,
                    };
                } catch {
                    return { src: frame.getAttribute("src") || "", access: "blocked" };
                }
            }),
        };
    }

    // Load one minimal chapter through each iframe method the library
    // supports and report which ones fire onload in THIS engine. Used only
    // for diagnosis: the desktop webview hangs where desktop Chromium does
    // not, and a screenshot of the result identifies the working method.
    async function probeIframeMethods(): Promise<string> {
        const html = "<!DOCTYPE html><html><head></head><body>probe</body></html>";
        const results: string[] = [];
        const attempt = (name: string, load: (frame: HTMLIFrameElement) => void): Promise<void> =>
            new Promise((resolve) => {
                let done = false;
                const finish = (outcome: string) => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    try { frame.remove(); } catch {}
                    results.push(`${name}=${outcome}`);
                    resolve();
                };
                const frame = document.createElement("iframe");
                frame.style.cssText = "position:absolute;width:10px;height:10px;visibility:hidden";
                const timer = setTimeout(() => {
                    try {
                        const state = frame.contentDocument?.readyState || "none";
                        const hasBody = !!frame.contentDocument?.body?.textContent;
                        finish(`timeout-${state}-${hasBody ? "content" : "empty"}`);
                    } catch {
                        finish("timeout-blocked");
                    }
                }, 4000);
                frame.onload = () => {
                    try {
                        const ok = !!frame.contentDocument?.body;
                        finish(ok ? "ok" : "empty");
                    } catch {
                        finish("blocked");
                    }
                };
                frame.onerror = () => finish("error");
                document.body.appendChild(frame);
                try {
                    load(frame);
                } catch {
                    finish("threw");
                }
            });
        await attempt("write", (frame) => {
            const doc = frame.contentDocument;
            if (!doc) throw new Error("no document");
            doc.open();
            doc.write(html);
            doc.close();
        });
        await attempt("srcdoc", (frame) => {
            frame.srcdoc = html;
        });
        await attempt("blobUrl", (frame) => {
            frame.src = URL.createObjectURL(new Blob([html], { type: "text/html" }));
        });
        const features = [
            `RO=${typeof ResizeObserver}`,
            `BLOB=${typeof Blob}:${typeof URL?.createObjectURL}`,
        ].join(" ");
        return `${results.join(" ")} ${features}`;
    }

    // Race any epub-js promise against a timeout: some failures (e.g. a
    // stale saved position, or an iframe load that never fires in some
    // webviews) never settle, which used to leave "Loading EPUB…" on screen
    // forever. A timeout converts those into an actionable error instead.
    function withTimeout<T>(promise: Promise<T>, ms: number, stage: string): Promise<T> {
        let timer: ReturnType<typeof setTimeout>;
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(`${stage} timed out`)), ms);
        });
        return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
    }
    let pdfTotal = $state(0);
    let pdfPage = $state(1);
    let atEnd = $state(false);
    let finishing = $state(false);

    async function finishReading() {
        if (finishing) return;
        finishing = true;
        readerMessage = "";
        try {
            if (!isPdf && currentCfi) {
                await syncEpubProgress();
            }
            const result = await api.finishReading(item.id);
            await invalidate.reading(item.id);
            await invalidate.queue();
            toast(`Finished “${item.title}”`);
            if (mounted) onFinished?.(result.next_item_id ?? undefined);
        } catch {
            readerMessage = "Could not finish reading. Try again.";
        } finally {
            finishing = false;
        }
    }

    function handlePdfReady(total: number) {
        if (!mounted) return;
        pdfTotal = total;
        ready = true;
        loading = false;
    }
    function handlePdfProgress(page: number, total: number) {
        if (!mounted) return;
        pdfPage = page;
        pdfTotal = total;
        currentPercent = total > 0 ? Math.round((page / total) * 100) : 0;
        currentChapter = total > 0 ? `Page ${page} / ${total}` : "";
        ready = true;
        atEnd = total > 0 && page === total;
        noteAtEnd();
    }

    // ── Reader settings (persisted in localStorage) ──────────────────────
    const FONT_FAMILIES: Record<string, string> = {
        default: "'IBM Plex Serif', Georgia, 'Times New Roman', serif",
        serif: "'IBM Plex Serif', Georgia, 'Times New Roman', serif",
        sans: "Inter, ui-sans-serif, system-ui, sans-serif",
        mono: "ui-monospace, 'Cascadia Mono', 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
        newsreader: "'Newsreader', Georgia, serif",
    };
    const THEMES: Record<string, { bg: string; fg: string }> = {
        light: { bg: "#ffffff", fg: "#1a1a1a" },
        sepia: { bg: "#f4ecd8", fg: "#5b4636" },
        dark: { bg: "#1e1e1e", fg: "#d4d4d4" },
        black: { bg: "#090909", fg: "#e2e2e2" },
    };

    let appDark = $state(false);
    let themeMedia: MediaQueryList | null = null;
    function syncAppTheme() {
        // The shell unmounts on the reader route, so resolve the app
        // appearance here: stored preference wins, otherwise follow the OS.
        let stored: string | null = null;
        try { stored = localStorage.getItem("library-theme"); } catch {}
        appDark = stored === "dark" ? true : stored === "light" ? false : window.matchMedia('(prefers-color-scheme: dark)').matches;
        document.documentElement.dataset.theme = appDark ? "dark" : "light";
        if (!isPdf && settings.theme === "auto") applyTheme();
    }
    function effectiveTheme(): "light" | "sepia" | "dark" | "black" {
        if (settings.theme !== "auto") return settings.theme;
        return appDark ? "dark" : "light";
    }

    // Chapter labels: prefer the table-of-contents title for the current
    // spine file, then the section's own heading, and only then a
    // prettified filename ("chapter-04" -> "Chapter 04") — never the raw
    // spine id ("chapter004").
    function cleanLabel(text: string) {
        return text.replace(/\s+/g, " ").trim();
    }
    function decodeHref(href: string) {
        try { return decodeURIComponent(href); } catch { return href; }
    }
    function tocLabelForHref(hrefRaw: string): string {
        const href = decodeHref(hrefRaw.split("#")[0] || "");
        if (!href) return "";
        const base = href.split("/").pop() ?? "";
        const entry =
            contents.find((e) => decodeHref(e.href.split("#")[0] || "").endsWith(href)) ??
            contents.find((e) => (decodeHref(e.href.split("#")[0] || "").split("/").pop() ?? "") === base);
        return entry ? cleanLabel(entry.label) : "";
    }
    function prettifyFileLabel(hrefRaw: string): string {
        const base = decodeHref(hrefRaw.split("#")[0] || "").split("/").pop() ?? "";
        const stem = base.replace(/\.(xhtml?|html?)$/i, "").replace(/[-_]+/g, " ").trim();
        if (!stem) return "";
        return stem.replace(/\b\w/g, (c) => c.toUpperCase());
    }
    function headingLabelFromDoc(doc: any): string {
        try {
            const headings = doc?.querySelectorAll?.("h1, h2, h3, [role='doc-chapter']") ?? [];
            for (const heading of headings) {
                const text = cleanLabel(heading.textContent || "");
                if (text.length >= 3 && text.length <= 140) return text;
            }
        } catch {}
        return "";
    }

    let settings = $state({ ...DEFAULT_READER_PREFERENCES });

    // Load saved settings once on mount (NOT in $effect — that would
    // read + write `settings` in the same effect → infinite loop).
    async function loadSettings() {
        const [appSettings, savedBookmarks, savedAnnotations] = await Promise.all([
            api.settings().catch(() => null),
            api.bookmarks(item.id).catch(() => null),
            api.annotations(item.id).catch(() => []),
        ]);
        settings = appSettings?.reading_preferences || loadReaderPreferences();
        annotations = savedAnnotations;
        if (savedBookmarks) {
            bookmarks = savedBookmarks.map((bookmark) => ({ id: bookmark.id, cfi: bookmark.location, label: bookmark.label, percent: bookmark.percent }));
            return;
        }
        try {
            const localBookmarks = localStorage.getItem(`library:epub-bookmarks:${item.id}`);
            if (localBookmarks) bookmarks = JSON.parse(localBookmarks);
        } catch {}
    }

    function saveSettings() {
        try { saveReaderPreferences(settings); } catch {}
        void api.updateReadingPreferences(settings).catch(() => {});
    }

    // ── Settings actions ─────────────────────────────────────────────────
    function changeFontSize(delta: number) {
        const idx = FONT_SIZES.indexOf(settings.fontSize);
        const nextIdx = Math.max(0, Math.min(FONT_SIZES.length - 1, idx + delta));
        settings.fontSize = FONT_SIZES[nextIdx];
        applyTheme();
        saveSettings();
    }

    function changeFontFamily(fam: string) {
        settings.fontFamily = fam as typeof settings.fontFamily;
        applyTheme();
        saveSettings();
    }

    function changeLineHeight(delta: number) {
        const idx = LINE_HEIGHTS.indexOf(settings.lineHeight);
        const nextIdx = Math.max(0, Math.min(LINE_HEIGHTS.length - 1, idx + delta));
        settings.lineHeight = LINE_HEIGHTS[nextIdx];
        applyTheme();
        saveSettings();
    }

    function changeContentWidth(delta: number) {
        const idx = CONTENT_WIDTHS.indexOf(settings.contentWidth);
        const nextIdx = Math.max(0, Math.min(CONTENT_WIDTHS.length - 1, idx + delta));
        settings.contentWidth = CONTENT_WIDTHS[nextIdx];
        saveSettings();
    }

    function changeTheme(theme: string) {
        settings.theme = theme as typeof settings.theme;
        applyTheme();
        saveSettings();
    }

    function toggleSpread() {
        settings.spread = settings.spread === "none" ? "both" : "none";
        void applyReadingLayout();
        saveSettings();
    }

    function toggleFlow() {
        settings.flow = settings.flow === "paginated" ? "scrolled" : "paginated";
        void applyReadingLayout();
        saveSettings();
    }

    async function closePanel() {
        const wasContents = showPanel === "contents";
        showPanel = null;
        await tick();
        if (wasContents) contentsButton?.focus({ preventScroll: true });
    }

    // Epubjs repositions pages from cached layout metrics when the pane
    // changes size (panel pin/open/close, window resize); under CEF
    // fractional scaling that can leave spreads misaligned by a partial
    // page (columns clipping at both edges). Force a resize + redisplay
    // of the current CFI after layout settles so pages always realign.
    let layoutAlignTimer: ReturnType<typeof setTimeout> | null = null;
    let layoutAlignRetries = 0;
    function scheduleLayoutRealign() {
        if (isPdf) return;
        if (layoutAlignTimer) clearTimeout(layoutAlignTimer);
        layoutAlignRetries = 0;
        layoutAlignTimer = setTimeout(runLayoutRealign, 160);
    }
    async function runLayoutRealign() {
        layoutAlignTimer = null;
        if (!mounted || !rendition || !currentCfi) return;
        // A navigation in flight used to silently drop the realign; retry
        // briefly instead so a panel toggle during a turn still settles.
        if (navigating && layoutAlignRetries < 12) {
            layoutAlignRetries++;
            layoutAlignTimer = setTimeout(runLayoutRealign, 160);
            return;
        }
        layoutAlignRetries = 0;
        try {
            rendition.resize(viewer?.clientWidth, viewer?.clientHeight);
            await displayWithTimeout(currentCfi, 4000);
        } catch { /* snap below still runs on the last good layout */ }
        snapSpreadToDelta();
    }

    function onTocKeydown(event: KeyboardEvent) {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        const buttons = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>("button")];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (index < 0) return;
        const target = buttons[index + (event.key === "ArrowDown" ? 1 : -1)];
        if (target) {
            event.preventDefault();
            target.focus();
        }
    }

    async function togglePanel(panel: "contents" | "bookmarks" | "search" | "highlights") {
        if (isPdf) return;
        if (showPanel === panel) {
            await closePanel();
            scheduleLayoutRealign();
            return;
        }
        showSettings = false;
        showPanel = panel;
        scheduleLayoutRealign();
        if (panel === "contents") {
            await tick();
            panelCloseButton?.focus({ preventScroll: true });
            panelCloseButton?.closest("aside")?.querySelector('[aria-current="location"]')
                ?.scrollIntoView({ block: "nearest" });
        }
    }

    type TocEntry = { label?: string; href?: string; subitems?: TocEntry[] };

    function flattenContents(entries: TocEntry[], depth = 0): typeof contents {
        return entries.flatMap((entry) => [
            { label: entry.label?.trim() || "Untitled section", href: entry.href || "", depth },
            ...flattenContents(entry.subitems || [], depth + 1),
        ]);
    }

    function addHighlight(cfiRange: string, text: string) {
        if (!rendition) return;
        rendition.annotations.append("highlight", cfiRange, {
            data: { text },
            className: "library-highlight",
            styles: { fill: "#f5c542", "fill-opacity": "0.38" },
        });
    }
    async function saveHighlight(cfiRange: string, text: string, note = "") {
        if (!rendition || annotations.some((annotation) => annotation.cfi_range === cfiRange)) return;
        const saved = await api.addAnnotation(item.id, { cfi_range: cfiRange, text, note });
        annotations = [saved, ...annotations.filter((annotation) => annotation.cfi_range !== cfiRange)];
        addHighlight(cfiRange, text);
    }
    async function removeHighlight(cfiRange: string) {
        await api.removeAnnotation(item.id, cfiRange);
        rendition?.annotations.remove("highlight", cfiRange);
        annotations = annotations.filter((annotation) => annotation.cfi_range !== cfiRange);
    }
    async function searchBook() {
        const query = searchQuery.trim();
        if (!book || !query || searching) return;
        searching = true;
        searchedQuery = "";
        searchError = "";
        searchResults = [];
        try {
            const results: typeof searchResults = [];
            for (const section of book.sections.values()) {
                await section.load(book.load.bind(book));
                for (const entry of section.find(query)) {
                    results.push({ cfi: entry.cfi, excerpt: entry.excerpt || query });
                    if (results.length === 100) break;
                }
                if (!mounted || results.length === 100) break;
            }
            searchResults = results;
            searchedQuery = query;
        } catch {
            searchError = "Could not search this book. Try again.";
        } finally {
            searching = false;
        }
    }

    async function confirmHighlight() {
        const highlight = pendingHighlight;
        if (!highlight || savingHighlight) return;
        savingHighlight = true;
        readerMessage = "";
        try {
            await saveHighlight(highlight.location, highlight.text, pendingNote.trim());
            if (pendingHighlight === highlight) clearPendingSelection();
        } catch {
            readerMessage = "Could not save highlight. Try again.";
        } finally {
            savingHighlight = false;
        }
    }

    function toggleFocusMode() {
        focusMode = !focusMode;
        if (focusMode) {
            showSettings = false;
            showPanel = null;
        }
    }

    function saveBookmarks() {
        try { localStorage.setItem(`library:epub-bookmarks:${item.id}`, JSON.stringify(bookmarks)); } catch {}
    }

    async function toggleBookmark() {
        if (!currentCfi) return;
        const existing = bookmarks.findIndex((bookmark) => bookmark.cfi === currentCfi);
        if (existing >= 0) {
            const bookmark = bookmarks[existing];
            bookmarks.splice(existing, 1);
            if (bookmark) await api.removeBookmark(item.id, bookmark.cfi).catch(() => {});
        } else {
            const bookmark = { cfi: currentCfi, label: currentChapter || `${currentPercent}% read`, percent: currentPercent };
            const created = await api.addBookmark(item.id, { ...bookmark, location: bookmark.cfi }).catch(() => null);
            bookmarks.unshift({ ...bookmark, id: created?.id });
        }
        bookmarks = [...bookmarks];
        saveBookmarks();
    }

    function isBookmarked() {
        return bookmarks.some((bookmark) => bookmark.cfi === currentCfi);
    }

    async function displayLocation(target: string, opts?: { searchMatch?: boolean }) {
        if (!rendition || navigating) return;
        navigating = true;
        try {
            if (!panelPinned) await closePanel();
            rendition.resize(viewer?.clientWidth, viewer?.clientHeight);
            try {
                // epub.js cannot resolve range CFIs (the comma form that
                // cfiFromPercentage and highlight ranges produce): their
                // locationOf hangs and the rendition strands. Pick a
                // resolvable start position — exact point when the
                // rendered DOM verifies one, else the base element — so
                // jumps degrade to "same paragraph" instead of wedging.
                const displayTarget = resolvablePositionCfi(target) ?? plainPositionCfi(target);
                await displayWithTimeout(displayTarget);
            } catch {
                // Still unresolved (stale saved position, pagination
                // mismatch): fall back to the spine section the CFI points
                // at so the reader degrades to chapter-level jumps instead
                // of wedging.
                const sectionIndex = sectionIndexFromCfi(target);
                if (sectionIndex === null) throw new Error("Unresolvable location");
                const href = book?.sections?.get?.(sectionIndex)?.href;
                await displayWithTimeout(href ?? sectionIndex);
            }
            if (searchMatchCfi && searchMatchCfi !== target) {
                try { rendition.annotations.remove("highlight", searchMatchCfi); } catch {}
                searchMatchCfi = null;
            }
            if (opts?.searchMatch) {
                searchMatchCfi = target;
                try {
                    rendition.annotations.append("highlight", target, {
                        data: {},
                        className: "library-search-match",
                        styles: { fill: "#5b8cff", "fill-opacity": "0.35" },
                    });
                } catch {}
            }
        } catch {
            readerMessage = "Could not open this location.";
            pendingSeekPercent = null;
        } finally {
            navigating = false;
            await syncFromRendition();
            // Safety net: the settled relocation normally clears the
            // pending thumb target; if it never arrives, drop it shortly
            // after so the slider always returns to the true position.
            setTimeout(() => {
                if (!navigating && !scrubbing) pendingSeekPercent = null;
            }, 500);
        }
    }

    async function removeBookmark(cfi: string) {
        bookmarks = bookmarks.filter((bookmark) => bookmark.cfi !== cfi);
        await api.removeBookmark(item.id, cfi).catch(() => {});
        saveBookmarks();
    }

    function savePosition() {
        if (!currentCfi) return;
        try { localStorage.setItem(`library:epub-position:${item.id}`, currentCfi); } catch {}
    }

    function queueProgressSync() {
        savePosition();
        if (progressTimer) clearTimeout(progressTimer);
        progressTimer = setTimeout(() => {
            void syncEpubProgress().catch(() => {});
        }, 500);
    }

    function syncEpubProgress() {
        if (progressTimer) clearTimeout(progressTimer);
        progressTimer = null;
        const measurement = {
            progress_percent: currentPercent,
            current_page: 0,
            total_pages: 0,
            location: currentCfi || null,
        };
        epubProgressWrite = epubProgressWrite.catch(() => {}).then(async () => {
            await api.updateProgress(item.id, measurement);
            void invalidate.reading(item.id);
        });
        return epubProgressWrite;
    }

    // ── Apply settings to rendition ──────────────────────────────────────
    // NOTE: this @intity/epub-js fork has no themes.override() (the original
    // epubjs does). Typography is baked into the registered theme rules and
    // re-registered whenever a setting changes; select() early-returns when
    // the theme name is unchanged, so it is detached and re-attached to
    // force the fresh rules into every rendered section.
    function themeBodyRules(t: { bg: string; fg: string }) {
        return {
            background: t.bg,
            color: t.fg,
            "line-height": String(settings.lineHeight),
        };
    }
    function registerAllThemes() {
        if (!rendition) return;
        const family = FONT_FAMILIES[settings.fontFamily];
        for (const [name, t] of Object.entries(THEMES)) {
            const fg = `${t.fg} !important`;
            // Publisher stylesheets often pin p/li/etc. to absolute px
            // sizes, which beat inheritance from the scaled body and made
            // the size control appear to do nothing. Force text elements
            // back to 100% of their (scaled) parent; headings keep their
            // proportional em sizes, which scale via the body percentage.
            const text = { color: fg, "font-family": family, "font-size": "100% !important" };
            const headingText = { color: fg, "font-family": family };
            rendition.themes.register(name, {
                body: { ...themeBodyRules(t), "font-family": family, "font-size": `${settings.fontSize}%` },
                "*": { color: fg },
                p: { ...text, "line-height": String(settings.lineHeight) },
                div: { "font-family": family },
                li: text,
                blockquote: text,
                td: text,
                th: text,
                dt: text,
                dd: text,
                h1: headingText,
                h2: headingText,
                h3: headingText,
                h4: headingText,
                h5: headingText,
                h6: headingText,
                a: headingText,
            });
        }
    }
    function reselectTheme() {
        if (!rendition) return;
        rendition.themes.select(null);
        rendition.themes.select(effectiveTheme());
    }
    function applyFontSize() {
        rendition?.themes.fontSize(`${settings.fontSize}%`);
    }
    function applyFontFamily() {
        rendition?.themes.font(FONT_FAMILIES[settings.fontFamily]);
    }
    // Every setting change reapplies the whole stack: re-registering bakes
    // the current size/family/line-height into the theme stylesheet and
    // reselecting forces it into already-rendered sections (a plain
    // themes.select() early-returns when the name is unchanged).
    function applyTheme() {
        if (!rendition) return;
        registerAllThemes();
        reselectTheme();
        applyFontSize();
        applyFontFamily();
        const t = THEMES[effectiveTheme()];
        if (viewer) viewer.style.background = t.bg;
    }
    // epubjs binds the view manager once at renderTo time (from the
    // "manager" option): the default manager shows one section at a time,
    // while "continuous" appends/prepends sections as you scroll so the
    // whole book scrolls. updateLayout() cannot swap managers, so flow
    // and spread changes recreate the rendition at the current CFI.
    // Declare the app fonts inside every book iframe,
    // otherwise chosen families silently fall back.
    function registerFontHooks(candidate: any) {
        try {
            candidate.hooks.content.register((contents: any) => {
                const faces: [string, string, string, string][] = [
                    ["library-fonts-plex-400", "'IBM Plex Serif'", plexSerif400Url, "400"],
                    ["library-fonts-plex-400-italic", "'IBM Plex Serif'", plexSerif400ItalicUrl, "400 italic"],
                    ["library-fonts-plex-500", "'IBM Plex Serif'", plexSerif500Url, "500"],
                    ["library-fonts-plex-600", "'IBM Plex Serif'", plexSerif600Url, "600"],
                    ["library-fonts-plex-500-italic", "'IBM Plex Serif'", plexSerif500ItalicUrl, "500 italic"],
                    ["library-fonts-plex-600-italic", "'IBM Plex Serif'", plexSerif600ItalicUrl, "600 italic"],
                    ["library-fonts-newsreader-400", "'Newsreader'", newsreader400Url, "400"],
                    ["library-fonts-newsreader-400-italic", "'Newsreader'", newsreader400ItalicUrl, "400 italic"],
                    ["library-fonts-newsreader-500", "'Newsreader'", newsreader500Url, "500"],
                    ["library-fonts-newsreader-600", "'Newsreader'", newsreader600Url, "600"],
                    ["library-fonts-inter-400", "Inter", inter400Url, "400"],
                    ["library-fonts-inter-500", "Inter", inter500Url, "500"],
                    ["library-fonts-inter-600", "Inter", inter600Url, "600"],
                ];
                for (const [key, family, url, weight] of faces) {
                    const [w, style = "normal"] = weight.split(" ");
                    contents.appendStylesheet(key, {
                        "@font-face": {
                            "font-family": family,
                            src: `url(${url}) format('woff2')`,
                            "font-weight": w,
                            "font-style": style,
                        },
                    }).catch(() => {});
                }
            });
        } catch {}
    }

    // External links open in the browser instead of navigating the book
    // iframe away from the text. Internal (fragment) links keep epubjs
    // navigation. Capture phase so we win over epubjs's own anchor handling.
    function registerLinkHooks(candidate: any) {
        try {
            // Wheel over the book turns pages in paginated flow (scrolled
            // flow scrolls natively). Trackpad momentum is ridden out by
            // extending a rolling ignore window after each accepted turn.
            let wheelIgnoreUntil = 0;
            candidate.hooks.content.register((contents: any) => {
                contents.document?.addEventListener("wheel", (event: WheelEvent) => {
                    if (settings.flow !== "paginated") return;
                    const dy = event.deltaY;
                    const dx = event.deltaX;
                    const delta = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
                    if (Math.abs(delta) < 4) return;
                    event.preventDefault();
                    const now = Date.now();
                    if (now < wheelIgnoreUntil) {
                        wheelIgnoreUntil = now + 120;
                        return;
                    }
                    wheelIgnoreUntil = now + 400;
                    wakeChrome();
                    void (delta > 0 ? next() : prev());
                }, { passive: false });
            });
            candidate.hooks.content.register((contents: any) => {
                contents.document?.addEventListener("click", (event: Event) => {
                    const anchor = (event.target as Element | null)?.closest?.("a") as HTMLAnchorElement | null;
                    const href = anchor?.getAttribute("href") ?? "";
                    if (/^https?:\/\//i.test(href)) {
                        event.preventDefault();
                        window.open(href, "_blank", "noopener");
                    }
                }, true);
            });
        } catch {}
    }

    // ── Relocation handling ──────────────────────────────────────────────
    let relocatedLatest: unknown = null;
    let relocatedTimer: ReturnType<typeof setTimeout> | undefined;
    // Observed per-section page totals (relocated gives them for whatever
    // section is rendered); lets percent estimates weight big sections
    // properly instead of dividing by spine-item count.
    const sectionPageTotals = new Map<string, number>();

    /**
     * Percent without generated locations: weight sections by their last
     * observed page totals (unobserved ones count as a single page). Far
     * more honest than dividing by spine-item count, which reports 50%
     * for the second of two sections no matter how big they are.
     */
    function estimatePercent(startHref: string, sectionIndex: number, pageIndex: number, pageTotal: number): number {
        if (pageTotal > 1) sectionPageTotals.set(startHref, pageTotal);
        let before = 0;
        let sum = 0;
        let observed = 0;
        for (const section of book?.sections?.values?.() ?? []) {
            if (section.index === sectionIndex) {
                sum += pageTotal > 1 ? pageTotal : sectionPageTotals.get(section.href) ?? 1;
                observed++;
                continue;
            }
            const known = sectionPageTotals.get(section.href);
            sum += known ?? 1;
            if (known !== undefined) observed++;
            if (section.index < sectionIndex) before += known ?? 1;
        }
        if (observed === 0 || sum <= 0) return 0;
        return before + pageIndex / sum;
    }

    function processRelocated(location: any, candidate: any) {
        note("relocated");
        renditionProfile?.stage("first location resolved");
        const start = location?.start;
        if (!start?.cfi) return;
        atEnd = location.end?.bin === 1;
        noteAtEnd();
        const section = book.sections.get(start.href ?? 0);
        const pageIndex = start.displayed?.page?.index ?? 0;
        const pageTotal = start.displayed?.total ?? 0;
        const startHref = start.href?.split("#")[0] || "";
        // Observed pagination truth for seeking (kept even when the fork
        // supplies its own percentage).
        if (pageTotal > 1 && startHref) sectionPageTotals.set(startHref, pageTotal);
        const fraction = start.percentage ?? estimatePercent(
            startHref,
            section?.index ?? 0,
            pageIndex,
            pageTotal,
        );
        currentPercent = atEnd ? 100 : Math.min(99, Math.max(0, Math.round(fraction * 100)));
        // The burst has settled: the thumb's pending target is now real.
        if (!navigating) pendingSeekPercent = null;
        const nextCfi = location?.start?.cfi || "";
        report("relocated-detail", {
            cfi: nextCfi,
            href: start.href ?? "",
            section_index: start.index ?? null,
            percentage: start.percentage ?? null,
            page_index: pageIndex,
            page_total: pageTotal,
            end_cfi: location?.end?.cfi ?? "",
        });
        if (currentCfi !== nextCfi) clearPendingSelection();
        currentCfi = nextCfi;
        currentHref = start.href?.split("#")[0] || "";
        currentChapter = tocLabelForHref(currentHref);
        if (!currentChapter) {
            const hrefForFallback = currentHref;
            const loadedDoc = (section as any)?.document;
            currentChapter = headingLabelFromDoc(loadedDoc) || prettifyFileLabel(currentHref);
            if (!headingLabelFromDoc(loadedDoc) && section?.load) {
                section.load().then((doc: any) => {
                    if (!mounted || rendition !== candidate || currentHref !== hrefForFallback) return;
                    const heading = headingLabelFromDoc(doc);
                    if (heading) currentChapter = heading;
                }).catch(() => {});
            }
        }
        queueProgressSync();
        snapSpreadToDelta();
    }

    /**
     * Spread alignment guard (paginated, horizontal, ltr only). epub.js
     * positions spreads by delta multiples, but several of its paths can
     * settle off-grid: moveTo clamps to scrollWidth-delta at the end of a
     * section (not a delta multiple when content is an odd page count),
     * resize/recreate races measure delta mid-transition, and scrollBy
     * preserves any pre-existing offset forever. The visible symptom is
     * columns clipping at both screen edges (2026-12-13 screenshot).
     * Paginated mode has no free user scroll, so snapping the settled
     * position to the nearest delta multiple can never fight the reader.
     */
    function snapSpreadToDelta(): boolean {
        if (settings.flow !== "paginated" || !rendition) return false;
        try {
            const manager = (rendition as unknown as {
                manager?: {
                    scrollTo?: (x: number, y: number, silent?: boolean) => void;
                    layout?: { delta?: number; direction?: string; axis?: string };
                    views?: { container?: HTMLElement };
                };
            }).manager;
            const container = manager?.views?.container;
            const delta = manager?.layout?.delta ?? 0;
            if (!container || !(delta > 0)) return false;
            if (manager?.layout?.direction !== "ltr") return false;
            if (manager?.layout?.axis && manager.layout.axis !== "horizontal") return false;
            const current = container.scrollLeft;
            const maxScroll = Math.max(container.scrollWidth - container.clientWidth, 0);
            const target = Math.min(Math.round(current / delta) * delta, maxScroll);
            if (Math.abs(current - target) <= 2) return false;
            if (typeof manager?.scrollTo === "function") {
                manager.scrollTo(target, container.scrollTop, true);
            } else {
                container.scrollLeft = target;
            }
            report("spread-snapped", { from: Math.round(current), to: Math.round(target), delta: Math.round(delta) });
            return true;
        } catch {
            return false;
        }
    }

    function buildRendition(method: EpubRenditionMethod) {
        if (!book || !viewer) throw new Error("Reader is not ready to render.");
        viewer.replaceChildren();
        const candidate = book.renderTo(viewer, {
            width: "100%",
            height: "100%",
            method,
            spread: settings.flow === "paginated" ? settings.spread : "none",
            flow: settings.flow,
            manager: settings.flow === "scrolled" ? "continuous" : "default",
        });
        hardenRenditionQueue(candidate);
        // Live debug handle for reproducing navigation bugs (read-only use).
        (window as unknown as { __epubDebug?: unknown }).__epubDebug = {
            rendition: candidate,
            book,
            sectionPageTotals,
        };
        rendition = candidate;
        registerAllThemes();
        candidate.themes.select(effectiveTheme());
        candidate.on("relocated", (location: any) => {
            if (!mounted || rendition !== candidate) return;
            // epub.js fires relocated in bursts: every intermediate scroll
            // step of an animated turn, every progressive layout pass of a
            // giant section. Debounce to the last event of a burst so the
            // percent, chapter label and progress sync settle on truth
            // instead of flickering through transient values.
            relocatedLatest = location;
            if (relocatedTimer) clearTimeout(relocatedTimer);
            relocatedTimer = setTimeout(() => {
                relocatedTimer = undefined;
                const latest = relocatedLatest;
                relocatedLatest = null;
                if (!latest || !mounted || rendition !== candidate) return;
                processRelocated(latest, candidate);
            }, 180);
        });
        candidate.on("rendered", () => {
            if (mounted && rendition === candidate) {
                note("rendered");
                renditionProfile?.stage("first chapter rendered");
            }
        });
        candidate.on("selected", (cfiRange: string, contents: any) => {
            if (!mounted || rendition !== candidate) return;
            const text = contents.window?.getSelection()?.toString().trim();
            if (text) {
                pendingHighlight = { location: cfiRange, text };
                pendingNote = "";
                lookupResult = null;
                pendingPos = null;
                try {
                    const win = contents.window;
                    const sel = win?.getSelection();
                    const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
                    const frameRect = (win?.frameElement as HTMLElement | null)?.getBoundingClientRect();
                    const selRect = range?.getBoundingClientRect();
                    if (frameRect && selRect && selRect.width > 0) {
                        const belowTop = frameRect.top + selRect.bottom;
                        const above = belowTop > window.innerHeight - 280;
                        const centerX = frameRect.left + selRect.left + selRect.width / 2;
                        pendingPos = {
                            x: Math.max(12, Math.min(centerX - 176, window.innerWidth - 364)),
                            y: above ? frameRect.top + selRect.top : belowTop,
                            below: !above,
                        };
                    }
                } catch {}
            }
        });
        candidate.on("keydown", onKey);
        try { candidate.hooks.content.register(() => note("rendition-content")); } catch {}
        registerFontHooks(candidate);
        registerLinkHooks(candidate);
        return candidate;
    }

    async function applyReadingLayout() {
        if (!rendition || navigating || !book) return;
        navigating = true;
        const location = currentCfi || 0;
        const previous = rendition;
        try {
            // Destroy before rebuilding: epubjs nulls its viewport on
            // destroy, so the old rendition must be fully torn down
            // (and unreferenced) before its DOM is replaced.
            try { previous.destroy(); } catch {}
            if (rendition === previous) rendition = null;
            const candidate = buildRendition(activeMethod);
            for (const annotation of annotations) addHighlight(annotation.cfi_range, annotation.text);
            await candidate.display(location);
            applyTheme();
        } catch {
            let restored = false;
            try { if (rendition) { await rendition.display(0); restored = true; } } catch {}
            if (!restored) readerMessage = "Could not update the reading layout. Reopen the book to continue.";
        } finally {
            navigating = false;
        }
    }

    // ── Navigation ───────────────────────────────────────────────────────
    // Page turns must never fail silently: some spine items (fixed-layout
    // covers under a two-page spread) no-op inside rendition.next(), and a
    // hung turn would wedge `navigating` forever. Race a timeout, detect
    // the no-op by CFI, and fall back to displaying the adjacent section.

    // epub.js's task queue dies permanently when a queued task throws
    // synchronously: `run()`'s continuation chain stops with `running`
    // still true, so every later display() and even next() (also queued)
    // hang forever. This happens when a CFI can't be converted to a range
    // against the rendered DOM ("No startContainer found", thrown inside
    // _display). Wrap dequeue so a sync throw settles the chain and the
    // queue keeps flushing; the caller's own promise still hangs in that
    // case, which displayWithTimeout covers.
    function hardenRenditionQueue(candidate: any) {
        const queue = candidate?.q;
        if (!queue || queue.__libraryHardened) return;
        queue.__libraryHardened = true;
        const originalDequeue = queue.dequeue.bind(queue);
        queue.dequeue = () => {
            try {
                const result = originalDequeue();
                if (result && typeof (result as Promise<unknown>).then === "function") {
                    // Tasks can also hang without throwing (epub.js emits
                    // DISPLAY_ERROR without settling its promise): resolve
                    // the chain past them so the queue keeps flushing;
                    // the caller's own timeout handles the hang.
                    return Promise.race([
                        result,
                        new Promise((resolve) => setTimeout(() => resolve(undefined), 15000)),
                    ]);
                }
                return Promise.resolve(result);
            } catch {
                return Promise.resolve();
            }
        };
    }

    /** Race any promise with a timeout so epub.js hangs can't wedge us. */
    function raceTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
            promise.then(
                (value) => {
                    clearTimeout(timer);
                    resolve(value);
                },
                (error: unknown) => {
                    clearTimeout(timer);
                    reject(error instanceof Error ? error : new Error(String(error)));
                },
            );
        });
    }

    // rendition.display() can hang forever when a CFI resolves to a node
    // the paginator can't find: epub.js emits DISPLAY_ERROR without ever
    // settling the promise it returned. Race every display with a timeout
    // so navigation state can never wedge.
    function displayWithTimeout(target: string | number, ms = 6000): Promise<void> {
        return new Promise((resolve, reject) => {
            if (!rendition) {
                reject(new Error("Reader is not ready"));
                return;
            }
            const timer = setTimeout(() => reject(new Error("Display timed out")), ms);
            let task: Promise<unknown>;
            try {
                task = Promise.resolve(rendition.display(target as never));
            } catch (error) {
                clearTimeout(timer);
                reject(error instanceof Error ? error : new Error("Display failed"));
                return;
            }
            task.then(
                () => {
                    clearTimeout(timer);
                    resolve();
                },
                (error: unknown) => {
                    clearTimeout(timer);
                    reject(error instanceof Error ? error : new Error("Display failed"));
                },
            );
        });
    }

    /**
     * Pull settled truth straight from the rendition. Silent programmatic
     * seeks (scrollTo with silent=true) never emit relocated, and the
     * debounced event path can trail behind; after a navigation resolves,
     * currentLocation() is the authoritative position.
     */
    async function syncFromRendition() {
        if (!rendition) return;
        try {
            const location = rendition.currentLocation?.();
            if (location?.start?.cfi) processRelocated(location, rendition);
        } catch { /* transitional state; the next event will land */ }
    }

    /** Spine index encoded in a standard CFI (`/6/<n>` = item ⌈n/2⌉). */
    function sectionIndexFromCfi(cfi: string): number | null {        const match = /\/6\/(\d+)/.exec(cfi);
        if (!match) return null;
        const size = book?.sections?.size ?? 0;
        if (!size) return null;
        return Math.min(size - 1, Math.max(0, Math.round(Number(match[1]) / 2) - 1));
    }

    /**
     * Range CFIs (the comma form that cfiFromPercentage and highlight
     * ranges produce) hang this fork's locationOf, while the start
     * position resolves instantly and lands on the same paragraph.
     * Passes non-range CFIs through untouched.
     */
    function plainPositionCfi(cfi: string): string {
        if (!cfi || !cfi.includes(",")) return cfi;
        const match = /^(epubcfi\([^,]+)/.exec(cfi);
        return match ? `${match[1]})` : cfi;
    }

    /**
     * Pick a displayable position CFI for a range CFI by asking the
     * rendered view itself: try base+startRange (exact point, needed when
     * the range base is a bare step like `/4`), then the base alone.
     * locationOf is synchronous, so this costs microseconds.
     */
    function resolvablePositionCfi(cfi: string): string | null {
        if (!cfi || !cfi.includes(",")) return cfi;
        const comma = cfi.indexOf(",");
        const base = cfi.slice(0, comma);
        const rest = cfi.slice(comma + 1);
        const secondComma = rest.indexOf(",");
        const startPart = secondComma >= 0 ? rest.slice(0, secondComma) : rest;
        const view = (rendition as unknown as {
            manager?: { views?: { first?: () => { locationOf?: (target: string) => { left: number; top: number } | null } } };
        })?.manager?.views?.first?.();
        if (!view?.locationOf) return plainPositionCfi(cfi);
        // Forms to try, best first: the exact joined start point, the
        // start element without its character offset (lands within the
        // same element — fine for scrubbing), then the bare base.
        const elementOnly = startPart.replace(/\/\d+:\d+/g, "");
        const candidates = [
            startPart.length > 0 ? `${base}${startPart})` : null,
            elementOnly.length > 0 && elementOnly !== startPart ? `${base}${elementOnly})` : null,
            plainPositionCfi(cfi),
        ].filter((candidate): candidate is string => candidate !== null);
        for (const candidate of candidates) {
            try {
                const offset = view.locationOf(candidate);
                if (offset && (offset.left > 0 || offset.top > 0)) return candidate;
            } catch { /* try the next form */ }
        }
        return null;
    }

    async function advance(delta: 1 | -1) {
        if (!rendition || navigating) return;
        navigating = true;
        const beforeCfi = currentCfi;
        try {
            await Promise.race([
                delta > 0 ? rendition.next() : rendition.prev(),
                new Promise<never>((_, reject) =>
                    setTimeout(() => reject(new Error("Page turn timed out")), 8000),
                ),
            ]);
            // Relocation is debounced; give the settled event a moment to
            // update currentCfi before judging the turn a silent no-op.
            const deadline = Date.now() + 900;
            while (Date.now() < deadline && currentCfi === beforeCfi) {
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
            if (beforeCfi && currentCfi === beforeCfi) {
                // Silent turns can skip relocated entirely — read the
                // rendition directly before deciding the turn no-oped.
                await syncFromRendition();
            }
            if (beforeCfi && currentCfi === beforeCfi) {
                // Real no-op (fixed-layout covers no-op inside next()):
                // step to the adjacent section — clamped, never wrapped,
                // so a forward turn can never dump the reader back at the
                // start of the book.
                const section = book?.sections?.get?.(currentHref || 0);
                const size = book?.sections?.size ?? 0;
                if (section && size > 0) {
                    const target = section.index + delta;
                    if (target >= 0 && target < size) {
                        const adjacent = book?.sections?.get?.(target);
                        await displayWithTimeout(adjacent?.href ?? target);
                    } else {
                        readerMessage = delta > 0 ? "You're on the last page." : "You're on the first page.";
                    }
                }
            }
        } catch {
            readerMessage = "Could not turn the page. Try the contents panel.";
        } finally {
            navigating = false;
        }
    }
    async function next() { return advance(1); }
    async function prev() { return advance(-1); }
    function sectionIndexForPercent(percent: number): number {
        const size = book?.sections?.size ?? 0;
        if (!size) return 0;
        if (locationsReady && book.locations) {
            try {
                const cfi: string | undefined = book.locations.cfiFromPercentage(percent / 100);
                const match = /\/6\/(\d+)/.exec(cfi ?? "");
                if (match) return Math.min(size - 1, Math.max(0, Math.round(Number(match[1]) / 2) - 1));
            } catch {}
        }
        // Locations not generated yet: weight by observed page totals so
        // a huge final section doesn't own half the slider.
        const sections = [...(book?.sections?.values?.() ?? [])];
        const totals = sections.map((section) => sectionPageTotals.get(section.href) ?? 1);
        const sum = totals.reduce((total, known) => total + known, 0);
        let target = Math.round((percent / 100) * (sum - 1));
        for (let i = 0; i < sections.length; i++) {
            if (target < totals[i]) return i;
            target -= totals[i];
        }
        return size - 1;
    }


    // While dragging the scrubber, preview the destination chapter title
    // so release lands with intent instead of guesswork.
    function onScrubInput(percent: number) {
        scrubbing = true;
        scrubPercent = percent;
        wakeChrome();
        let label = "";
        try {
            const sectionIndex = sectionIndexForPercent(percent);
            const href = book?.sections?.get?.(sectionIndex)?.href ?? "";
            label = tocLabelForHref(href);
        } catch {}
        scrubPreview = label ? `${label} · ${percent}%` : `${percent}%`;
    }

    async function seekToPercent(percent: number) {
        if (!rendition) return;
        const target = Math.max(0, Math.min(100, percent));
        pendingSeekPercent = target;
        // A seek fired while another navigation is in flight would be
        // dropped silently; remember the latest target and run it when
        // the current one lands so the thumb never lies about position.
        if (navigating) {
            queuedSeekPercent = target;
            return;
        }
        const p = target / 100;
        try {
            // Seek purely on the rendition's own geometry: generated
            // location CFIs are unusable for display in this fork (they
            // hang or resolve to nothing), while the observed per-section
            // page totals plus the rendition's char-based percentage
            // converge on the target in a couple of hops.
            await seekByPercent(p);
        } catch {
            pendingSeekPercent = null;
            readerMessage = "Could not jump to that position.";
        } finally {
            const queued = queuedSeekPercent;
            queuedSeekPercent = null;
            if (queued !== null && queued !== target) void seekToPercent(queued);
        }
    }

    /**
     * Percent seek without generated location CFIs. The fork's
     * cfiFromPercentage output is unresolvable more often than not
     * (hangs or resolves to nothing), so aim with page geometry and
     * converge: jump, read the rendition's own char-based percentage,
     * correct the page estimate with the observed slope, repeat. Two or
     * three hops land within a spread of the target; no re-rendering
     * between hops when the section is already open.
     */
    async function seekByPercent(p: number) {
        if (!rendition || !book?.sections?.size) return;
        let targetPage: number | null = null;
        let usedPage: number | null = null;
        let usedPct: number | null = null;
        for (let attempt = 0; attempt < 4; attempt++) {
            const sections = [...book.sections.values()];
            const totals = sections.map((section) => sectionPageTotals.get(section.href) ?? 1);
            const sum = totals.reduce((total, known) => total + known, 0);
            if (sum <= 0) return;
            if (targetPage === null) targetPage = p * Math.max(sum - 1, 0);
            let sectionIdx = 0;
            let within = targetPage;
            while (sectionIdx < sections.length - 1 && within >= totals[sectionIdx]) {
                within -= totals[sectionIdx];
                sectionIdx++;
            }
            const section = sections[sectionIdx];
            try {
                if (currentHref !== section.href) {
                    // Opening the section also records its fresh page
                    // total (relocated fires during its layout). Section
                    // renders are heavy — outwait them, then give the
                    // debounced relocation a moment to record the total.
                    await displayWithTimeout(section.href ?? sectionIdx, 14000);
                    const deadline = Date.now() + 4000;
                    while (
                        Date.now() < deadline
                        && !sectionPageTotals.has(section.href ?? "")
                        && !navigating
                    ) {
                        await new Promise((resolve) => setTimeout(resolve, 120));
                    }
                    await syncFromRendition();
                }
                const manager = (rendition as unknown as {
                    manager?: {
                        moveTo?: (offset: { left: number; top: number }) => void;
                        layout?: { delta?: number; divisor?: number };
                        views?: { container?: HTMLElement };
                    };
                }).manager;
                const container = manager?.views?.container;
                const delta = manager?.layout?.delta ?? 0;
                const sectionTotal = sectionPageTotals.get(section.href ?? "") ?? totals[sectionIdx];
                if (manager?.moveTo && delta > 0 && container) {
                    // Aim by live scroll geometry: the container's actual
                    // scroll width is the section's real extent (recorded
                    // totals can be stale after re-layouts).
                    const maxScroll = Math.max(container.scrollWidth - container.clientWidth, delta);
                    const maxSpread = Math.max(Math.floor(maxScroll / delta), 1);
                    const freshTotals = sections.map((s) => sectionPageTotals.get(s.href) ?? 1);
                    let pagesBefore = 0;
                    for (let i = 0; i < sectionIdx; i++) pagesBefore += freshTotals[i];
                    const target = Math.max(0, Math.min(
                        targetPage - pagesBefore,
                        Math.max(sectionTotal - 1, 0),
                    ));
                    const spread = Math.round((target / Math.max(sectionTotal - 1, 1)) * maxSpread);
                    if (spread > 0) {
                        manager.moveTo({ left: spread * delta, top: 0 });
                    }
                }
            } catch {
                pendingSeekPercent = null;
                readerMessage = "Could not jump to that position.";
                return;
            }
            const location = (rendition as unknown as { currentLocation?: () => { start?: { percentage?: number; cfi?: string; href?: string; displayed?: { page?: { index?: number }; total?: number } } } }).currentLocation?.();
            let pct = location?.start?.percentage;
            if (typeof pct !== "number") {
                // Locations not generated yet: the fork reports no
                // percentage (its definition switches on when generation
                // lands). Converge on our geometry estimate instead of
                // stopping after the first hop.
                const st = location?.start;
                const href = (st?.href ?? "").split("#")[0] || "";
                const pageIndex = st?.displayed?.page?.index ?? 0;
                const pageTotal = st?.displayed?.total ?? 0;
                const idx = book.sections.get(href)?.index ?? sectionIdx;
                pct = estimatePercent(href, idx, pageIndex, pageTotal);
            }
            if (Math.abs(pct - p) < 0.015) break;
            const observedSum = sections
                .map((s) => sectionPageTotals.get(s.href) ?? 1)
                .reduce((total, known) => total + known, 0);
            if (usedPct !== null && usedPage !== null && Math.abs(pct - usedPct) > 1e-6) {
                const slope = (targetPage - usedPage) / (pct - usedPct);
                targetPage += (p - pct) * slope;
            } else {
                targetPage += (p - pct) * observedSum;
            }
            targetPage = Math.max(0, Math.min(observedSum - 1, targetPage));
            usedPage = targetPage;
            usedPct = pct;
        }
        await syncFromRendition();
    }

    async function gotoSectionIndex(index: number) {
        if (!rendition || navigating || !book?.sections?.size) return;
        navigating = true;
        try {
            await displayWithTimeout(Math.max(0, Math.min(index, book.sections.size - 1)));
        } catch {
            readerMessage = "Could not open this location.";
            pendingSeekPercent = null;
        } finally {
            navigating = false;
        }
    }

    function onKey(e: KeyboardEvent) {
        if (e.defaultPrevented || e.isComposing) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
            e.preventDefault();
            if (!isPdf && ready) togglePanel("search");
            return;
        }
        if (isPdf || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === "Escape") {
            e.preventDefault();
            if (showShortcutsHelp) {
                showShortcutsHelp = false;
            } else if (pendingHighlight) {
                clearPendingSelection();
            } else if (showSettings || showPanel) {
                showSettings = false;
                void closePanel();
            } else if (focusMode) {
                focusMode = false;
            } else {
                onClose();
            }
            return;
        }
        if (!ready || (e.target as Element | null)?.closest?.("input, select, textarea, [contenteditable]")) return;
        switch (e.key.toLowerCase()) {
            case "arrowright":
            case "pagedown": e.preventDefault(); void next(); break;
            case "arrowleft":
            case "pageup": e.preventDefault(); void prev(); break;
            case " ":
                // Space turns the page unless a button/link has focus, where
                // it keeps its native activation behaviour.
                if ((e.target as Element | null)?.closest?.("button, a")) return;
                e.preventDefault(); void next(); break;
            case "home": e.preventDefault(); if (!e.repeat) void gotoSectionIndex(0); break;
            case "end": e.preventDefault(); if (!e.repeat) void gotoSectionIndex(Number.MAX_SAFE_INTEGER); break;
            case "b": if (!e.repeat) void toggleBookmark(); break;
            case "t": if (!e.repeat) togglePanel("contents"); break;
            case "f": if (!e.repeat) toggleFocusMode(); break;
            case "+":
            case "=": e.preventDefault(); changeFontSize(1); break;
            case "-": e.preventDefault(); changeFontSize(-1); break;
            case "0": e.preventDefault(); settings.fontSize = 100; applyTheme(); saveSettings(); break;
            case "?": e.preventDefault(); showShortcutsHelp = !showShortcutsHelp; break;
        }
    }

    onMount(async () => {
        if (!isPdf) markPerformanceWorkflow("EPUB open");
        const profile = isPdf ? null : startPerformanceJourney("epub");
        renditionProfile = profile;
        profile?.stage("mounted");
        window.addEventListener("keydown", onKey);
        window.addEventListener("resize", scheduleLayoutRealign);
        helpKeyHandler = (event: KeyboardEvent) => {
            const target = event.target as Element | null;
            if (target?.closest?.("input, select, textarea, [contenteditable]")) return;
            if (event.key === "Escape" && showShortcutsHelp) {
                event.preventDefault();
                event.stopPropagation();
                showShortcutsHelp = false;
            } else if (event.key === "?") {
                event.preventDefault();
                event.stopPropagation();
                showShortcutsHelp = !showShortcutsHelp;
            }
        };
        // Capture phase: handling ?/Escape-for-the-sheet must not fall
        // through to the reader handlers below (Escape would also close
        // the reader itself).
        window.addEventListener("keydown", helpKeyHandler, true);
        syncAppTheme();
        window.addEventListener("library-theme-change", syncAppTheme);
        themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
        themeMedia.addEventListener("change", syncAppTheme);
        // Saved position loads in parallel with settings and the archive
        // open below, instead of serially after the spine is ready.
        const positionPromise = queryClient
            .fetchQuery(runtimeQueries.readingProgress(item.id))
            .then((saved) => saved?.location || "")
            .catch(() => "");
        await loadSettings();
        profile?.stage("reader state ready");
        report("reader-mounted", {
            origin: location.origin,
            secure_context: isSecureContext,
            cross_origin_isolated: crossOriginIsolated,
        });
        sessionStart = api.startReading(item.id).then(() => {
            sessionStarted = true;
        }).catch(() => {});
        const heartbeat = () => {
            if (document.visibilityState === "visible" && !idle) {
                void api.heartbeatReading(item.id).catch(() => {});
                activeSeconds += 30;
                if (activeSeconds >= 25 * 60 && !paceToastShown) {
                    paceToastShown = true;
                    toast("25 minutes in — nice pace.");
                }
            }
        };
        const markIdle = () => { idle = true; };
        const markActive = () => {
            idle = false;
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(markIdle, 5 * 60_000);
            heartbeat();
        };
        activityHandler = markActive;
        resumeActivity = markActive;
        heartbeatTimer = setInterval(heartbeat, 30_000);
        heartbeatHandler = () => { if (document.visibilityState === "visible") markActive(); else markIdle(); };
        document.addEventListener("visibilitychange", heartbeatHandler);
        for (const event of ["pointerdown", "keydown", "wheel"]) document.addEventListener(event, activityHandler);
        markActive();
        if (!viewer) return;
        const viewerElement = viewer;
        if (isPdf) {
            loading = false;
            return;
        }

        try {
            // Reuse the package warmed by the detail panel. This moves the
            // archive download and ZIP parse before the user presses Read.
            const warmed = await warmEpub(item.id);
            book = warmed.book;
            loadingStage = "Opening book…";
            await warmed.opening;
            profile?.stage("archive opened");
            await withTimeout(book.loaded.sections, 30000, "Loading EPUB spine");
            note("spine-ready");
            profile?.stage("spine ready");

            book.on("openFailed", (cause: unknown) => {
                if (mounted) {
                    loading = false;
                    fail(cause instanceof Error ? cause.message : "Unable to open this EPUB archive.");
                }
            });
            // Stage markers inside the library's own pipeline: section hooks
            // fire during Section.load/render, rendition hooks after the
            // chapter iframe loads. The last marker in a failure trace is
            // the call that never returned.
            try {
                book.sections.hooks?.content?.register(() => {
                    note("section-content");
                });
                book.sections.hooks?.serialize?.register(() => {
                    note("serialize");
                });
            } catch {}
            loadingStage = "Loading first chapter…";
            const firstSection = book.sections.get(0);
            if (!firstSection) throw new Error("This EPUB has no readable chapters.");
            let rawSaved = "";
            try { rawSaved = localStorage.getItem(`library:epub-position:${item.id}`) || ""; } catch {}
            const serverLocation = await positionPromise;
            profile?.stage("position restored");
            // Only well-formed CFIs are worth attempting; anything else goes
            // straight to the first page instead of erroring or hanging.
            const localPosition = rawSaved.indexOf("epubcfi(") === 0 ? rawSaved : "";
            const persistedPosition = serverLocation.indexOf("epubcfi(") === 0 ? serverLocation : "";
            let savedPosition = localPosition || persistedPosition;
            const opened = await openWithRenditionFallback({
                timeoutMs: 14000,
                onAttempt: ({ method, phase, elapsedMs, error: attemptError }) => {
                    report("rendition-attempt", {
                        method,
                        phase,
                        elapsed_ms: elapsedMs,
                        ...(attemptError ? { attempt_error: attemptError } : {}),
                        ...(phase === "timeout" || phase === "failure"
                            ? renditionDomState(viewerElement)
                            : {}),
                    });
                },
                create: (method: EpubRenditionMethod) => buildRendition(method),
                display: async (candidate, method) => {
                    loadingStage = savedPosition ? "Restoring position…" : "Opening first page…";
                    // Ground the rendition on a displayable target first:
                    // the section the saved CFI lives in (CFIs themselves
                    // can hang this fork's locationOf), else the first
                    // section. Then refine to the exact CFI best-effort.
                    const sectionIndex = savedPosition ? sectionIndexFromCfi(savedPosition) : null;
                    const anchorHref = sectionIndex !== null
                        ? book?.sections?.get?.(sectionIndex)?.href ?? 0
                        : 0;
                    await raceTimeout(candidate.display(anchorHref), 6000, "section");
                    if (savedPosition && sectionIndex !== null) {
                        try {
                            await raceTimeout(candidate.display(savedPosition), 3500, "resume");
                        } catch {
                            // Position precision lost; the section start is
                            // open and future relocations re-save progress.
                            report("resume-imprecise", { cfi: savedPosition, href: anchorHref });
                        }
                    }
                    note(`opened:${method}`);
                },
                dispose: (candidate) => {
                    try { candidate.destroy(); } catch {}
                    if (rendition === candidate) rendition = null;
                },
            });
            rendition = opened.rendition;
            activeMethod = opened.method;
            for (const annotation of annotations) addHighlight(annotation.cfi_range, annotation.text);
            // NOTE: this @intity/epub-js fork has no book.ready promise
            // (the original epubjs does) — navigation is awaited explicitly.
            book.loaded.navigation.then(() => {
                if (!mounted) return;
                contents = flattenContents(book.navigation?.toc || []);
                // Upgrade a filename/heading fallback to the TOC title now
                // that the navigation document has arrived.
                const tocLabel = tocLabelForHref(currentHref);
                if (tocLabel) currentChapter = tocLabel;
            }).catch(() => {});
            if (!mounted) return;
            ready = true;
            loading = false;
            wakeChrome();
            // Accurate percentages + scrubber seeking need the full CFI
            // map; generate it during idle time, off the opening path.
            const scheduleIdle = (window as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback?.bind(window);
            const generateLocations = () => {
                const startedAt = performance.now();
                book?.locations?.generate(1024)?.then(() => {
                    locationsReady = true;
                    report("locations-generated", {
                        durationMs: Math.round(performance.now() - startedAt),
                        size: book?.locations?.size ?? 0,
                    });
                })?.catch(() => {});
            };
            if (scheduleIdle) scheduleIdle(generateLocations, { timeout: 3000 });
            else setTimeout(generateLocations, 1200);
            requestAnimationFrame(() => profile?.stage("reader frame ready"));

            // Apply typography settings after display
            applyTheme();

            // Set viewer background
            const t = THEMES[effectiveTheme()];
            viewer.style.background = t.bg;

        } catch (e) {
            loading = false;
            // If we never got past displaying, find out which iframe load
            // methods this engine supports so the next build can use one.
            if (!trace.includes("relocated") && !trace.includes("rendered")) {
                loadingStage = "Diagnosing engine…";
                try {
                    const probe = await probeIframeMethods();
                    trace.push(`probe:${probe}`);
                } catch {
                    trace.push("probe:failed");
                }
            }
            fail(e instanceof Error ? e.message : "Unable to load this EPUB.");
        }

        resizeObserver = new ResizeObserver(() => {
            // A destroyed rendition has no viewport; never let a stale
            // resize callback surface as a page error during layout switches.
            try { rendition?.resize(viewer?.clientWidth, viewer?.clientHeight); } catch {}
        });
        resizeObserver.observe(viewer);
    });

    onDestroy(() => {
        mounted = false;
        if (chromeTimer) clearTimeout(chromeTimer);
        window.removeEventListener("keydown", onKey);
        window.removeEventListener("resize", scheduleLayoutRealign);
        if (layoutAlignTimer) clearTimeout(layoutAlignTimer);
        if (helpKeyHandler) window.removeEventListener("keydown", helpKeyHandler, true);
        window.removeEventListener("library-theme-change", syncAppTheme);
        themeMedia?.removeEventListener("change", syncAppTheme);
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (heartbeatHandler) document.removeEventListener("visibilitychange", heartbeatHandler);
        if (idleTimer) clearTimeout(idleTimer);
        if (activityHandler) for (const event of ["pointerdown", "keydown", "wheel"]) document.removeEventListener(event, activityHandler);
        resumeActivity = null;
        if (progressTimer) void syncEpubProgress().catch(() => {});
        resizeObserver?.disconnect();
        rendition?.destroy();
        releaseEpub(item.id);
        if (sessionStarted) {
            void api.stopReading(item.id).catch(() => {});
        } else {
            void sessionStart.then(() => api.stopReading(item.id)).catch(() => {});
        }
    });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -- pointer movement only wakes the chrome; it activates nothing -->
<div class="fixed inset-0 bg-surface-0 z-40 flex flex-col" role="dialog" tabindex="-1" aria-label={isPdf ? "PDF reader" : "EPUB reader"} onpointermove={onReaderPointerMove} onfocusin={wakeChrome}>
    {#if !focusMode}
    <!-- Reader header -->
    <div class="relative shrink-0">
    <div class="reader-controls relative flex flex-wrap items-center gap-1 px-2 py-2 border-b border-border bg-surface-1 shrink-0 transition-opacity duration-200 sm:gap-2 sm:px-4" class:opacity-0={chromeHidden} class:pointer-events-none={chromeHidden}>
        <button class="p-1.5 rounded hover:bg-surface-3 transition-colors shrink-0" title="Close (Esc)" aria-label="Close reader" onclick={onClose}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"
                ><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
        </button>
        <div class="min-w-0 flex-1 basis-[calc(100%-3.5rem)] sm:basis-auto">
            <div class="text-sm font-medium truncate">{item.title}</div>
            {#if ready}<div class="text-xs text-text-muted truncate">{currentChapter || `${currentPercent}% read`}</div>{/if}
        </div>
        {#if ready && atEnd}
            <button class="ui-button-primary px-3 py-1 text-xs" disabled={finishing} onclick={finishReading}>Finish reading</button>
        {/if}

        {#if !isPdf}
        <button
            class="p-1.5 rounded hover:bg-surface-3 transition-colors shrink-0"
            class:bg-surface-3={showPanel === "contents"}
            title="Contents (T)"
            aria-label="Table of contents"
            aria-expanded={showPanel === "contents"}
            aria-controls={showPanel === "contents" ? panelId : undefined}
            bind:this={contentsButton}
            disabled={!ready}
            onclick={() => togglePanel("contents")}
        >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="4" y1="6" x2="20" y2="6" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="18" x2="20" y2="18" /></svg>
        </button>
        <button class="p-1.5 rounded hover:bg-surface-3 transition-colors" class:bg-surface-3={showPanel === "search"} title="Find in book" aria-label="Find in book" aria-expanded={showPanel === "search"} disabled={!ready} onclick={() => togglePanel("search")}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/></svg></button>
        <button class="p-1.5 rounded hover:bg-surface-3 transition-colors" class:bg-surface-3={showPanel === "highlights"} title="Highlights" aria-label="Highlights" aria-expanded={showPanel === "highlights"} disabled={!ready} onclick={() => togglePanel("highlights")}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m9 11 6-6 4 4-6 6"/><path d="m5 19 4-4"/><path d="M4 21h16"/></svg></button>
        <button
            class="p-1.5 rounded hover:bg-surface-3 transition-colors shrink-0"
            class:bg-surface-3={showPanel === "bookmarks" || isBookmarked()}
            class:text-accent={isBookmarked()}
            title="Bookmark (B)"
            aria-label={isBookmarked() ? "Remove bookmark" : "Add bookmark"}
            disabled={!ready || !currentCfi}
            onclick={toggleBookmark}
        >
            <svg viewBox="0 0 24 24" width="18" height="18" fill={isBookmarked() ? "currentColor" : "none"} stroke="currentColor" stroke-width="1.5"><path d="M6 4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18l-6-3-6 3V4z" /></svg>
        </button>
        <button class="rounded px-2 py-1 text-xs text-text-secondary hover:bg-surface-3" aria-label="Show EPUB bookmarks" aria-expanded={showPanel === "bookmarks"} disabled={!ready} onclick={() => togglePanel("bookmarks")}>Saved {bookmarks.length}</button>
        <button
            class="p-1.5 rounded hover:bg-surface-3 transition-colors shrink-0"
            class:bg-surface-3={focusMode}
            title="Focus mode (F)"
            aria-label="Toggle focus mode"
            onclick={toggleFocusMode}
        >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" /></svg>
        </button>
        {/if}


        <!-- Settings gear -->
        {#if !isPdf}
        <button
            class="p-1.5 rounded hover:bg-surface-3 transition-colors shrink-0"
            class:bg-surface-3={showSettings}
            title="Settings"
            aria-label="Reader settings"
            aria-expanded={showSettings}
            aria-controls="reader-settings-panel"
            disabled={!ready}
            onclick={() => { showPanel = null; showSettings = !showSettings; }}
        >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"
                ><circle cx="12" cy="12" r="3" /><path
                    d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" /></svg>
        </button>
        {/if}


        {#if !isPdf}
        <button class="p-1.5 rounded hover:bg-surface-3 transition-colors shrink-0 disabled:opacity-30" title="Previous (←)" aria-label="Previous page" disabled={!ready || navigating} onclick={prev}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"
                ><polyline points="15 18 9 12 15 6" /></svg>
        </button>
        <button class="p-1.5 rounded hover:bg-surface-3 transition-colors shrink-0 disabled:opacity-30" title="Next (→)" aria-label="Next page" disabled={!ready || navigating} onclick={next}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"
                ><polyline points="9 18 15 12 9 6" /></svg>
        </button>
        {/if}
    </div>

    {#if idle}
        <div class="flex items-center justify-center gap-3 px-4 py-1.5 border-b border-border bg-surface-2 text-xs text-text-secondary shrink-0" role="status">
            <span>Reading paused after inactivity.</span>
            <button class="bg-ink text-on-ink px-2 py-0.5 text-xs font-medium" onclick={() => resumeActivity?.()}>Resume</button>
        </div>
    {/if}

    <!-- Settings panel (collapsible) -->
    {#if showSettings}
        <div id="reader-settings-panel" role="dialog" aria-label="Reader settings" style="transform-origin: top right" class="ui-popover absolute end-4 top-full z-40 mt-2 flex max-h-[min(70vh,34rem)] w-[min(94vw,46rem)] flex-wrap items-start gap-x-5 gap-y-2 overflow-y-auto rounded-2xl border border-border bg-surface-1/95 p-4 text-xs shadow-raised backdrop-blur">
            <!-- Font size -->
            <div class="flex items-center gap-1.5">
                <span class="ui-label text-text-muted">Font</span>
                <button class="w-6 h-6 flex items-center justify-center rounded bg-surface-2 hover:bg-surface-3 transition-colors disabled:opacity-30"
                    onclick={() => changeFontSize(-1)} disabled={settings.fontSize === FONT_SIZES[0]} title="Smaller font">A<span class="text-xs">−</span></button>
                <span class="w-10 text-center text-text-secondary tabular-nums">{settings.fontSize}%</span>
                <button class="w-6 h-6 flex items-center justify-center rounded bg-surface-2 hover:bg-surface-3 transition-colors disabled:opacity-30"
                    onclick={() => changeFontSize(1)} disabled={settings.fontSize === FONT_SIZES[FONT_SIZES.length - 1]} title="Larger font">A<span class="text-xs">+</span></button>
            </div>

            <div class="w-px h-5 bg-border shrink-0"></div>

            <!-- Font family -->
            <div class="flex items-center gap-1.5">
                <span class="ui-label text-text-muted">Face</span>
                <Select label="Font family" compact class="w-36" value={settings.fontFamily} options={[{ value: 'default', label: 'Default' }, { value: 'serif', label: 'Serif' }, { value: 'newsreader', label: 'Newsreader' }, { value: 'sans', label: 'Sans-serif' }, { value: 'mono', label: 'Monospace' }]} onchange={(value) => changeFontFamily(value)} />
            </div>

            <div class="w-px h-5 bg-border shrink-0"></div>

            <!-- Reading rhythm -->
            <div class="flex items-center gap-1.5">
                <span class="ui-label text-text-muted">Line</span>
                <button class="w-6 h-6 rounded bg-surface-2 hover:bg-surface-3 disabled:opacity-30" onclick={() => changeLineHeight(-1)} disabled={settings.lineHeight === LINE_HEIGHTS[0]} title="Tighter line spacing">−</button>
                <span class="w-8 text-center text-text-secondary tabular-nums">{settings.lineHeight}</span>
                <button class="w-6 h-6 rounded bg-surface-2 hover:bg-surface-3 disabled:opacity-30" onclick={() => changeLineHeight(1)} disabled={settings.lineHeight === LINE_HEIGHTS[LINE_HEIGHTS.length - 1]} title="Looser line spacing">+</button>
            </div>

            <div class="w-px h-5 bg-border shrink-0"></div>

            <div class="flex items-center gap-1.5">
                <span class="ui-label text-text-muted">Width</span>
                <button class="w-6 h-6 rounded bg-surface-2 hover:bg-surface-3 disabled:opacity-30" onclick={() => changeContentWidth(-1)} disabled={settings.contentWidth === CONTENT_WIDTHS[0]} title="Narrower text column">−</button>
                <span class="w-10 text-center text-text-secondary tabular-nums">{settings.contentWidth}</span>
                <button class="w-6 h-6 rounded bg-surface-2 hover:bg-surface-3 disabled:opacity-30" onclick={() => changeContentWidth(1)} disabled={settings.contentWidth === CONTENT_WIDTHS[CONTENT_WIDTHS.length - 1]} title="Wider text column">+</button>
            </div>

            <div class="w-px h-5 bg-border shrink-0"></div>

            <!-- Theme -->
            <div class="flex items-center gap-1.5">
                <span class="ui-label text-text-muted">Theme</span>
                <div class="flex gap-1">
                    {#each Object.entries(THEMES) as [name, t]}
                        <button class="w-6 h-6 rounded border-2 transition-transform hover:scale-110"
                            style="background: {t.bg}; border-color: {settings.theme === name ? 'var(--color-accent)' : 'transparent'}"
                            title={name.charAt(0).toUpperCase() + name.slice(1)}
                            onclick={() => changeTheme(name)}></button>
                    {/each}
                </div>
            </div>

            <div class="w-px h-5 bg-border shrink-0"></div>

            <!-- Layout: single / double page -->
            <div class="flex items-center gap-1.5">
                <span class="ui-label text-text-muted">Pages</span>
                <div class="flex bg-surface-2 rounded border border-border overflow-hidden">
                    <button class="px-2 py-1 transition-colors"
                        class:bg-surface-3={settings.spread === "none"} class:text-text-primary={settings.spread === "none"} class:text-text-secondary={settings.spread !== "none"}
                        onclick={() => { if (settings.spread !== "none") toggleSpread(); }} title="Single page" aria-pressed={settings.spread === "none"} disabled={navigating || settings.flow === "scrolled"}>1</button>
                    <button class="px-2 py-1 transition-colors"
                        class:bg-surface-3={settings.spread === "both"} class:text-text-primary={settings.spread === "both"} class:text-text-secondary={settings.spread !== "both"}
                        onclick={() => { if (settings.spread !== "both") toggleSpread(); }} title="Two pages" aria-pressed={settings.spread === "both"} disabled={navigating || settings.flow === "scrolled"}>2</button>
                </div>
            </div>

            <div class="w-px h-5 bg-border shrink-0"></div>

            <!-- Flow: paginated / scrolled -->
            <div class="flex items-center gap-1.5">
                <span class="ui-label text-text-muted">Scroll</span>
                <div class="flex bg-surface-2 rounded border border-border overflow-hidden">
                    <button class="px-2 py-1 transition-colors"
                        class:bg-surface-3={settings.flow === "paginated"} class:text-text-primary={settings.flow === "paginated"} class:text-text-secondary={settings.flow !== "paginated"}
                        onclick={() => { if (settings.flow !== "paginated") toggleFlow(); }} title="Paginated" aria-pressed={settings.flow === "paginated"} disabled={navigating}>Pages</button>
                    <button class="px-2 py-1 transition-colors"
                        class:bg-surface-3={settings.flow === "scrolled"} class:text-text-primary={settings.flow === "scrolled"} class:text-text-secondary={settings.flow !== "scrolled"}
                        onclick={() => { if (settings.flow !== "scrolled") toggleFlow(); }} title="Continuous scroll" aria-pressed={settings.flow === "scrolled"} disabled={navigating}>Scroll</button>
                </div>
            </div>
        </div>
    {/if}
    </div>

    <!-- Progress bar -->
    {#if ready}
        <div class="h-0.5 bg-surface-2 shrink-0">
            <div class="h-full w-full origin-left bg-ink transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]" style={`transform: scaleX(${currentPercent / 100})`}></div>
        </div>
        {#if !isPdf}
            <div class="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center px-4 transition-opacity duration-200" class:opacity-0={chromeHidden}>
                <div class="flex w-full max-w-xl items-center gap-3 rounded-full border border-border bg-surface-1/90 px-4 py-2 shadow-raised backdrop-blur" style:pointer-events={chromeHidden ? "none" : "auto"}>
                    <span class="min-w-0 flex-1 truncate text-xs text-text-secondary">{scrubPreview ?? currentChapter ?? "Reading"}</span>
                    <input bind:this={scrubInputEl} type="range" min="0" max="100" step="1" aria-label="Reading progress" class="reader-scrubber w-40 sm:w-56" oninput={(e) => onScrubInput(e.currentTarget.valueAsNumber)} onchange={(e) => { scrubPreview = null; scrubPercent = null; scrubbing = false; void seekToPercent(e.currentTarget.valueAsNumber); }} />
                    <span class="shrink-0 text-xs tabular-nums text-text-secondary">{scrubPercent ?? pendingSeekPercent ?? currentPercent}%</span>
                </div>
            </div>
        {/if}
    {/if}
    {/if}

    {#if readerMessage}<div role="status" class="px-4 py-2 text-xs text-error">{readerMessage}</div>{/if}
    {#if focusMode}
        <button class="absolute right-3 top-3 z-30 rounded border border-border bg-surface-1 px-3 py-2 text-xs shadow" onclick={toggleFocusMode}>Exit focus mode</button>
    {/if}

    {#if pendingHighlight}
        <div
            class="absolute z-30 w-[min(22rem,calc(100vw-1.5rem))] rounded-xl border border-border bg-surface-1 p-3 text-xs shadow-raised"
            class:left-3={!pendingPos}
            class:bottom-3={!pendingPos}
            style={pendingPos ? (pendingPos.below ? `left:${pendingPos.x}px;top:${pendingPos.y + 10}px;` : `left:${pendingPos.x}px;bottom:${window.innerHeight - pendingPos.y + 10}px;`) : undefined}
        >
            {#if lookupResult}
                <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0">
                        <p class="text-sm font-medium text-text-primary">{lookupResult.word}{#if lookupResult.phonetic} <span class="font-normal text-text-muted">{lookupResult.phonetic}</span>{/if}</p>
                        {#if lookupResult.definition}
                            <p class="mt-0.5 text-text-muted italic">{lookupResult.partOfSpeech ?? ""}</p>
                            <p class="mt-1 leading-relaxed text-text-secondary">{lookupResult.definition}</p>
                        {:else}
                            <p class="mt-1 text-text-secondary">{lookupResult.error}</p>
                        {/if}
                    </div>
                    <button class="shrink-0 rounded-md p-1 text-text-muted transition-colors hover:bg-surface-3 hover:text-text-primary" aria-label="Back to selection actions" onclick={() => (lookupResult = null)}>
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>
                    </button>
                </div>
                <div class="mt-2.5 flex gap-1.5">
                    <a class="ui-button px-2.5 py-1.5" href={`https://dictionary.cambridge.org/dictionary/english/${encodeURIComponent(lookupResult.word)}`} target="_blank" rel="noopener noreferrer">Open in Cambridge Dictionary</a>
                </div>
            {:else}
                <p class="line-clamp-3 leading-relaxed text-text-secondary italic">“{pendingHighlight.text}”</p>
                <textarea
                    bind:value={pendingNote}
                    rows="2"
                    placeholder="Add a note (optional)"
                    aria-label="Highlight note"
                    class="ui-field mt-2 w-full resize-none text-xs"
                ></textarea>
                <div class="mt-2 flex flex-wrap items-center gap-1.5">
                    <button class="ui-button-primary px-2.5 py-1.5" disabled={savingHighlight} onclick={confirmHighlight}>{savingHighlight ? "Saving…" : "Save highlight"}</button>
                    <button class="ui-button px-2.5 py-1.5" onclick={async () => { try { await navigator.clipboard.writeText(pendingHighlight!.text); toast("Selection copied"); } catch { toast("Copy failed"); } }}>Copy</button>
                    <button class="ui-button px-2.5 py-1.5" disabled={lookupLoading} onclick={() => void lookupWord()}>{lookupLoading ? "Looking up…" : "Define"}</button>
                    <button class="ui-button px-2.5 py-1.5" onclick={() => { searchQuery = pendingHighlight!.text.trim().slice(0, 80); clearPendingSelection(); void togglePanel("search"); void searchBook(); }}>Find in book</button>
                    <button class="ml-auto rounded-md p-1.5 text-text-muted transition-colors hover:bg-surface-3 hover:text-text-primary" aria-label="Dismiss selection" title="Dismiss" onclick={clearPendingSelection}>
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                    </button>
                </div>
            {/if}
        </div>
    {/if}

    {#snippet panelContent()}
            <div class="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
                <div>
                    <div class="text-sm font-medium">{panelTitle}</div>
                    <div class="text-xs text-text-muted">{showPanel === "contents" ? `${contents.length} sections` : showPanel === "bookmarks" ? `${bookmarks.length} saved` : showPanel === "highlights" ? `${annotations.length} saved` : "Search all chapters"}</div>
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
                {#if showPanel === "contents"}
                    {#if contents.length === 0}
                        <div class="p-4 text-xs text-text-muted">This book does not provide a table of contents.</div>
                    {:else}
                        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -- arrow-key roving focus across the chapter buttons -->
                        <nav aria-label="Book chapters" onkeydown={onTocKeydown}>
                            {#each contents as entry, index}
                                {#if entry.href}
                                    <button class="w-full text-left py-2 pe-3 rounded text-sm text-text-secondary hover:bg-surface-3 aria-current:bg-surface-3 aria-current:text-text-primary wrap-anywhere"
                                        style:padding-inline-start={`${0.75 + Math.min(entry.depth, 5) * 0.75}rem`}
                                        aria-current={index === activeContentsIndex ? "location" : undefined}
                                        disabled={navigating} onclick={() => displayLocation(entry.href)}>{entry.label}</button>
                                {:else}
                                    <div class="py-2 text-sm text-text-muted wrap-anywhere"
                                        style:padding-inline-start={`${0.75 + Math.min(entry.depth, 5) * 0.75}rem`}>{entry.label}</div>
                                {/if}
                            {/each}
                        </nav>
                    {/if}
                {:else if showPanel === "search"}
                    <form class="p-2" onsubmit={(event) => { event.preventDefault(); void searchBook(); }}><input class="ui-field w-full text-xs" bind:value={searchQuery} aria-label="Search EPUB text" placeholder="Find text in this book" /><button class="ui-button-primary mt-2 w-full px-3 py-1.5 text-xs" disabled={searching || !searchQuery.trim()} type="submit">{searching ? 'Searching…' : 'Find'}</button></form>
                    {#if searchError}<div class="p-4 text-xs text-error" role="status">{searchError}</div>{/if}
                    {#if searchedQuery && searchedQuery === searchQuery.trim()}
                    {#if searchResults.length === 0}<div class="p-4 text-xs text-text-muted" role="status">No matches found.</div>{/if}
                    {#each searchResults as result (result.cfi)}<button class="w-full px-3 py-2 text-left text-xs text-text-secondary hover:bg-surface-3" onclick={() => displayLocation(result.cfi, { searchMatch: true })}>{result.excerpt}</button>{/each}
                    {/if}
                {:else if showPanel === "highlights"}
                    {#if annotations.length === 0}<div class="p-4 text-xs text-text-muted">Select text in the book, then choose Save highlight.</div>{:else}{#each annotations as annotation (annotation.id)}<div class="group flex items-start gap-1 rounded hover:bg-surface-3"><button class="min-w-0 flex-1 px-3 py-2 text-left text-xs text-text-secondary" onclick={() => displayLocation(annotation.cfi_range)}>{annotation.text}{#if annotation.note}<span class="mt-0.5 block text-text-muted italic">“{annotation.note}”</span>{/if}</button><button class="p-2 text-text-muted opacity-0 hover:text-error group-hover:opacity-100" title="Remove highlight" aria-label="Remove highlight" onclick={() => void removeHighlight(annotation.cfi_range)}>×</button></div>{/each}{/if}
                {:else if bookmarks.length === 0}
                    <div class="p-4 text-xs text-text-muted">Press B or use the bookmark button to save this page.</div>
                {:else}
                    {#each bookmarks as bookmark}
                        <div class="flex items-center gap-1 rounded hover:bg-surface-3 group">
                            <button class="flex-1 min-w-0 text-left px-3 py-2 text-xs text-text-secondary hover:text-text-primary truncate" onclick={() => displayLocation(bookmark.cfi)}>
                                <div class="truncate">{bookmark.label}</div>
                                <div class="text-xs text-text-muted">{bookmark.percent}%</div>
                            </button>
                            <button class="p-2 text-text-muted hover:text-error opacity-0 group-hover:opacity-100" title="Remove bookmark" aria-label="Remove bookmark" onclick={() => removeBookmark(bookmark.cfi)}>
                                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></svg>
                            </button>
                        </div>
                    {/each}
                {/if}
            </div>
    {/snippet}

    {#if isPdf}
        <div class="relative min-h-0 flex-1">
            <div class="absolute inset-0">
                <PdfReader {item} {onClose} onReady={handlePdfReady} onProgress={handlePdfProgress} />
            </div>
        </div>
    {:else}
        <ReaderWorkspace panel={showPanel ? panelContent : undefined} {panelId} {panelTitle} onDismiss={closePanel}>
        {#if error}
            <div class="flex flex-col items-center justify-center h-full text-error text-sm p-8 text-center gap-2">
                <div>Unable to load this EPUB.</div>
                <div class="text-xs text-text-muted max-w-md">{error}</div>
                <button class="rounded bg-surface-2 px-3 py-1.5 text-xs text-text-primary hover:bg-surface-3" onclick={copyDiagnostics}>
                    {copiedDiagnostics ? "Diagnostics copied" : "Copy diagnostics"}
                </button>
            </div>
        {:else if loading}
            <div class="absolute inset-0 flex items-center justify-center pointer-events-none px-6" aria-busy="true">
                <div class="w-full max-w-md">
                    <div class="mx-auto aspect-[3/4] max-h-[54vh] w-auto animate-pulse rounded-md bg-surface-2"></div>
                    <p class="mt-4 text-center text-xs text-text-muted" role="status">{loadingStage}</p>
                </div>
            </div>
        {/if}
            <div class="h-full w-full" style:background={THEMES[effectiveTheme()].bg}>
                <!-- Inline styles only: epubjs overwrites this element's
                     className with its flow classes ("scrolled ltr"),
                     which wiped the Tailwind mx-auto centering and left
                     the page column glued to the left edge. -->
                <div bind:this={viewer} style={`width:100%;height:100%;margin:0 auto;max-width:${settings.contentWidth * (settings.flow === "paginated" && settings.spread === "both" ? 2 : 1)}px`}></div>
            </div>
        </ReaderWorkspace>
    {/if}

    {#if showShortcutsHelp}
        <div class="absolute inset-0 z-50 flex items-center justify-center p-4">
            <button type="button" class="absolute inset-0 bg-black/45" aria-label="Close shortcuts" onclick={() => (showShortcutsHelp = false)}></button>
            <div
                role="dialog"
                tabindex="-1"
                aria-modal="true"
                aria-label="Reader shortcuts"
                class="ui-popover relative max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl border border-border bg-surface-1 p-5 shadow-raised"
            >
                <div class="flex items-center justify-between">
                    <h3 class="text-sm font-medium">Reader shortcuts</h3>
                    <button class="rounded-md p-1.5 text-text-secondary transition-colors hover:bg-surface-3 hover:text-text-primary" aria-label="Close shortcuts" onclick={() => (showShortcutsHelp = false)}>
                        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                    </button>
                </div>
                <div class="mt-4 space-y-0.5 text-sm">
                    {#each [
                        { keys: '→ / Space / PgDn', label: 'Next page' },
                        { keys: '← / PgUp', label: 'Previous page' },
                        { keys: 'Home / End', label: 'First / last page or section' },
                        { keys: 'T', label: 'Table of contents' },
                        { keys: 'B', label: 'Bookmark this page' },
                        { keys: 'Ctrl/⌘ F', label: 'Find in book' },
                        { keys: '+ / −', label: isPdf ? 'Zoom in / out' : 'Larger / smaller text' },
                        { keys: '0', label: isPdf ? 'Reset zoom' : 'Reset text size to 100%' },
                        ...(isPdf ? [] : [{ keys: 'F', label: 'Focus mode (EPUB only)' }]),
                        { keys: '?', label: 'This shortcuts sheet' },
                        { keys: 'Esc', label: 'Close panel, sheet, or reader' },
                    ] as shortcut (shortcut.label)}
                        <div class="flex items-center justify-between gap-3 rounded-md px-1 py-1.5">
                            <span class="text-text-secondary">{shortcut.label}</span>
                            <kbd class="shrink-0 rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-text-secondary">{shortcut.keys}</kbd>
                        </div>
                    {/each}
                </div>
                <p class="mt-3 text-xs text-text-muted">In the contents panel, ↑ and ↓ move between chapters.</p>
            </div>
        </div>
    {/if}
</div>

<style>
    .reader-scrubber {
        accent-color: var(--link);
        cursor: pointer;
    }
    .reader-controls :global(button) {
        min-width: 24px;
        min-height: 24px;
    }
    @media (pointer: coarse) {
        .reader-controls :global(button) {
            min-width: 44px;
            min-height: 44px;
        }
    }
</style>
