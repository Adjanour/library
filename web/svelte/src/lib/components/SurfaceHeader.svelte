<script lang="ts">
  let { title, isCatalog = false, theme, themeMode = 'system', onToggleTheme, onToggleSidebar, sidebarCollapsed = false, onQuit, onScan, scanning = false, onOpenPalette, modLabel = 'Ctrl', hideSearch = false }:
    { title: string; isCatalog?: boolean; theme: 'dark' | 'light'; themeMode?: 'system' | 'light' | 'dark'; onToggleTheme: () => void; onToggleSidebar?: () => void; sidebarCollapsed?: boolean; onQuit?: () => void; onScan?: () => void; scanning?: boolean; onOpenPalette?: () => void; modLabel?: string; hideSearch?: boolean } = $props();
  const modText = $derived(modLabel === 'Ctrl' ? 'Ctrl+' : modLabel);
  const nextThemeLabel = $derived(themeMode === 'system' ? (theme === 'dark' ? 'Light' : 'Dark') : themeMode === 'light' ? 'Dark' : 'System');
  const themeModeLabel = $derived(themeMode === 'system' ? 'System' : themeMode === 'light' ? 'Light' : 'Dark');
</script>
<header class="glass-header sticky top-0 z-10 flex items-center justify-between border-b border-border px-5 py-3" class:catalog-chrome={isCatalog}>
  <div class="flex items-center gap-2.5">
    {#if onToggleSidebar}
      <button
        class="hidden rounded border border-border p-1.5 text-text-secondary transition-colors hover:bg-surface-2 hover:text-text-primary md:block"
        title="Toggle sidebar (⌘\)"
        aria-label="Toggle sidebar"
        onclick={onToggleSidebar}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
          <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2.5" />
          <path d={sidebarCollapsed ? 'M4 3v10' : 'M6 3v10'} />
        </svg>
      </button>
    {/if}
    <h1 class="ui-title text-base text-text-primary" class:catalog-title={isCatalog}>{title}</h1>
  </div>
  <div class="flex items-center gap-1.5">
    {#if hideSearch}
      <!-- Explore mode: the mode's own topbar search replaces the shell palette search -->
    {:else if onOpenPalette}
      <button type="button" class="inline-flex h-9 w-auto items-center gap-2 rounded-full bg-surface-2 px-3.5 text-xs text-text-muted transition-colors hover:bg-surface-3 hover:text-text-secondary min-[900px]:w-56" onclick={onOpenPalette} aria-label="Search and commands" aria-keyshortcuts="Meta+K Control+K">
        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>
        <span class="hidden flex-1 text-left min-[900px]:inline">Search books…</span>
        <kbd class="hidden rounded-md border border-border bg-surface-1 px-1.5 py-0.5 text-[11px] text-text-secondary sm:inline-block">{modText}K</kbd>
      </button>
    {:else}
      <a class="inline-flex h-8 items-center border border-border px-3 text-xs text-text-secondary hover:bg-surface-2" href="/library">Search</a>
    {/if}
    {#if onScan}
      <button class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs text-text-secondary transition-colors hover:bg-surface-2 disabled:cursor-wait disabled:opacity-60" disabled={scanning} title="Scan library folders" onclick={onScan}>
        <svg class:animate-spin={scanning} width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M23 4v6h-6" /><path d="M1 20v-6h6" /><path d="M3.5 9a9 9 0 0 1 14.8-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15" /></svg>
        {scanning ? 'Scanning…' : 'Scan library'}
      </button>
    {/if}
    <button class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border text-text-secondary transition-colors hover:bg-surface-2" aria-label={`Theme: ${themeModeLabel}. Switch to ${nextThemeLabel}`} title={`Theme: ${themeModeLabel} — click for ${nextThemeLabel}`} onclick={onToggleTheme}>
      {#if themeMode === 'system'}
        <svg class="transition-transform duration-200 hover:rotate-45" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" /></svg>
      {:else if theme === 'dark'}
        <svg class="transition-transform duration-200 hover:rotate-45" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
      {:else}
        <svg class="transition-transform duration-200 hover:-rotate-12" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z" /></svg>
      {/if}
    </button>
    {#if onQuit}
      <button class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border text-text-muted transition-colors hover:border-error/60 hover:bg-error/15 hover:text-error" title="Quit Library" aria-label="Quit Library" onclick={onQuit}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
          <path d="M18.36 6.64a9 9 0 11-12.73 0" /><line x1="12" y1="2" x2="12" y2="12" />
        </svg>
      </button>
    {/if}
  </div>
</header>

<style>
  .glass-header {
    background: color-mix(in srgb, var(--surface-0) 72%, transparent);
    -webkit-backdrop-filter: blur(14px) saturate(1.5);
    backdrop-filter: blur(14px) saturate(1.5);
    box-shadow: 0 1px 0 color-mix(in srgb, var(--border) 70%, transparent), 0 12px 32px -16px rgb(0 0 0 / 14%);
  }
  .catalog-chrome {
    min-width: 0;
    flex-wrap: wrap;
    gap: 0.5rem 0.75rem;
    padding-inline: 1rem;
  }
  @media (min-width: 48rem) {
    .catalog-chrome { padding-inline: 1.75rem; }
  }
  .catalog-chrome :is(a, button) {
    white-space: nowrap;
    font-size: 0.75rem;
  }
  .catalog-title {
    font-family: var(--font-mono);
    font-size: clamp(1rem, 1.4vw, 1.25rem);
    font-weight: 400;
    font-feature-settings: "calt" 0;
    line-height: 1.2;
  }
</style>
