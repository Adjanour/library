/**
 * PDF engine warm-up: pdf.js and its viewer bundle are heavy dynamic
 * imports. Loading them on hover/focus intent (see BookCard) moves the
 * ~300ms engine cost off the moment the reader opens. The viewer bundle
 * reads its symbols from `globalThis.pdfjsLib`, so that must be set
 * before the viewer module evaluates — encapsulated here, shared with
 * PdfReader's own mount path.
 */
let enginePromise: Promise<{ pdfjs: any; viewer: any }> | null = null;

export function warmPdfEngine(): Promise<{ pdfjs: any; viewer: any }> {
    enginePromise ??= (async () => {
        const pdfjs = await import("pdfjs-dist");
        (globalThis as any).pdfjsLib = pdfjs;
        const [viewer] = await Promise.all([
            import("pdfjs-dist/web/pdf_viewer.mjs"),
            import("pdfjs-dist/web/pdf_viewer.css"),
        ]);
        return { pdfjs, viewer };
    })();
    return enginePromise;
}

export function warmPdfOnIntent(item: { id: number; filename: string }): void {
    if (!item.filename.toLowerCase().endsWith(".pdf")) return;
    void warmPdfEngine().catch(() => {});
}
