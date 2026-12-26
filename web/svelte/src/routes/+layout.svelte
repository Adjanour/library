<script lang="ts">
  import '../app.css';
  import { page } from '$app/state';
  import { afterNavigate, beforeNavigate } from '$app/navigation';
  import { onMount } from 'svelte';
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import AppShell from '$lib/components/AppShell.svelte';
  import ToastLayer from '$lib/components/ToastLayer.svelte';
  import { queryClient } from '$lib/queryClient';
  import { finishNavigationTrace, markPerformanceWorkflow, setPerformanceRecording, startNavigationTrace, startPerformanceObservers } from '$lib/performanceTrace';
  import { diagnosticsState } from '$lib/features.svelte';
  import { preloadEpubModule } from '$lib/epubCache';

  let { children } = $props();

  const titles: Record<string, string> = {
    '/': 'Dashboard',
    '/continue': 'Continue Reading',
    '/queue': 'Queue',
    '/recent': 'Recent',
    '/collections': 'Collections',
    '/library': 'All Library',
    '/organize': 'Organize files',
    '/review': 'Metadata Review',
    '/settings': 'Settings',
    '/diagnostics': 'Diagnostics',
    '/shortcuts': 'Shortcuts'
  };

  const modeLabel = $derived.by(() => {
    const m = page.url.searchParams.get('mode');
    return m === 'research' ? 'Research' : m === 'explore' ? 'Explore' : m === 'find' ? 'Find' : null;
  });
  const title = $derived(modeLabel && page.url.pathname.startsWith('/library') ? `All Library — ${modeLabel}` : (titles[page.url.pathname] ?? 'Library'));
  // The reader fills the window on its own; everything else gets the shell.
  const chrome = $derived(!page.url.pathname.startsWith('/reader'));

  onMount(() => {
    const syncDiagnostics = () => {
      if (diagnosticsState.enabled) {
        setPerformanceRecording(true);
        startPerformanceObservers();
      } else {
        setPerformanceRecording(false);
      }
    };
    syncDiagnostics();
    // Fetch the epub.js bundle during idle time so opening a book only
    // pays archive parsing, not module download and evaluation.
    const idleCallback = (window as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback?.bind(window);
    if (idleCallback) {
      idleCallback(() => preloadEpubModule(), { timeout: 4000 });
    } else {
      window.setTimeout(() => preloadEpubModule(), 1500);
    }
    window.addEventListener('library-diagnostics-change', syncDiagnostics);
    return () => window.removeEventListener('library-diagnostics-change', syncDiagnostics);
  });
  beforeNavigate(() => startNavigationTrace());
  afterNavigate((navigation) => { const path = navigation.to?.url.pathname ?? page.url.pathname; finishNavigationTrace(path); markPerformanceWorkflow(path.startsWith('/reader') ? 'Reader' : path === '/library' ? 'Library' : path === '/' ? 'Dashboard' : path); });
</script>

<QueryClientProvider client={queryClient}>
  <div class="flex h-screen flex-col bg-surface-0">
    {#if chrome}
      <AppShell {title}>{@render children()}</AppShell>
    {:else}
      {@render children()}
    {/if}
    <ToastLayer />
  </div>
</QueryClientProvider>
