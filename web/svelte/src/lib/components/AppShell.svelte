<script lang="ts">
  import { onMount } from 'svelte';

  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { api } from '$lib/api';
  import { invalidate } from '$lib/queryInvalidation';
  import { toast } from '$lib/toast.svelte';
  import AppSidebar from './AppSidebar.svelte';
  import CommandPalette from './CommandPalette.svelte';
  import SurfaceHeader from './SurfaceHeader.svelte';
  let { title = 'Library', children } = $props<{ title?: string; children: () => unknown }>();
  const isCatalog = $derived(page.url.pathname.startsWith('/library'));
  // Explore is rail-less (Readest-style): the shell hides the sidebar
  // while preserving the collapsed preference for other screens.
  const exploreMode = $derived(isCatalog && page.url.searchParams.get('mode') === 'explore');
  let showPalette = $state(false);
  let isMac = $state(true);
  let sidebarWidth = $state(256);
  let sidebarCollapsed = $state(false);
  let resizing = $state(false);
  let theme = $state<'dark' | 'light'>('light');
  let themeMode = $state<'system' | 'light' | 'dark'>('system');
  function applyThemeMode(mode: 'system' | 'light' | 'dark') {
    themeMode = mode;
    if (mode === 'system') localStorage.removeItem('library-theme');
    else localStorage.setItem('library-theme', mode);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    theme = mode === 'system' ? (media.matches ? 'dark' : 'light') : mode;
    document.documentElement.setAttribute('data-theme', theme);
    window.dispatchEvent(new Event('library-theme-change'));
  }
  let scanning = $state(false);
  const navigate = (path: string) => { void goto(path); };
  /** The desktop shell does not reliably exit with its window, so quit is explicit. */
  function quitApp() { void api.quit().catch(() => { /* the server stops before answering on some runtimes */ }); }
  async function scanLibrary() {
    if (scanning) return;
    scanning = true;
    try {
      const result = await api.scan();
      await invalidate.scan();
      toast(`Scan complete · ${result.indexed} catalog items updated`);
    } catch {
      scanning = false;
      toast('Scan failed. Check Diagnostics for details.');
    }
  }
  const commands = $derived([
    { id: 'continue', label: 'Continue Reading', hint: 'Open your active reading', shortcut: isMac ? '⌘J' : 'Ctrl J', run: () => navigate('/continue') },
    { id: 'queue', label: 'Open Queue', hint: 'Review and reorder what comes next', shortcut: isMac ? '⌘Q' : 'Ctrl Q', run: () => navigate('/queue') },
    { id: 'library', label: 'All Library', hint: 'Search every item', run: () => navigate('/library') },
    { id: 'settings', label: 'Settings', hint: 'Library and reader preferences', shortcut: isMac ? '⌘,' : 'Ctrl ,', run: () => navigate('/settings') },
    { id: 'shortcuts', label: 'Keyboard shortcuts', hint: 'Show the interaction grammar', shortcut: isMac ? '⌘/' : 'Ctrl /', run: () => navigate('/shortcuts') },
    { id: 'quit', label: 'Quit Library', hint: 'Close and save all state', run: quitApp }
  ]);
  function handleKeydown(event: KeyboardEvent) {
    const modifier = event.metaKey || event.ctrlKey;
    // Sidebar toggle is window chrome, not text editing: it works even
    // while a field is focused, and `code` covers layouts/CEF builds
    // where the key value for the backslash key differs.
    if (modifier && (event.key === '\\' || event.code === 'Backslash')) { event.preventDefault(); toggleSidebar(); return; }
    const target = event.target as HTMLElement | null;
    if (target?.matches?.('input, textarea, select, [contenteditable="true"]')) return;
    if (modifier && event.key.toLowerCase() === 'k') { event.preventDefault(); showPalette = true; }
    else if (modifier && event.key.toLowerCase() === 'j') { event.preventDefault(); navigate('/continue'); }
    else if (modifier && event.key.toLowerCase() === 'q') { event.preventDefault(); navigate('/queue'); }
    else if (modifier && event.key === ',') { event.preventDefault(); navigate('/settings'); }
    else if (modifier && event.key === '/') { event.preventDefault(); navigate('/shortcuts'); }
    else if (event.key === 'Escape' && showPalette) showPalette = false;
  }
  function toggleTheme() {
    // Three-way cycle: System -> explicit opposite -> other explicit -> System.
    if (themeMode === 'system') applyThemeMode(theme === 'dark' ? 'light' : 'dark');
    else if (themeMode === 'light') applyThemeMode('dark');
    else applyThemeMode('system');
  }
  function toggleSidebar() {
    sidebarCollapsed = !sidebarCollapsed;
    localStorage.setItem('library-sidebar-collapsed', sidebarCollapsed ? '1' : '');
  }
  function startResize(event: PointerEvent) {
    event.preventDefault();
    resizing = true;
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const move = (moveEvent: PointerEvent) => { sidebarWidth = Math.max(200, Math.min(420, startWidth + moveEvent.clientX - startX)); };
    const stop = () => {
      resizing = false;
      localStorage.setItem('library-sidebar-width', String(sidebarWidth));
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop, { once: true });
  }
  onMount(() => {
    isMac = /Mac|iPhone|iPad/.test(navigator.platform);
    sidebarWidth = Number(localStorage.getItem('library-sidebar-width')) || 256;
    sidebarCollapsed = localStorage.getItem('library-sidebar-collapsed') === '1';
    const savedTheme = localStorage.getItem('library-theme');
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    themeMode = savedTheme === 'dark' || savedTheme === 'light' ? savedTheme : 'system';
    theme = savedTheme === 'dark' || savedTheme === 'light'
      ? savedTheme
      : (media.matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);
    const syncSystemTheme = (event: MediaQueryListEvent) => {
      if (localStorage.getItem('library-theme')) return;
      theme = event.matches ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', theme);
      window.dispatchEvent(new Event('library-theme-change'));
    };
    const syncThemeFromSetting = () => {
      const saved = localStorage.getItem('library-theme');
      themeMode = saved === 'dark' || saved === 'light' ? saved : 'system';
      theme = saved === 'dark' || saved === 'light'
        ? saved
        : (media.matches ? 'dark' : 'light');
      document.documentElement.setAttribute('data-theme', theme);
    };
    const syncSidebarPref = () => {
      try { sidebarCollapsed = localStorage.getItem('library-sidebar-collapsed') === '1'; } catch { /* ignore */ }
    };
    media.addEventListener('change', syncSystemTheme);
    window.addEventListener('library-sidebar-pref-change', syncSidebarPref);
    window.addEventListener('library-theme-change', syncThemeFromSetting);
    window.addEventListener('keydown', handleKeydown);
    return () => {
      media.removeEventListener('change', syncSystemTheme);
      window.removeEventListener('library-sidebar-pref-change', syncSidebarPref);
      window.removeEventListener('library-theme-change', syncThemeFromSetting);
      window.removeEventListener('keydown', handleKeydown);
    };
  });
</script>

<div class="flex h-screen bg-surface-0 text-text-primary">
  <div
    class="hidden shrink-0 overflow-hidden transition-[width] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] md:block"
    style:width={sidebarCollapsed || exploreMode ? '0px' : `${sidebarWidth}px`}
  >
    <div class="h-full" style:width={`${sidebarWidth}px`}>
      <AppSidebar />
    </div>
  </div>
  {#if !sidebarCollapsed && !exploreMode}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="hidden w-1 shrink-0 cursor-col-resize border-r border-border bg-surface-1 transition-colors hover:bg-accent/50 md:block" class:bg-accent={resizing} role="separator" aria-label="Resize sidebar" aria-valuemin="200" aria-valuemax="420" aria-valuenow={sidebarWidth} tabindex="0" onpointerdown={startResize} onkeydown={(event) => { if (event.key === 'ArrowLeft') sidebarWidth = Math.max(200, sidebarWidth - 16); if (event.key === 'ArrowRight') sidebarWidth = Math.min(420, sidebarWidth + 16); }}></div>
  {/if}
  <main class="min-w-0 flex-1 overflow-hidden">
    <!-- Pages swap instantly: navigation is a high-frequency, often
         keyboard-driven action, and animating it makes the whole app
         feel slower. The shell never scrolls: each page owns exactly
         one scroll region. -->
    <div class="grid h-full min-h-0 grid-cols-[minmax(0,1fr)]">
      {#key page.url.pathname}
        <div
          class="flex h-full min-h-0 min-w-0 flex-col [grid-area:1/1]"
        >
          <SurfaceHeader {title} {isCatalog} {theme} {themeMode} {sidebarCollapsed} {scanning} hideSearch={exploreMode} onToggleTheme={toggleTheme} onToggleSidebar={toggleSidebar} onScan={scanLibrary} onQuit={quitApp} onOpenPalette={() => (showPalette = true)} modLabel={isMac ? '⌘' : 'Ctrl'} />
          {#if isCatalog}
            <!-- The catalog lays itself out: filters stay put, only the list scrolls. -->
            <div class="min-h-0 flex-1 overflow-hidden">{@render children()}</div>
          {:else}
            <div class="min-h-0 flex-1 overflow-y-auto"><div class="mx-auto max-w-6xl p-6">{@render children()}</div></div>
          {/if}
        </div>
      {/key}
    </div>
  </main>
</div>
{#if showPalette}<CommandPalette commands={commands} onClose={() => (showPalette = false)} />{/if}
