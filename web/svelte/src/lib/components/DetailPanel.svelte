<script lang="ts">
  import { onMount } from 'svelte';
  import { fade, fly } from 'svelte/transition';
  import { api, type ContentIndexState, type Item, type MetadataEvidence, type MetadataSuggestion, type ReadingProgress, type ReadingSession } from '$lib/api';
  import { invalidate } from '$lib/queryInvalidation';
  import { queryClient } from '$lib/queryClient';
  import { runtimeQueries } from '$lib/runtimeQueries';
  import { warmEpubOnIntent } from '$lib/epubCache';
  import { fileExt, formatSize, purposeColor, stripHtml } from '$lib/utils';
  import { toast } from '$lib/toast.svelte';
  import { reducedMotion } from '$lib/motion';
  import MetadataEditor from './MetadataEditor.svelte';

  let {
    item,
    progress,
    sessions,
    onOpen,
    onDelete,
    onRead,
    onSaved,
    onProgressChanged,
    isQueued,
    onQueueChanged,
    hideEvidenceUi = false,
    researchForm = false
  }: {
    item: Item | null;
    progress: ReadingProgress | null;
    sessions: ReadingSession[];
    onOpen: (item: Item) => void;
    onDelete: (item: Item) => void;
    onRead: (item: Item) => void;
    onSaved: (updated: Item) => void;
    onProgressChanged: () => void;
    isQueued: boolean;
    onQueueChanged: () => void;
    /** Research mode: evidence/suggestions UI lives on the dedicated
     *  metadata screen later; skip both the fetches and the sections. */
    hideEvidenceUi?: boolean;
    /** Research form-first detail: metadata editor expanded at top,
     *  reading-state/file-facts/preview sections hidden. */
    researchForm?: boolean;
  } = $props();

  let editInput = $state({ percent: 0, page: 0, pages: 0 });
  // Covers and the first-page preview are separate resources with separate fallbacks.
  let coverFailed = $state(false);
  let previewFailed = $state(false);
  let previewLoaded = $state(false);
  // The fill springs to its value shortly after mount.
  let barsMounted = $state(false);
  let metadataEvidence = $state<MetadataEvidence[]>([]);
  let relatedCopies = $state<Item[]>([]);
  let contentIndex = $state<ContentIndexState | null>(null);
  let indexingContent = $state(false);
  let suggestions = $state<MetadataSuggestion[]>([]);
  let enriching = $state(false);
  let grobidConfigured = $state(false);

  $effect(() => {
    if (item) { coverFailed = false; previewFailed = false; previewLoaded = false; barsMounted = false; }
  });

  $effect(() => {
    const id = item?.id;
    metadataEvidence = [];
    relatedCopies = [];
    contentIndex = null;
    suggestions = [];
    if (!id) return;
    let cancelled = false;
    if (hideEvidenceUi) {
      void Promise.all([queryClient.fetchQuery(runtimeQueries.itemRelated(id)), queryClient.fetchQuery(runtimeQueries.itemContentIndex(id))])
        .then(([nextRelated, nextContentIndex]) => {
          if (!cancelled) { relatedCopies = nextRelated; contentIndex = nextContentIndex; }
        })
        .catch(() => { /* older runtimes can still show the ordinary metadata */ });
    } else {
      void Promise.all([queryClient.fetchQuery(runtimeQueries.itemEvidence(id)), queryClient.fetchQuery(runtimeQueries.itemRelated(id)), queryClient.fetchQuery(runtimeQueries.itemContentIndex(id)), queryClient.fetchQuery(runtimeQueries.itemSuggestions(id)), queryClient.fetchQuery(runtimeQueries.settings())])
        .then(([nextEvidence, nextRelated, nextContentIndex, nextSuggestions, settings]) => {
          if (!cancelled) {
            metadataEvidence = nextEvidence;
            relatedCopies = nextRelated;
            contentIndex = nextContentIndex;
            suggestions = nextSuggestions;
            grobidConfigured = Boolean(settings.grobid_configured);
          }
        })
        .catch(() => { /* older runtimes can still show the ordinary metadata */ });
    }
    return () => { cancelled = true; };
  });

  $effect(() => {
    if (progress) {
      editInput = { percent: progress.progress_percent, page: progress.current_page, pages: progress.total_pages };
    } else if (item) {
      editInput = { percent: 0, page: 0, pages: 0 };
    }
  });

  onMount(() => undefined);

  $effect(() => {
    if (item) {
      const handle = requestAnimationFrame(() => (barsMounted = true));
      return () => cancelAnimationFrame(handle);
    }
  });

  const previewUrl = $derived(item ? `/api/file/${item.id}` : '');
  const thumbnailUrl = $derived(item ? `/api/thumbnail/${item.id}` : '');
  const ext = $derived(item ? fileExt(item.filename) : '');
  const readable = $derived(ext === 'pdf' || ext === 'epub');
  const tags = $derived(item ? item.tags.split(',').map((t) => t.trim()).filter(Boolean) : []);

  // Brief opens with no pages read and under a minute logged are noise in
  // the history list (they rendered as bare "9/26/2026 — 0m" rows).
  const meaningfulSessions = $derived(sessions.filter((s) => (s.duration_seconds || 0) >= 60 || !!s.pages_read));
  const lastSession = $derived(meaningfulSessions[0] ?? null);
  const totalMinutes = $derived(Math.round(meaningfulSessions.reduce((sum, s) => sum + (s.duration_seconds || 0), 0) / 60));

  function friendlyDate(iso: string) {
    const date = new Date(iso);
    return Number.isFinite(date.getTime())
      ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
      : '';
  }

  function relativeDay(iso: string) {
    const days = Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 30) return `${days} days ago`;
    return friendlyDate(iso);
  }

  function formatDuration(minutes: number) {
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours}h ${rest}m` : `${hours}h`;
  }

  function sessionSummary(session: ReadingSession | null) {
    if (!session) return null;
    const minutes = Math.round((session.duration_seconds || 0) / 60);
    if (minutes <= 0 && !session.pages_read) return null;
    return `${minutes}m${session.pages_read ? ` · ${session.pages_read} pages` : ''}`;
  }

  function clampPercent(value: number) {
    return Math.min(100, Math.max(2, value));
  }

  function sourceLabel(source: MetadataEvidence['source']) {
    return ({
      pdf_embedded: 'PDF metadata',
      pdf_first_pages: 'PDF first pages',
      epub_opf: 'EPUB metadata',
      filename: 'Filename',
      ocr: 'OCR',
      grobid: 'GROBID',
      crossref: 'Crossref',
      open_library: 'Open Library',
      manual: 'Manual correction'
    })[source];
  }
  async function indexDocument(ocr = false) {
    if (!item || indexingContent) return;
    indexingContent = true;
    try {
      const result = await api.indexContent(item.id, ocr);
      await invalidate.item(item.id);
      contentIndex = await queryClient.fetchQuery(runtimeQueries.itemContentIndex(item.id));
      toast(result.status === 'needs_ocr' ? 'This PDF appears image-only. Run OCR to search it.' : `Indexed ${result.chunks} text sections`);
    } catch (e) { console.error(e); toast('Could not index this document'); }
    finally { indexingContent = false; }
  }
  async function copyCitation() {
    if (!item) return;
    const authors = (item.authors || '').split(';').map((s) => s.trim()).filter(Boolean);
    const authorPart = authors.length ? authors.join(', ') : 'Unknown author';
    const yearPart = item.year ? ` (${item.year})` : '';
    const tail = item.doi
      ? ` https://doi.org/${item.doi}`
      : item.isbn
        ? ` ISBN ${item.isbn}`
        : item.publisher
          ? ` ${item.publisher}`
          : '';
    const citation = `${authorPart}${yearPart}. ${item.title}.${tail}`;
    try {
      await navigator.clipboard.writeText(citation);
      toast('Citation copied');
    } catch {
      toast('Could not copy citation');
    }
  }

  async function findMetadata() {
    if (!item || enriching) return;
    enriching = true;
    try {
      const result = await api.enrich(item.id, true);
      suggestions = result.suggestions;
      await invalidate.item(item.id);
      toast(result.saved ? `Found ${result.saved} metadata suggestions` : 'No reliable metadata match found');
    } catch (e) { console.error(e); toast('Metadata lookup was unavailable'); }
    finally { enriching = false; }
  }
  async function resolveSuggestion(suggestion: MetadataSuggestion, apply: boolean) {
    try {
      const updated = await api.resolveSuggestion(suggestion.id, apply);
      suggestions = suggestions.filter((entry) => entry.id !== suggestion.id);
      if (item) await invalidate.item(item.id);
      if (updated) onSaved(updated);
      toast(apply ? `${suggestion.field} applied` : 'Suggestion dismissed');
    } catch (e) { console.error(e); toast('Could not update suggestion'); }
  }
  async function extractGrobid() {
    if (!item || enriching) return;
    enriching = true;
    try {
      const result = await api.extractGrobid(item.id);
      suggestions = result.suggestions;
      await invalidate.item(item.id);
      toast(result.saved ? `GROBID found ${result.saved} suggestions` : 'GROBID found no usable header metadata');
    } catch (e) { console.error(e); toast('GROBID extraction was unavailable'); }
    finally { enriching = false; }
  }

  async function updateProgress() {
    if (!item) return;
    try {
      await api.updateProgress(item.id, {
        progress_percent: editInput.percent, current_page: editInput.page, total_pages: editInput.pages
      });
      await invalidate.reading(item.id);
      onProgressChanged();
      toast('Progress updated');
    } catch (e) { console.error(e); }
  }
  async function addToQueue() {
    if (!item || isQueued) return;
    try {
      await api.addToQueue({ item_id: item.id, title: item.title, author: item.authors });
      await invalidate.queue();
      onQueueChanged();
      toast(`Added “${item.title}” to the queue`);
    } catch (e) { console.error(e); }
  }
  async function finishBook() {
    if (!item) return;
    try { await api.finishReading(item.id); await invalidate.reading(item.id); await invalidate.queue(); onProgressChanged(); toast('Marked as finished'); } catch (e) { console.error(e); }
  }
</script>

{#if item}
  <div class="flex h-full flex-col">
    {#key item.id}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling of the preview) -->
    <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain" role="region" aria-label="Item details" tabindex="0"
      in:fade={{ duration: reducedMotion() ? 0 : 150 }}>
      <div class="preview-identity flex items-start gap-4 border-b border-border px-4 py-4" in:fly={{ y: 6, duration: reducedMotion() ? 0 : 200 }}>
        {#if readable && !coverFailed}
          <img src={thumbnailUrl} alt="" class="aspect-[2/3] w-20 shrink-0 rounded-md border border-border bg-surface-1 object-cover shadow-sm" onerror={() => (coverFailed = true)} />
        {:else}
          <div class="aspect-[2/3] w-20 shrink-0 rounded-md border border-border bg-surface-2"></div>
        {/if}
        <div class="min-w-0 flex-1 pt-0.5">
          <h2 class="preview-title wrap-anywhere text-[16px] font-semibold leading-snug tracking-[-0.01em] text-text-primary">{item.title}</h2>
          <div class="mt-1 wrap-anywhere text-[13px] text-text-secondary">{item.authors || 'Unknown author'}{item.year ? ` · ${item.year}` : ''}</div>
          <div class="mt-2.5 flex flex-wrap gap-1.5">
            <span class="type-pill" class:paper={item.type === 'paper'} class:book={item.type === 'book'} class:ebook={item.type === 'ebook'}>{item.type}</span>
            {#if item.purpose}<span class="rounded-full px-2 py-0.5 text-[11px] {purposeColor(item.purpose)}">{item.purpose}</span>{/if}
            {#if item.category}<span class="rounded-full bg-surface-3 px-2 py-0.5 text-[11px] text-text-secondary">{item.category}</span>{/if}
            {#each tags.slice(0, 3) as tag}
              <span class="rounded-full border border-border bg-surface-2 px-2 py-0.5 text-[11px] text-text-muted">#{tag}</span>
            {/each}
          </div>
        </div>
      </div>

      <div class="preview-actions flex flex-wrap items-start gap-2 border-b border-border px-4 py-3">
        {#if readable}
          <button class="ui-button-primary compact-action flex-1 justify-center" title="Read (r)" onpointerenter={() => warmEpubOnIntent(item)} onfocus={() => warmEpubOnIntent(item)} onclick={() => { warmEpubOnIntent(item); onRead(item); }}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 3h6a4 4 0 014 4v14a3 3 0 00-3-3H2z" /><path d="M22 3h-6a4 4 0 00-4 4v14a3 3 0 013-3h7z" /></svg>
            Read
          </button>
        {:else}
          <button class="ui-button-primary compact-action" title="Open (o)" onclick={() => onOpen(item)}>Open</button>
        {/if}
        <details class="min-w-0">
          <summary class="ui-button compact-action cursor-pointer">More actions<svg aria-hidden="true" class="more-chevron" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6" /></svg></summary>
          <div class="mt-1 grid gap-0.5 rounded-lg border border-border bg-surface-1 p-1">
            {#if readable}
              <button class="secondary-action rounded-sm" title="Open (o)" onclick={() => onOpen(item)}>Open file</button>
            {/if}
            {#if !isQueued}
              <button class="secondary-action rounded-sm" onclick={addToQueue}>Add to queue</button>
            {:else}
              <span class="px-2 py-1 text-xs text-success" role="status">Queued</span>
            {/if}
            {#if ext === 'pdf' || ext === 'epub'}
              <button class="secondary-action rounded-sm" disabled={indexingContent} onclick={() => indexDocument(contentIndex?.status === 'needs_ocr')}>
                {#if indexingContent}Indexing…{:else if contentIndex?.status === 'indexed' || contentIndex?.status === 'truncated'}Re-index text{:else if contentIndex?.status === 'needs_ocr'}Run OCR{:else}Index text{/if}
              </button>
            {/if}
            <button class="secondary-action rounded-sm text-error" title="Delete (d)" onclick={() => onDelete(item)}>Delete</button>
          </div>
        </details>
      </div>

      <!-- Scrolling body -->
      <div>
        {#if !researchForm}
        <!-- Reading state -->
        <section class="border-b border-border p-4">
          <div class="mb-2 flex items-center justify-between">
            <span class="text-xs uppercase tracking-wider text-text-muted">Reading state</span>
            {#if progress && progress.status !== 'unread'}
              <span class="ui-stamp">{progress.status}</span>
            {/if}
          </div>
          {#if progress && progress.status !== 'unread'}
            <div class="flex items-center gap-2.5">
              <div class="progress-track h-2 flex-1" role="progressbar" aria-valuenow={Math.round(progress.progress_percent)} aria-valuemin="0" aria-valuemax="100" aria-label={`Progress in ${item.title}`}>
                <div class="progress-fill" style:transform={barsMounted ? `scaleX(${clampPercent(progress.progress_percent) / 100})` : 'scaleX(0)'}></div>
              </div>
              <span class="shrink-0 text-sm font-semibold tabular-nums text-text-primary">{Math.round(progress.progress_percent)}%</span>
            </div>
            {#if lastSession}
              <p class="mt-1.5 text-xs text-text-muted">Last read {relativeDay(lastSession.started_at)}{sessionSummary(lastSession) ? ` · ${sessionSummary(lastSession)}` : ''}</p>
            {/if}
          {:else if meaningfulSessions.length > 0}
            <p class="text-xs text-text-muted">Opened {relativeDay(meaningfulSessions[0].started_at)} · {formatDuration(totalMinutes)} read across {meaningfulSessions.length} session{meaningfulSessions.length === 1 ? '' : 's'} — no progress saved yet.</p>
          {:else}
            <p class="text-xs text-text-muted">Not started yet — opening the reader begins a session.</p>
          {/if}

          <!-- Manual progress lives behind a quiet disclosure -->
          <details class="group mt-2">
            <summary class="flex cursor-pointer select-none items-center gap-1.5 rounded-md py-1 text-xs text-text-secondary transition-colors hover:text-text-primary">
              <svg class="disc-chevron" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              Adjust progress
            </summary>
            <div class="mt-2 space-y-3 rounded-lg border border-border bg-surface-1 p-3">
              <div>
                <div class="flex items-center justify-between">
                  <label for="percent" class="text-xs text-text-muted">Progress</label>
                  <span class="text-xs tabular-nums text-text-secondary">{Math.round(editInput.percent || 0)}%</span>
                </div>
                <input
                  id="percent"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  class="progress-slider mt-1.5 w-full"
                  bind:value={editInput.percent}
                  oninput={() => { if (editInput.pages > 0) editInput.page = Math.round((editInput.pages * (editInput.percent || 0)) / 100); }}
                />
              </div>
              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label for="page" class="text-xs text-text-muted">Current page</label>
                  <input
                    id="page"
                    type="number"
                    min="0"
                    bind:value={editInput.page}
                    class="ui-field mt-1 text-xs"
                    oninput={() => { if (editInput.pages > 0) editInput.percent = Math.round(((editInput.page || 0) / editInput.pages) * 100); }}
                  />
                </div>
                <div>
                  <label for="total" class="text-xs text-text-muted">Total pages</label>
                  <input id="total" type="number" min="0" bind:value={editInput.pages} class="ui-field mt-1 text-xs" />
                </div>
              </div>
              <div class="flex gap-2 pt-0.5">
                <button class="ui-button-primary flex-1 px-3 py-1.5 text-xs" onclick={updateProgress}>Update progress</button>
                <button class="rounded-lg px-3 py-1.5 text-xs text-success bg-success/15 transition-colors hover:bg-success/25" onclick={finishBook}>Mark finished</button>
              </div>
            </div>
          </details>

          {#if meaningfulSessions.length > 1}
            <div class="mt-3 border-t border-border pt-2">
              <p class="mb-1.5 text-[11px] uppercase tracking-wider text-text-muted">Earlier sessions</p>
              {#each meaningfulSessions.slice(1, 4) as s}
                <div class="py-0.5 text-xs text-text-secondary">
                  {relativeDay(s.started_at)}{sessionSummary(s) ? ` — ${sessionSummary(s)}` : ''}
                </div>
              {/each}
            </div>
          {/if}
        </section>
        {/if}

        {#if !researchForm}
        <!-- File facts -->
        <section class="border-b border-border p-4 text-xs text-text-muted">
          <h3 class="ui-label mb-2.5 text-text-muted">Details</h3>
          <div class="break-words text-xs leading-relaxed text-text-secondary" title={item.filename}>{item.filename}</div>
          <div class="mt-1 line-clamp-2 break-all text-[11px] leading-relaxed" title={item.path}>{item.path}</div>
          <div class="mt-1">{formatSize(item.size)} · added {friendlyDate(item.added_at)}</div>
          {#if item.doi || item.isbn || item.arxiv_id}
            <div class="mt-2.5 flex flex-wrap gap-1.5">
              {#if item.doi}<span class="max-w-full break-all rounded-full border border-border bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-text-secondary">DOI {item.doi}</span>{/if}
              {#if item.isbn}<span class="max-w-full break-all rounded-full border border-border bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-text-secondary">ISBN {item.isbn}</span>{/if}
              {#if item.arxiv_id}<span class="max-w-full break-all rounded-full border border-border bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-text-secondary">arXiv {item.arxiv_id}</span>{/if}
            </div>
          {/if}
          <div class="mt-2">
            <button class="ui-button px-2.5 py-1 text-xs" onclick={copyCitation}>Copy citation</button>
          </div>
          {#if relatedCopies.length > 0}
            <div class="mt-2 text-warning">{relatedCopies.length} related {relatedCopies.length === 1 ? 'copy' : 'copies'} found</div>
          {/if}
          {#if item.description}
            <h4 class="ui-label mt-4 text-text-muted">About</h4>
            <p class="mt-1.5 text-[13px] leading-relaxed text-text-secondary line-clamp-4">{stripHtml(item.description)}</p>
          {/if}
          {#if !hideEvidenceUi}
          <div class="mt-3 border-t border-border pt-3">
            <span class="ui-label text-text-muted">Online metadata suggestions</span>
            <p class="mt-1.5 text-xs leading-relaxed text-text-secondary">Uses Crossref and Open Library only when you click. A DOI/ISBN is preferred; otherwise the title and author are sent for a match.{#if grobidConfigured && ext === 'pdf'} GROBID sends this PDF to the endpoint configured by you, only when clicked.{/if}</p>
            <div class="mt-2.5 flex flex-wrap gap-1.5">
              {#if grobidConfigured && ext === 'pdf'}
                <button class="ui-button px-3 py-1.5 text-xs whitespace-nowrap" disabled={enriching} onclick={extractGrobid}>{enriching ? 'Extracting…' : 'Extract with GROBID'}</button>
              {/if}
              <button class="ui-button-primary px-3 py-1.5 text-xs whitespace-nowrap" disabled={enriching} onclick={findMetadata}>{enriching ? 'Looking up…' : 'Find metadata online'}</button>
            </div>
            {#if suggestions.length > 0}
              <div class="mt-3 space-y-2">
                {#each suggestions as suggestion (suggestion.id)}
                  <div class="rounded-lg border border-border bg-surface-1 p-2.5">
                    <div class="flex items-center justify-between gap-2">
                      <span class="font-mono text-xs uppercase tracking-wide text-text-muted">{suggestion.field} · {suggestion.source}</span>
                      <span class="flex shrink-0 items-center gap-1.5">
                        <span class="h-1 w-12 overflow-hidden rounded-full bg-surface-3" aria-hidden="true"><span class="block h-full bg-ink" style:width={`${Math.round(suggestion.confidence * 100)}%`}></span></span>
                        <span class="text-xs tabular-nums text-text-secondary">{Math.round(suggestion.confidence * 100)}%</span>
                      </span>
                    </div>
                    <p class="mt-1.5 text-sm text-text-primary {suggestion.field === 'doi' || suggestion.field === 'isbn' ? 'break-all font-mono text-xs leading-relaxed' : 'break-words'}">{suggestion.value}</p>
                    <div class="mt-2 flex items-center gap-1.5">
                      <button class="ui-button-primary px-2.5 py-1 text-xs" onclick={() => resolveSuggestion(suggestion, true)}>Apply</button>
                      <button class="ui-button px-2.5 py-1 text-xs" onclick={() => resolveSuggestion(suggestion, false)}>Dismiss</button>
                    </div>
                  </div>
                {/each}
              </div>
            {/if}
          </div>
          {#if metadataEvidence.length > 0}
            <details class="mt-2">
              <summary class="flex cursor-pointer items-center gap-1.5 rounded-md py-1 text-text-secondary transition-colors hover:text-text-primary">
                <svg class="disc-chevron" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                Metadata evidence ({metadataEvidence.length})
              </summary>
              <div class="mt-1.5 space-y-1">
                {#each metadataEvidence as candidate}
                  <div class="flex items-start justify-between gap-2">
                    <span class="min-w-0 truncate" title={candidate.value}>{candidate.field}: {candidate.value}</span>
                    <span class="shrink-0">{sourceLabel(candidate.source)} · {Math.round(candidate.confidence * 100)}%</span>
                  </div>
                {/each}
              </div>
            </details>
          {/if}
          {/if}
        </section>

        {/if}

        <!-- Editable metadata: expanded form in Research, collapsed elsewhere -->
        <section class="border-b border-border p-4">
          {#if researchForm}
            <h3 class="ui-label text-text-muted">Edit metadata</h3>
            <div class="research-form-fields mt-2">
              <MetadataEditor {item} onSaved={onSaved} initiallyEditing />
            </div>
          {:else}
          <details>
            <summary class="flex cursor-pointer select-none items-center gap-1.5 rounded-md py-1 text-xs text-text-secondary transition-colors hover:text-text-primary">
              <svg class="disc-chevron" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              Edit metadata
            </summary>
            <div class="mt-2">
              <MetadataEditor {item} onSaved={onSaved} />
            </div>
          </details>
          {/if}
        </section>

        <!-- First-page preview -->
        {#if !researchForm && readable && !previewFailed}
          <section class="flex flex-col items-center p-4 pb-6">
            <div class="relative aspect-[3/4] w-full max-w-60 overflow-hidden rounded-md border border-border bg-surface-2" aria-busy={!previewLoaded}>
              {#if !previewLoaded}<div class="absolute inset-0 animate-pulse bg-surface-2" aria-hidden="true"></div>{/if}
              <img
                src={previewUrl}
                alt={`Preview of ${item.title}`}
                class="absolute inset-0 h-full w-full object-contain transition-opacity duration-200"
                class:opacity-0={!previewLoaded}
                onload={() => (previewLoaded = true)}
                onerror={() => (previewFailed = true)}
              />
            </div>
            <div class="mt-2 text-xs text-text-muted">First page · press r to read</div>
          </section>
        {:else if ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)}
          <section class="flex items-center justify-center p-4 pb-6">
            <div class="relative aspect-[3/4] w-full max-w-60 overflow-hidden rounded-md border border-border bg-surface-2" aria-busy={!previewLoaded}>
              {#if !previewLoaded}<div class="absolute inset-0 animate-pulse bg-surface-2" aria-hidden="true"></div>{/if}
              <img
                src={previewUrl}
                alt={item.title}
                class="absolute inset-0 h-full w-full object-contain transition-opacity duration-200"
                class:opacity-0={!previewLoaded}
                onload={() => (previewLoaded = true)}
              />
            </div>
          </section>
        {/if}
      </div>
    </div>
    {/key}
  </div>
{:else}
  <div class="flex flex-col items-center justify-center h-full text-text-muted">
    <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1" class="mb-4 opacity-30">
      <path d="M4 19.5A2.5 2.5 0 016.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z"/>
    </svg>
    <div class="text-sm">Select an item from the list</div>
    <div class="text-xs mt-1 text-text-muted">Press ? for keyboard shortcuts</div>
  </div>
{/if}

<style>
  .compact-action { min-height: 1.75rem; padding: 0.25rem 0.625rem; font-size: 0.75rem; }
  /* Research form variant: denser fields than the default editor. */
  .research-form-fields :global(label) { font-size: 11px; margin-bottom: 2px; }
  .research-form-fields :global(.ui-field) { padding: 6px 9px; font-size: 13px; line-height: 1.35; }
  summary::-webkit-details-marker { display: none; }
  summary::marker { content: ""; }
  .more-chevron { flex-shrink: 0; transition: transform 200ms var(--ease-out, ease); }
  details[open] .more-chevron { transform: rotate(180deg); }
  .disc-chevron { flex-shrink: 0; transition: transform 200ms var(--ease-out, ease); }
  details[open] .disc-chevron { transform: rotate(90deg); }
  .progress-slider { accent-color: var(--link); cursor: pointer; }
  .secondary-action {
    padding: 0.25rem 0.5rem;
    text-align: start;
    font-size: 0.75rem;
  }
  .secondary-action:hover { background: var(--surface-3); }
  .secondary-action:disabled { opacity: 0.55; }
  .preview-identity {
    background: var(--surface-1);
  }
  .preview-title {
    font-family: var(--font-sans);
    font-size: 1.0625rem;
    font-weight: 600;
  }
</style>
