<script lang="ts">
  import '../app.css';
  import { page } from '$app/state';
  import { afterNavigate, beforeNavigate } from '$app/navigation';
  import { onMount } from 'svelte';
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import AppShell from '$lib/components/AppShell.svelte';
  import ToastLayer from '$lib/components/ToastLayer.svelte';
  import { queryClient } from '$lib/queryClient';
  import { finishNavigationTrace, markPerformanceWorkflow, startNavigationTrace, startPerformanceObservers } from '$lib/performanceTrace';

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

  const title = $derived(titles[page.url.pathname] ?? 'Library');
  // The reader fills the window on its own; everything else gets the shell.
  const chrome = $derived(!page.url.pathname.startsWith('/reader'));

  onMount(() => startPerformanceObservers());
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
