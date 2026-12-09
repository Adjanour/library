<script lang="ts">
  import EmptyState from '$lib/components/EmptyState.svelte';
  import { DIAGNOSTICS_BUILT_IN, diagnosticsState } from '$lib/features.svelte';
  import type { Component } from 'svelte';

  // Dynamic import behind the build/runtime flag: with
  // VITE_LIBRARY_DIAGNOSTICS=false the panel chunk is not emitted at all.
  let DiagnosticsPanel = $state<Component | null>(null);
  $effect(() => {
    if (!diagnosticsState.enabled || DiagnosticsPanel || !DIAGNOSTICS_BUILT_IN) return;
    void import('$lib/components/DiagnosticsPanel.svelte').then((module) => {
      DiagnosticsPanel = module.default;
    });
  });
</script>

{#if !diagnosticsState.enabled}
  <EmptyState
    tone="empty"
    title="Diagnostics is turned off"
    message="Performance telemetry and this page are off in this browser. Turn them back on in Settings, under General."
    actionHref="/settings"
    actionLabel="Open settings"
  />
{:else if DiagnosticsPanel}
  <div class="mx-auto w-full max-w-6xl">
    <DiagnosticsPanel />
  </div>
{:else}
  <p class="sr-only" role="status">Loading diagnostics</p>
  <div class="mx-auto grid w-full max-w-6xl gap-4 md:grid-cols-3" aria-busy="true" inert aria-hidden="true">
    {#each [0, 1, 2] as _}<div class="h-28 animate-pulse rounded-xl border border-border bg-surface-1"></div>{/each}
  </div>
{/if}
