<script lang="ts">
  import { onMount } from 'svelte';
  import type { AppSettings } from '$lib/api';
  import {
    CONTENT_WIDTHS,
    DEFAULT_READER_PREFERENCES,
    FONT_SIZES,
    LINE_HEIGHTS,
    PDF_ZOOMS,
    loadReaderPreferences,
    saveReaderPreferences,
  } from '$lib/readerPreferences';

  let { settings, onClose, onSave, onSavePageSize, onSaveReading, embedded = false, initialSection = 'library', hideHeader = false }: {
    settings: AppSettings;
    onClose?: () => void;
    onSave: (directories: string[], pageSize: number) => Promise<void>;
    // Page size is a display preference: it saves immediately on change,
    // with no rescan. Only folder changes go through onSave + rescan.
    onSavePageSize?: (pageSize: number) => Promise<void>;
    onSaveReading: (preferences: typeof DEFAULT_READER_PREFERENCES) => Promise<void>;
    embedded?: boolean;
    initialSection?: 'library' | 'reading' | 'about';
    hideHeader?: boolean;
  } = $props();

  // svelte-ignore state_referenced_locally -- initialSection is mount-only by design; the parent remounts per section
  let section = $state<'library' | 'reading' | 'about'>(initialSection);
  let directories = $state<string[]>([]);
  let newDirectory = $state('');
  let catalogPageSize = $state(24);
  let saving = $state(false);
  let error = $state('');
  let readingSaved = $state(false);
  let savingReading = $state(false);
  let pageSizeSaved = $state(false);
  let readerPreferences = $state({ ...DEFAULT_READER_PREFERENCES });
  const foldersDirty = $derived(JSON.stringify(directories) !== JSON.stringify(settings.scan_directories));
  let pageSizeNoteTimer: ReturnType<typeof setTimeout> | undefined;

  async function changePageSize(value: number) {
    catalogPageSize = value;
    pageSizeSaved = false;
    if (!onSavePageSize) return;
    try {
      await onSavePageSize(value);
      pageSizeSaved = true;
      if (pageSizeNoteTimer) clearTimeout(pageSizeNoteTimer);
      pageSizeNoteTimer = setTimeout(() => { pageSizeSaved = false; }, 2500);
    } catch {
      error = 'Could not save books per page.';
    }
  }

  onMount(() => {
    directories = [...settings.scan_directories];
    // Saved default; falls back to the same 24 the catalog itself uses.
    catalogPageSize = settings.catalog_page_size || 24;
    readerPreferences = settings.reading_preferences || loadReaderPreferences();
  });

  let readingError = $state('');
  let readingNoteTimer: ReturnType<typeof setTimeout> | undefined;

  // Reading preferences save instantly on every change (matching the
  // in-reader gear popover) — there is no separate Save button.
  async function persistReading() {
    savingReading = true;
    readingError = '';
    try {
      await onSaveReading({ ...readerPreferences });
      saveReaderPreferences(readerPreferences);
      readingSaved = true;
      if (readingNoteTimer) clearTimeout(readingNoteTimer);
      readingNoteTimer = setTimeout(() => { readingSaved = false; }, 2500);
    } catch {
      readingError = 'Could not save reading preferences.';
    } finally {
      savingReading = false;
    }
  }

  function setReadingField<K extends keyof typeof readerPreferences>(key: K, value: (typeof readerPreferences)[K]) {
    readerPreferences[key] = value;
    void persistReading();
  }

  function stepReading(key: 'fontSize' | 'lineHeight' | 'contentWidth' | 'pdfZoom', values: readonly number[], delta: number) {
    const current = readerPreferences[key];
    const index = values.indexOf(current);
    const next = values[Math.max(0, Math.min(values.length - 1, (index < 0 ? 0 : index) + delta))];
    if (next !== current) setReadingField(key, next as (typeof readerPreferences)[typeof key]);
  }

  function resetReadingPreferences() {
    readerPreferences = { ...DEFAULT_READER_PREFERENCES };
    void persistReading();
  }

  function addDirectory() {
    const path = newDirectory.trim();
    if (!path || directories.includes(path)) return;
    directories = [...directories, path];
    newDirectory = '';
    error = '';
  }

  async function save() {
    if (directories.length === 0) {
      error = 'Keep at least one folder in your library.';
      return;
    }
    saving = true;
    error = '';
    try {
      await onSave(directories, catalogPageSize);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'Could not save settings.';
    } finally {
      saving = false;
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class={hideHeader ? 'w-full' : embedded ? 'flex h-full items-center justify-center' : 'fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-5 backdrop-blur-[2px]'} onclick={() => !embedded && onClose?.()} onkeydown={(event) => !embedded && event.key === 'Escape' && onClose?.()}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class={hideHeader ? 'flex w-full flex-col' : embedded ? 'flex h-full min-h-[32rem] w-full flex-col bg-surface-0' : 'ui-dialog flex h-[min(620px,88vh)] w-full max-w-3xl overflow-hidden rounded-2xl border border-border bg-surface-0 shadow-sm'} role={embedded ? undefined : 'dialog'} aria-modal={embedded ? undefined : 'true'} aria-label="Settings" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={(event) => { event.stopPropagation(); if (!embedded && event.key === 'Escape') onClose?.(); }}>
    <aside class:hidden={embedded} class="w-44 shrink-0 border-r border-border bg-surface-1 p-3">
      <div class="px-2 pt-1 pb-4 text-base font-semibold">Settings</div>
      <nav class="space-y-1" aria-label="Settings sections">
        <button class="w-full rounded-lg px-2.5 py-2 text-left text-sm" class:bg-surface-3={section === 'library'} class:text-text-primary={section === 'library'} class:hover:bg-surface-3={section !== 'library'} onclick={() => section = 'library'}>Library</button>
        <button class="w-full rounded-lg px-2.5 py-2 text-left text-sm" class:bg-surface-3={section === 'reading'} class:text-text-primary={section === 'reading'} class:hover:bg-surface-3={section !== 'reading'} onclick={() => section = 'reading'}>Reading</button>
        <button class="w-full rounded-lg px-2.5 py-2 text-left text-sm" class:bg-surface-3={section === 'about'} class:text-text-primary={section === 'about'} class:hover:bg-surface-3={section !== 'about'} onclick={() => section = 'about'}>About</button>
      </nav>
    </aside>

    <section class="min-w-0 flex-1 flex flex-col">
      {#if !hideHeader}<header class="shrink-0 border-b border-border px-6" class:h-14={!embedded}>
        <div class="flex h-14 items-center">
          {#if embedded}
            <h2 class="mr-8 text-lg font-semibold">Settings</h2>
            <nav class="flex h-full items-center gap-1" aria-label="Settings sections">
              {#each [['library', 'Library'], ['reading', 'Reading'], ['about', 'About']] as tab}
                <button class="h-full border-b-2 px-3 text-sm" class:border-accent={section === tab[0]} class:text-text-primary={section === tab[0]} class:border-transparent={section !== tab[0]} class:text-text-muted={section !== tab[0]} onclick={() => section = tab[0] as typeof section}>{tab[1]}</button>
              {/each}
            </nav>
          {:else}<h2 class="text-sm font-semibold capitalize">{section}</h2>{/if}
        <div class="flex-1"></div>
        {#if onClose}<button class="rounded-lg p-1.5 text-text-muted hover:bg-surface-2 hover:text-text-primary" aria-label="Close settings" onclick={onClose}>✕</button>{/if}
        </div>
      </header>{/if}

      <!-- Route-embedded (hideHeader) the page owns spacing; panel padding
           here would inset Library/Reading vs General/Shortcuts. -->
      <div class={hideHeader ? 'flex-1 overflow-y-auto' : 'flex-1 overflow-y-auto p-6'}>
        {#snippet settingLabel(label: string, sub: string)}
          <div class="min-w-0 flex-1">
            <p class="text-sm font-medium">{label}</p>
            <p class="mt-0.5 text-xs leading-4 text-text-muted">{sub}</p>
          </div>
        {/snippet}
        {#snippet stepperRow(label: string, sub: string, valueText: string, canMinus: boolean, canPlus: boolean, onMinus: () => void, onPlus: () => void)}
          <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            {@render settingLabel(label, sub)}
            <div class="flex shrink-0 items-center gap-1">
              <button type="button" class="grid size-8 place-items-center rounded-lg border border-border bg-surface-2 text-sm hover:bg-surface-3 disabled:opacity-35" disabled={!canMinus} aria-label={`Decrease ${label}`} onclick={onMinus}>−</button>
              <span class="w-16 text-center text-sm tabular-nums">{valueText}</span>
              <button type="button" class="grid size-8 place-items-center rounded-lg border border-border bg-surface-2 text-sm hover:bg-surface-3 disabled:opacity-35" disabled={!canPlus} aria-label={`Increase ${label}`} onclick={onPlus}>+</button>
            </div>
          </div>
        {/snippet}
        {#snippet segmentedRow(label: string, sub: string, options: { value: string; label: string }[], current: string, onPick: (value: string) => void, disabled = false)}
          <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            {@render settingLabel(label, sub)}
            <div class="flex shrink-0 flex-wrap justify-end gap-0.5 rounded-full border border-border bg-surface-2/70 p-1 shadow-sm" role="group" aria-label={label}>
              {#each options as option}
                <button type="button" class="rounded-full px-3 py-1.5 text-xs font-medium transition-colors {current === option.value ? 'bg-surface-3 text-text-primary shadow-sm' : 'text-text-secondary hover:text-text-primary'} disabled:opacity-40" aria-pressed={current === option.value} {disabled} onclick={() => onPick(option.value)}>{option.label}</button>
              {/each}
            </div>
          </div>
        {/snippet}
        {#if section === 'library'}
          <div class={embedded ? 'max-w-4xl' : 'max-w-xl'}>
            <h3 class="text-lg font-semibold">Your library folders</h3>
            <p class="mt-1 text-sm leading-5 text-text-secondary">Library watches these folders recursively for PDFs and ebooks. Changes stay on this device.</p>

            <div class="mt-6 max-w-3xl overflow-hidden rounded-xl border border-border bg-surface-1">
              {#each directories as directory, index}
                <div class="flex items-center gap-3 px-4 py-3" class:border-b={index < directories.length - 1} class:border-border={index < directories.length - 1}>
                  <svg class="shrink-0 text-text-muted" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 6.5h6l2 2h10v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 9h18"/></svg>
                  <span class="min-w-0 flex-1 truncate text-sm" title={directory}>{directory}</span>
                  <button class="rounded-md px-2 py-1 text-xs text-text-muted hover:bg-error/15 hover:text-error" aria-label={`Remove ${directory}`} onclick={() => directories = directories.filter((_, i) => i !== index)}>Remove</button>
                </div>
              {/each}
              {#if directories.length === 0}
                <div class="px-4 py-8 text-center text-sm text-text-muted">No folders selected</div>
              {/if}
            </div>

            <form class="mt-3 flex max-w-3xl gap-2" onsubmit={(event) => { event.preventDefault(); addDirectory(); }}>
              <input class="min-w-0 flex-1 rounded-lg border border-border bg-surface-1 px-3 py-2 text-sm outline-none focus:border-accent" bind:value={newDirectory} placeholder={settings.platform === 'windows' ? 'C:\\Users\\you\\Books' : '/Users/you/Books'} aria-label="Folder path" />
              <button class="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm hover:bg-surface-3" type="submit">Add folder</button>
            </form>
            <p class="mt-2 text-xs text-text-muted">Folder picker support will arrive with the signed macOS and Windows shells; paths are validated before saving.</p>

            <div class="mt-3 flex max-w-3xl flex-wrap items-center gap-3">
              <p class="min-w-0 flex-1 text-xs {error ? 'text-error' : 'text-text-muted'}" role="status">
                {#if error}{error}{:else if foldersDirty}Unsaved folder changes — saving rescans your library.{:else}Folders are saved.{/if}
              </p>
              {#if onClose}<button class="rounded-lg px-3 py-2 text-sm text-text-secondary hover:bg-surface-2" onclick={onClose}>Cancel</button>{/if}
              <button class="ui-button-primary px-4 py-2 text-sm disabled:opacity-40" disabled={saving || !foldersDirty} onclick={save}>{saving ? 'Saving…' : 'Save folders & rescan'}</button>
            </div>

            <h3 class="mt-10 text-lg font-semibold">Catalog</h3>
            <p class="mt-1 text-sm leading-5 text-text-secondary">Display preferences for All Library. These apply instantly — no rescan needed.</p>
            <div class="mt-4 max-w-3xl divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-1">
              <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div class="min-w-0 flex-1">
                  <label for="catalog-page-size" class="text-sm font-medium">Books per page</label>
                  <p class="mt-0.5 text-xs leading-4 text-text-muted">How many books All Library shows on each page.</p>
                </div>
                <span class="text-xs text-text-muted" role="status">{pageSizeSaved ? 'Saved' : ''}</span>
                <select id="catalog-page-size" class="w-40 shrink-0 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm" value={catalogPageSize} onchange={(event) => void changePageSize(Number(event.currentTarget.value))}>
                  {#each [12, 24, 36, 48, 60, 96] as value}<option value={value}>{value}</option>{/each}
                </select>
              </div>
            </div>
          </div>
        {:else if section === 'reading'}
          <div class={embedded ? 'max-w-4xl' : 'max-w-xl'}>
            <h3 class="text-lg font-semibold">Reading preferences</h3>
            <p class="mt-1 text-sm leading-5 text-text-secondary">Defaults used whenever a PDF or EPUB opens. Changes save immediately; the in-reader controls adjust the same preferences for the current book.</p>

            <h4 class="ui-label mt-8 text-text-muted">EPUB</h4>
            <div class="mt-2 max-w-3xl divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-1">
              <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                {@render settingLabel('Typeface', 'Book text font. Newsreader is optimized for screens.')}
                <select id="reader-font" class="w-44 shrink-0 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm" value={readerPreferences.fontFamily} onchange={(event) => setReadingField('fontFamily', event.currentTarget.value as typeof readerPreferences.fontFamily)}>
                  <option value="default">IBM Plex Serif</option><option value="sans">Inter</option><option value="serif">Serif</option><option value="newsreader">Newsreader</option><option value="mono">Monospace</option>
                </select>
              </div>
              {@render stepperRow('Text size', 'Scales book text relative to the publisher size.', `${readerPreferences.fontSize}%`, readerPreferences.fontSize !== FONT_SIZES[0], readerPreferences.fontSize !== FONT_SIZES[FONT_SIZES.length - 1], () => stepReading('fontSize', FONT_SIZES, -1), () => stepReading('fontSize', FONT_SIZES, 1))}
              {@render stepperRow('Line spacing', 'Vertical rhythm between lines of book text.', `${readerPreferences.lineHeight}`, readerPreferences.lineHeight !== LINE_HEIGHTS[0], readerPreferences.lineHeight !== LINE_HEIGHTS[LINE_HEIGHTS.length - 1], () => stepReading('lineHeight', LINE_HEIGHTS, -1), () => stepReading('lineHeight', LINE_HEIGHTS, 1))}
              {@render stepperRow('Text column', 'Maximum width of the reading column on wide screens.', `${readerPreferences.contentWidth}px`, readerPreferences.contentWidth !== CONTENT_WIDTHS[0], readerPreferences.contentWidth !== CONTENT_WIDTHS[CONTENT_WIDTHS.length - 1], () => stepReading('contentWidth', CONTENT_WIDTHS, -1), () => stepReading('contentWidth', CONTENT_WIDTHS, 1))}
              {@render segmentedRow('EPUB theme', 'Paper color for books. Match app follows your app appearance.', [{ value: 'auto', label: 'Match app' }, { value: 'light', label: 'Light' }, { value: 'sepia', label: 'Sepia' }, { value: 'dark', label: 'Dark' }, { value: 'black', label: 'Black' }], readerPreferences.theme, (value) => setReadingField('theme', value as typeof readerPreferences.theme))}
              {@render segmentedRow('Page flow', 'Pages turn one screen at a time; Scroll flows through the whole book.', [{ value: 'paginated', label: 'Pages' }, { value: 'scrolled', label: 'Scroll' }], readerPreferences.flow, (value) => setReadingField('flow', value as typeof readerPreferences.flow))}
              {@render segmentedRow('Page spread', 'Two pages side by side in paginated mode on wide screens.', [{ value: 'none', label: 'Single' }, { value: 'both', label: 'Two pages' }], readerPreferences.spread, (value) => setReadingField('spread', value as typeof readerPreferences.spread), readerPreferences.flow === 'scrolled')}
            </div>

            <h4 class="ui-label mt-8 text-text-muted">PDF</h4>
            <div class="mt-2 max-w-3xl divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-1">
              {@render stepperRow('PDF zoom', 'Opening zoom for PDFs. Fit-width stays available in the toolbar.', `${readerPreferences.pdfZoom}%`, readerPreferences.pdfZoom !== PDF_ZOOMS[0], readerPreferences.pdfZoom !== PDF_ZOOMS[PDF_ZOOMS.length - 1], () => stepReading('pdfZoom', PDF_ZOOMS, -1), () => stepReading('pdfZoom', PDF_ZOOMS, 1))}
            </div>

            <div class="mt-4 flex max-w-3xl flex-wrap items-center gap-3">
              <p class="min-w-0 flex-1 text-xs {readingError ? 'text-error' : 'text-text-muted'}" role="status">
                {#if readingError}{readingError}{:else if savingReading}Saving…{:else if readingSaved}Saved.{/if}
              </p>
              <button class="rounded-lg px-3 py-2 text-sm text-text-secondary hover:bg-surface-2" onclick={resetReadingPreferences}>Reset defaults</button>
            </div>
          </div>
        {:else}
          <div class={embedded ? 'max-w-4xl' : 'max-w-xl'}>
            <h3 class="text-lg font-semibold">Library</h3>
            <p class="mt-1 text-sm text-text-secondary">A private, local-first home for books and papers.</p>
            <div class="mt-6 grid grid-cols-[110px_1fr] gap-y-3 text-sm">
              <span class="text-text-muted">Version</span><span>{settings.version}</span>
              <span class="text-text-muted">Platform</span><span class="capitalize">{settings.platform}</span>
              <span class="text-text-muted">Storage</span><span>On this device</span>
            </div>
          </div>
        {/if}
      </div>

      <!-- Actions live with their groups above (folders save/rescan in
           Library, instant-save status + reset in Reading) — no footer bar. -->
    </section>
  </div>
</div>
