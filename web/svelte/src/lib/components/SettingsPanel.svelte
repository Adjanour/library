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

  async function saveReadingPreferences() {
    savingReading = true;
    try {
      await onSaveReading(readerPreferences);
      saveReaderPreferences(readerPreferences);
      readingSaved = true;
    } finally {
      savingReading = false;
    }
  }

  function resetReadingPreferences() {
    readerPreferences = { ...DEFAULT_READER_PREFERENCES };
    readingSaved = false;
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

            <h3 class="mt-8 text-lg font-semibold">Catalog page size</h3>
            <p class="mt-1 text-sm leading-5 text-text-secondary">How many books All Library shows per page.</p>
            <div class="mt-4 flex max-w-3xl items-center justify-between rounded-xl border border-border bg-surface-1 px-4 py-3 text-sm">
              <label for="catalog-page-size">Books per page</label>
              <span class="text-xs text-text-muted" role="status">{pageSizeSaved ? 'Saved' : 'Applies instantly'}</span>
              <select id="catalog-page-size" class="rounded-lg border border-border bg-surface-2 px-3 py-2" value={catalogPageSize} onchange={(event) => void changePageSize(Number(event.currentTarget.value))}>
                {#each [12, 24, 36, 48, 60, 96] as value}<option value={value}>{value}</option>{/each}
              </select>
            </div>
          </div>
        {:else if section === 'reading'}
          <div class={embedded ? 'max-w-4xl' : 'max-w-xl'}>
            <h3 class="text-lg font-semibold">Reading preferences</h3>
            <p class="mt-1 text-sm leading-5 text-text-secondary">Set the defaults used whenever a PDF or EPUB opens. EPUB controls remain available inside the reader for quick adjustments.</p>
            <div class="mt-6 grid grid-cols-[1fr_180px] items-center gap-x-8 gap-y-4 rounded-xl border border-border bg-surface-1 p-5 text-sm">
              <label for="reader-font">Typeface</label>
              <select id="reader-font" class="rounded-lg border border-border bg-surface-2 px-3 py-2" bind:value={readerPreferences.fontFamily}>
                <option value="default">IBM Plex Serif</option><option value="sans">Inter</option><option value="serif">Serif</option><option value="newsreader">Newsreader</option><option value="mono">Monospace</option>
              </select>
              <label for="reader-size">EPUB text size</label>
              <select id="reader-size" class="rounded-lg border border-border bg-surface-2 px-3 py-2" bind:value={readerPreferences.fontSize}>
                {#each FONT_SIZES as value}<option value={value}>{value}%</option>{/each}
              </select>
              <label for="reader-line">Line spacing</label>
              <select id="reader-line" class="rounded-lg border border-border bg-surface-2 px-3 py-2" bind:value={readerPreferences.lineHeight}>
                {#each LINE_HEIGHTS as value}<option value={value}>{value}</option>{/each}
              </select>
              <label for="reader-width">Text column</label>
              <select id="reader-width" class="rounded-lg border border-border bg-surface-2 px-3 py-2" bind:value={readerPreferences.contentWidth}>
                {#each CONTENT_WIDTHS as value}<option value={value}>{value}px</option>{/each}
              </select>
              <label for="reader-theme">EPUB theme</label>
              <select id="reader-theme" class="rounded-lg border border-border bg-surface-2 px-3 py-2 capitalize" bind:value={readerPreferences.theme}>
                <option value="auto">Match app</option><option value="light">Light</option><option value="sepia">Sepia</option><option value="dark">Dark</option><option value="black">Black</option>
              </select>
              <label for="reader-flow">Page flow</label>
              <select id="reader-flow" class="rounded-lg border border-border bg-surface-2 px-3 py-2" bind:value={readerPreferences.flow}>
                <option value="paginated">Paginated</option><option value="scrolled">Continuous scroll</option>
              </select>
              <label for="reader-spread">Page spread</label>
              <select id="reader-spread" class="rounded-lg border border-border bg-surface-2 px-3 py-2" bind:value={readerPreferences.spread}>
                <option value="none">Single page</option><option value="both">Two pages</option>
              </select>
              <label for="pdf-zoom">PDF zoom</label>
              <select id="pdf-zoom" class="rounded-lg border border-border bg-surface-2 px-3 py-2" bind:value={readerPreferences.pdfZoom}>
                {#each PDF_ZOOMS as value}<option value={value}>{value}%</option>{/each}
              </select>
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

      {#if section === 'library'}
        <footer class="min-h-16 shrink-0 border-t border-border px-6 py-3 flex items-center gap-3" class:mt-auto={!embedded}>
          {#if error}<p class="min-w-0 flex-1 text-xs text-error">{error}</p>{:else if foldersDirty}<p class="min-w-0 flex-1 text-xs text-text-muted">Unsaved folder changes</p>{:else}<div class="flex-1"></div>{/if}
           {#if onClose}<button class="rounded-lg px-3 py-2 text-sm text-text-secondary hover:bg-surface-2" onclick={onClose}>Cancel</button>{/if}
          <button class="ui-button-primary px-4 py-2 text-sm disabled:opacity-40" disabled={saving || !foldersDirty} onclick={save}>{saving ? 'Saving…' : 'Save folders & rescan'}</button>
        </footer>
      {:else if section === 'reading'}
        <footer class="min-h-16 shrink-0 border-t border-border px-6 py-3 flex items-center gap-3">
          <div class="flex-1 text-xs text-success">{readingSaved ? 'Reading defaults saved.' : ''}</div>
          <button class="rounded-lg px-3 py-2 text-sm text-text-secondary hover:bg-surface-2" onclick={resetReadingPreferences}>Reset defaults</button>
          <button class="ui-button-primary px-4 py-2 text-sm" disabled={savingReading} onclick={saveReadingPreferences}>{savingReading ? 'Saving…' : 'Save preferences'}</button>
        </footer>
      {/if}
    </section>
  </div>
</div>
