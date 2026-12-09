<script lang="ts">
  import { TYPES, SORTS } from '$lib/utils';

  let {
    query,
    view,
    theme,
    loading,
    showPreviewPanel,
    onQueryInput,
    onSearch,
    onViewChange,
    onToggleTheme,
    onRescan,
    onShowCommands,
    onShowKeybindings,
    onShowSettings,
    onTogglePreview,
    onQuit
  }: {
    query: string;
    view: 'grid' | 'list' | 'reading';
    theme: 'dark' | 'light';
    loading: boolean;
    showPreviewPanel: boolean;
    onQueryInput: (e: Event) => void;
    onSearch: (e: Event) => void;
    onViewChange: (v: 'grid' | 'list' | 'reading') => void;
    onToggleTheme: () => void;
    onRescan: () => void;
    onShowCommands: () => void;
    onShowKeybindings: () => void;
    onShowSettings: () => void;
    onTogglePreview: () => void;
    onQuit: () => void;
  } = $props();
</script>

<div class="border-b border-border px-3 py-2 space-y-2">
  <div class="flex items-center gap-2">
    <div class="ui-title text-sm text-text-primary flex items-center gap-1.5">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5">
        <path d="M4 19.5A2.5 2.5 0 016.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z"/>
      </svg>
      Library
    </div>

    <div class="flex-1"></div>

    <!-- View toggles -->
    <div class="flex items-center gap-0.5">
      <button class="p-1.5 rounded hover:bg-surface-3 transition-colors" class:bg-surface-3={view === 'grid'} class:text-text-primary={view === 'grid'} title="Grid (g)" onclick={() => onViewChange('grid')}>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
      </button>
      <button class="p-1.5 rounded hover:bg-surface-3 transition-colors" class:bg-surface-3={view === 'list'} class:text-text-primary={view === 'list'} title="List (l)" onclick={() => onViewChange('list')}>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
      </button>
      <button class="p-1.5 rounded hover:bg-surface-3 transition-colors" class:bg-surface-3={view === 'reading'} class:text-text-primary={view === 'reading'} title="Reading (b)" onclick={() => onViewChange('reading')}>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 3h6a4 4 0 014 4v14a3 3 0 00-3-3H2z"/><path d="M22 3h-6a4 4 0 00-4 4v14a3 3 0 013-3h7z"/></svg>
      </button>
    </div>

    <div class="w-px h-5 bg-border"></div>

    <button class="p-1.5 rounded hover:bg-surface-3 transition-colors" title="Toggle preview panel (p)" class:bg-surface-3={showPreviewPanel} class:text-text-primary={showPreviewPanel} onclick={onTogglePreview}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg>
    </button>

    <button class="p-1.5 rounded hover:bg-surface-3 transition-colors" title="Command palette (Ctrl+K)" aria-label="Open command palette" onclick={onShowCommands}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/><path d="M8 11h6M11 8v6"/></svg>
    </button>

    <button class="p-1.5 rounded hover:bg-surface-3 transition-colors" title="Rescan (R)" onclick={onRescan}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" class={loading ? 'animate-spin' : ''}><path d="M23 4v6h-6"/><path d="M1 20v-6h6"/><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/></svg>
    </button>
    <button class="p-1.5 rounded hover:bg-surface-3 transition-colors" title="Toggle theme" onclick={onToggleTheme}>
      {#if theme === 'dark'}
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>
      {:else}
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
      {/if}
    </button>
    <button class="p-1.5 rounded hover:bg-surface-3 transition-colors" title="Settings" aria-label="Open settings" onclick={onShowSettings}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.1A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3v-4h.1A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.1A1.7 1.7 0 0 0 15.4 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9c.17.36.38.7.6 1 .3.35.68.56 1.1.6h.1v4h-.1c-.42.04-.8.25-1.1.6-.22.3-.43.64-.6 1z"/></svg>
    </button>
    <button class="p-1.5 rounded hover:bg-surface-3 transition-colors" title="Shortcuts (?)" onclick={onShowKeybindings}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
    </button>
    <div class="w-px h-5 bg-border"></div>
    <button class="p-1.5 rounded hover:bg-error/30 text-text-muted hover:text-error transition-colors" title="Quit Library" aria-label="Quit Library" onclick={onQuit}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M18.36 6.64a9 9 0 11-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/></svg>
    </button>
  </div>

  <form onsubmit={onSearch} class="flex gap-1.5">
    <input
      id="search-input"
      type="text"
      value={query}
      oninput={onQueryInput}
      placeholder="Search title, author, purpose… (/)"
      class="flex-1 bg-surface-2 border border-border rounded px-2.5 py-1.5 text-sm text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none"
    />
  </form>
</div>
