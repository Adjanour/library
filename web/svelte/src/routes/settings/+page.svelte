<script lang="ts">
  import SettingsPanel from '$lib/components/SettingsPanel.svelte';
  import GeneralSettings from '$lib/components/GeneralSettings.svelte';
  import ShortcutsPanel from '$lib/components/ShortcutsPanel.svelte';
  import CloudSettings from '$lib/components/CloudSettings.svelte';
  import { DIAGNOSTICS_BUILT_IN, diagnosticsState } from '$lib/features.svelte';
  import type { Component } from 'svelte';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import { createMutation, createQuery } from '@tanstack/svelte-query';
  import { api, type AppSettings } from '$lib/api';
  import { describeApiError } from '$lib/apiError';
  import { invalidate } from '$lib/queryInvalidation';
  import { runtimeQueries } from '$lib/runtimeQueries';
  import { toast } from '$lib/toast.svelte';

  type Section = 'general' | 'library' | 'reading' | 'cloud' | 'diagnostics' | 'shortcuts' | 'about';

  const settingsQuery = createQuery(runtimeQueries.settings());
  const settings = $derived($settingsQuery.data ?? null as AppSettings | null);
  const settingsError = $derived(
    $settingsQuery.error
      ? describeApiError($settingsQuery.error, 'Settings could not be loaded.')
      : null,
  );
  const saveMutation = createMutation({
    mutationFn: async ({ directories, pageSize }: { directories: string[]; pageSize: number }) => {
      const updated = await api.updateSettings({ scan_directories: directories, catalog_page_size: pageSize });
      await api.scan();
      return updated;
    },
    onSuccess: async () => { await Promise.all([invalidate.scan(), $settingsQuery.refetch()]); },
  });

  // Books per page is a display preference — persist it immediately
  // against the saved folder list, without rescanning the library.
  async function savePageSize(pageSize: number) {
    const current = $settingsQuery.data;
    if (!current) return;
    await api.updateSettings({ scan_directories: current.scan_directories, catalog_page_size: pageSize });
    await $settingsQuery.refetch();
  }

  async function save(directories: string[], pageSize: number) {
    try {
      await $saveMutation.mutateAsync({ directories, pageSize });
      toast('Settings saved and library rescanned');
    } catch {
      toast('Could not save settings or scan the library');
    }
  }

  let section = $state<Section>('general');
  const rail = $derived<{ id: Section; label: string }[]>([
    { id: 'general', label: 'General' },
    { id: 'library', label: 'Library' },
    { id: 'reading', label: 'Reading' },
    { id: 'cloud', label: 'Cloud' },
    ...(diagnosticsState.enabled ? [{ id: 'diagnostics' as Section, label: 'Diagnostics' }] : []),
    { id: 'shortcuts', label: 'Shortcuts' },
    { id: 'about', label: 'About' },
  ]);

  // Loaded on demand so a diagnostics-off build excludes the panel chunk.
  let DiagnosticsPanel = $state<Component | null>(null);
  $effect(() => {
    if (section !== 'diagnostics' || DiagnosticsPanel || !DIAGNOSTICS_BUILT_IN) return;
    void import('$lib/components/DiagnosticsPanel.svelte').then((module) => {
      DiagnosticsPanel = module.default;
    });
  });
  const needsSettings = $derived(section === 'library' || section === 'reading' || section === 'about');
</script>

{#snippet railIcon(name: Section)}
  <svg class="shrink-0" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    {#if name === 'general'}
      <path d="M2.8 5h10.4M2.8 11h10.4" /><path d="M5.5 3v4M10.5 9v4" />
    {:else if name === 'library'}
      <path d="M2 4.8A1.8 1.8 0 0 1 3.8 3h2.9l1.6 2h4.9c1 0 1.8.8 1.8 1.8v5.4A1.8 1.8 0 0 1 13.2 14H3.8A1.8 1.8 0 0 1 2 12.2z" />
    {:else if name === 'reading'}
      <path d="M8 13.5C6.6 12.4 4.7 11.9 2.5 12.1V3.6c2.2-.2 4.1.3 5.5 1.4 1.4-1.1 3.3-1.6 5.5-1.4v8.5c-2.2-.2-4.1.3-5.5 1.4z" /><path d="M8 5v8.5" />
    {:else if name === 'cloud'}
      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
    {:else if name === 'diagnostics'}
      <path d="M2 8h2.8l1.8-3.8 3 7.6L11.4 8H14" />
    {:else if name === 'shortcuts'}
      <path d="M2 4.5h12v7H2z" /><path d="M4.3 8h.01M8 8h.01M11.7 8h.01M5 11h6" />
    {:else}
      <circle cx="8" cy="8" r="5.8" /><path d="M8 7.4v3.2" /><path d="M8 5h.01" />
    {/if}
  </svg>
{/snippet}

<div class="grid items-start gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
  <nav class="lg:sticky lg:top-24" aria-label="Settings sections">
    <div class="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {#each rail as item (item.id)}
        <button
          type="button"
          class="flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm whitespace-nowrap transition-colors {section === item.id ? 'bg-surface-3 font-medium text-text-primary' : 'text-text-secondary hover:bg-surface-2 hover:text-text-primary'}"
          aria-current={section === item.id ? 'page' : undefined}
          onclick={() => (section = item.id)}
        >
          {@render railIcon(item.id)}{item.label}
        </button>
      {/each}
    </div>
    {#if settings}
      <div class="mt-8 hidden px-3 text-xs text-text-muted lg:block">
        <p>Library {settings.version}</p>
        <p class="mt-0.5 capitalize">{settings.platform}</p>
      </div>
    {/if}
  </nav>

  <div class="min-w-0 max-w-3xl">
    {#if section === 'general'}
      <h2 class="text-base font-medium">General</h2>
      <div class="mt-4"><GeneralSettings /></div>
    {:else if section === 'cloud'}
      <CloudSettings />
    {:else if section === 'diagnostics'}
      {#if diagnosticsState.enabled}
        {#if DiagnosticsPanel}
          <DiagnosticsPanel />
        {:else}
          <p class="sr-only" role="status">Loading diagnostics</p>
          <div class="space-y-4" aria-busy="true" inert aria-hidden="true">
            <div class="h-8 w-56 animate-pulse rounded bg-surface-2"></div>
            <div class="grid gap-4 md:grid-cols-3">
              {#each [0, 1, 2] as _}<div class="h-28 animate-pulse rounded-xl border border-border bg-surface-1"></div>{/each}
            </div>
          </div>
        {/if}
      {:else}
        <EmptyState
          tone="empty"
          title="Diagnostics is turned off"
          message="Performance telemetry and the Diagnostics page are off in this browser. Turn them back on in General settings."
          actionHref="/settings"
          actionLabel="Open General settings"
        />
      {/if}
    {:else if section === 'shortcuts'}
      <ShortcutsPanel />
    {:else if needsSettings}
      {#if settings}
        <!-- No route heading here: SettingsPanel renders its own section
             title. mt-10 aligns its first heading with General's first
             label (route h2 line + gap) so switching sections doesn't shift. -->
        <div class="mt-10">
          {#key section}
          <SettingsPanel
            {settings}
            embedded
            hideHeader
            initialSection={section === 'about' ? 'about' : section}
            onSave={save}
            onSavePageSize={savePageSize}
            onSaveReading={async (prefs: Parameters<typeof api.updateReadingPreferences>[0]) => { await api.updateReadingPreferences(prefs); }}
          />
          {/key}
        </div>
        {#if section === 'library'}
          <div class="mt-6">
            <p class="ui-label text-text-muted">Catalog tools</p>
            <div class="mt-2 divide-y divide-border rounded-xl border border-border bg-surface-1">
              <a href="/review" class="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2">
                <svg class="shrink-0 text-text-muted" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="8" cy="8" r="5.8" /><path d="m5.4 8.3 1.9 1.9 3.3-3.7" /></svg>
                <span class="min-w-0 flex-1">
                  <span class="block text-sm font-medium">Metadata review</span>
                  <span class="mt-0.5 block text-xs text-text-muted">Suggestions from Crossref, Open Library, and GROBID awaiting your decision.</span>
                </span>
                <svg class="shrink-0 text-text-muted" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" /></svg>
              </a>
              <a href="/organize" class="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2">
                <svg class="shrink-0 text-text-muted" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 8.5h3l1.5 2h3L11 8.5h3v3.7c0 1-.8 1.8-1.8 1.8H3.8c-1 0-1.8-.8-1.8-1.8V8.5z" /><path d="M8 2.5v5.8M5.9 6.2 8 8.3l2.1-2.1" /></svg>
                <span class="min-w-0 flex-1">
                  <span class="block text-sm font-medium">Organize files</span>
                  <span class="mt-0.5 block text-xs text-text-muted">Copy verified files into one consistent hierarchy. Originals stay untouched.</span>
                </span>
                <svg class="shrink-0 text-text-muted" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" /></svg>
              </a>
            </div>
          </div>
        {/if}
      {:else if settingsError}
        <div class="mt-4">
          <EmptyState
            tone="error"
            title="Settings unavailable"
            message={settingsError.message}
            detail={settingsError.detail}
            onRetry={() => void $settingsQuery.refetch()}
            retrying={$settingsQuery.isFetching}
            secondaryHref="/diagnostics"
            secondaryLabel="Open diagnostics"
          />
        </div>
      {:else}
        <p class="sr-only" role="status">Loading settings</p>
        <div class="mt-4 rounded-xl border border-border bg-surface-1 p-6" aria-busy="true" inert aria-hidden="true">
          <div class="h-5 w-52 animate-pulse rounded bg-surface-2"></div>
          <div class="mt-2 h-3.5 w-96 max-w-full animate-pulse rounded bg-surface-2"></div>
          <div class="mt-6 space-y-2">
            {#each [0, 1, 2] as _}<div class="h-11 animate-pulse rounded-lg bg-surface-2"></div>{/each}
          </div>
        </div>
      {/if}
    {/if}
  </div>
</div>
