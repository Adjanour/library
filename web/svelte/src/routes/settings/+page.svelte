<script lang="ts">
  import SettingsPanel from '$lib/components/SettingsPanel.svelte';
  import { createMutation, createQuery } from '@tanstack/svelte-query';
  import { api, type AppSettings } from '$lib/api';
  import { invalidate } from '$lib/queryInvalidation';
  import { runtimeQueries } from '$lib/runtimeQueries';
  import { toast } from '$lib/toast.svelte';

  const settingsQuery = createQuery(runtimeQueries.settings());
  const settings = $derived($settingsQuery.data ?? null as AppSettings | null);
  const saveMutation = createMutation({
    mutationFn: async ({ directories, pageSize }: { directories: string[]; pageSize: number }) => {
      const updated = await api.updateSettings({ scan_directories: directories, catalog_page_size: pageSize });
      await api.scan();
      return updated;
    },
    onSuccess: async () => { await Promise.all([invalidate.scan(), $settingsQuery.refetch()]); },
  });

  async function save(directories: string[], pageSize: number) {
    try {
      await $saveMutation.mutateAsync({ directories, pageSize });
      toast('Settings saved and library rescanned');
    } catch {
      toast('Could not save settings or scan the library');
    }
  }
</script>

{#if settings}
  <SettingsPanel {settings} embedded onSave={save} onSaveReading={async (prefs: Parameters<typeof api.updateReadingPreferences>[0]) => { await api.updateReadingPreferences(prefs); toast('Reading preferences saved'); }} />
{:else}
  <p class="text-text-secondary">Loading settings…</p>
{/if}
