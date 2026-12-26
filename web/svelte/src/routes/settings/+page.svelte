<script lang="ts">
  import { createMutation, createQuery } from "@tanstack/svelte-query";
  import SettingsShell, { type SettingsSectionId } from "$lib/settings/SettingsShell.svelte";
  import GeneralSection from "$lib/settings/GeneralSection.svelte";
  import LibrarySection from "$lib/settings/LibrarySection.svelte";
  import ReadingSection from "$lib/settings/ReadingSection.svelte";
  import DiagnosticsSection from "$lib/settings/DiagnosticsSection.svelte";
  import AboutSection from "$lib/settings/AboutSection.svelte";
  import CloudSettings from "$lib/components/CloudSettings.svelte";
  import ShortcutsPanel from "$lib/components/ShortcutsPanel.svelte";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import { api } from "$lib/api";
  import { describeApiError } from "$lib/apiError";
  import { invalidate } from "$lib/queryInvalidation";
  import { runtimeQueries } from "$lib/runtimeQueries";
  import { diagnosticsState } from "$lib/features.svelte";
  import { toast } from "$lib/toast.svelte";

  let section = $state<SettingsSectionId>("general");

  const settingsQuery = createQuery(runtimeQueries.settings());
  const settings = $derived($settingsQuery.data ?? null);
  const settingsError = $derived(
    $settingsQuery.error ? describeApiError($settingsQuery.error, "Settings could not be loaded.") : null,
  );

  const saveMutation = createMutation({
    mutationFn: async ({ directories, pageSize }: { directories: string[]; pageSize: number }) => {
      const updated = await api.updateSettings({ scan_directories: directories, catalog_page_size: pageSize });
      await api.scan();
      return updated;
    },
    onSuccess: async () => { await Promise.all([invalidate.scan(), $settingsQuery.refetch()]); },
  });

  async function saveFolders(directories: string[], pageSize: number) {
    await $saveMutation.mutateAsync({ directories, pageSize });
    toast("Settings saved and library rescanned");
  }

  // Page size is a display preference: persist immediately against the
  // saved folder list, without rescanning.
  async function savePageSize(pageSize: number) {
    const current = $settingsQuery.data;
    if (!current) return;
    await api.updateSettings({ scan_directories: current.scan_directories, catalog_page_size: pageSize });
    await $settingsQuery.refetch();
  }

  async function saveReading(prefs: Parameters<typeof api.updateReadingPreferences>[0]) {
    await api.updateReadingPreferences(prefs);
  }

  const needsSettings = $derived(section === "library" || section === "reading" || section === "about");
</script>

<SettingsShell bind:active={section} showDiagnostics={diagnosticsState.enabled}>
  {#if section === "general"}
    <GeneralSection />
  {:else if section === "cloud"}
    <CloudSettings />
  {:else if section === "diagnostics"}
    <DiagnosticsSection />
  {:else if section === "shortcuts"}
    <ShortcutsPanel />
  {:else if needsSettings}
    {#if settings}
      {#key section}
        {#if section === "library"}
          <LibrarySection {settings} onSave={saveFolders} onSavePageSize={savePageSize} />
        {:else if section === "reading"}
          <ReadingSection {settings} onSaveReading={saveReading} />
        {:else}
          <AboutSection {settings} />
        {/if}
      {/key}
    {:else if settingsError}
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
    {:else}
      <p class="sr-only" role="status">Loading settings</p>
      <div class="rounded-xl border border-border bg-surface-1 p-6" aria-busy="true" inert aria-hidden="true">
        <div class="h-5 w-52 animate-pulse rounded bg-surface-2"></div>
        <div class="mt-2 h-3.5 w-96 max-w-full animate-pulse rounded bg-surface-2"></div>
        <div class="mt-6 space-y-2">
          {#each [0, 1, 2] as _}<div class="h-11 animate-pulse rounded-lg bg-surface-2"></div>{/each}
        </div>
      </div>
    {/if}
  {/if}
</SettingsShell>
