<script lang="ts">
  import Select from "$lib/components/Select.svelte";
  import SettingGroup from "./SettingGroup.svelte";
  import SettingRow from "./SettingRow.svelte";
  import { toast } from "$lib/toast.svelte";
  import type { AppSettings } from "$lib/api";

  let { settings, onSave, onSavePageSize }: {
    settings: AppSettings;
    onSave: (directories: string[], pageSize: number) => Promise<void>;
    onSavePageSize: (pageSize: number) => Promise<void>;
  } = $props();

  let directories = $state<string[]>([]);
  let newDirectory = $state("");
  let catalogPageSize = $state(24);
  let saving = $state(false);
  let error = $state("");
  let pageSizeSaved = $state(false);
  let pageSizeTimer: ReturnType<typeof setTimeout> | undefined;

  // Sync local folder/page-size state when server settings (re)load —
  // guarded so a background refetch never clobbers unsaved folder edits.
  let lastSynced = "";
  $effect(() => {
    const incoming = JSON.stringify(settings.scan_directories);
    if (incoming !== lastSynced) {
      lastSynced = incoming;
      directories = [...settings.scan_directories];
      catalogPageSize = settings.catalog_page_size || 24;
    }
  });

  const foldersDirty = $derived(JSON.stringify(directories) !== JSON.stringify(settings.scan_directories));
  const pageSizeOptions = [12, 24, 36, 48, 60, 96].map((s) => ({ value: String(s), label: String(s) }));

  async function changePageSize(value: number) {
    catalogPageSize = value;
    pageSizeSaved = false;
    try {
      await onSavePageSize(value);
      pageSizeSaved = true;
      if (pageSizeTimer) clearTimeout(pageSizeTimer);
      pageSizeTimer = setTimeout(() => { pageSizeSaved = false; }, 2500);
    } catch {
      error = "Could not save books per page.";
    }
  }

  function addDirectory() {
    const path = newDirectory.trim();
    if (!path || directories.includes(path)) return;
    directories = [...directories, path];
    newDirectory = "";
    error = "";
  }

  async function save() {
    if (directories.length === 0) {
      error = "Keep at least one folder in your library.";
      return;
    }
    saving = true;
    error = "";
    try {
      await onSave(directories, catalogPageSize);
      toast("Folders saved — library rescanned");
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not save settings.";
    } finally {
      saving = false;
    }
  }
</script>

<div class="space-y-8">
  <section>
    <h3 class="text-lg font-semibold">Your library folders</h3>
    <p class="mt-1 text-sm leading-5 text-text-secondary">Library watches these folders recursively for PDFs and ebooks. Changes stay on this device.</p>

    <div class="mt-5 overflow-hidden rounded-xl border border-border bg-surface-1">
      {#each directories as directory, index (directory)}
        <div class="flex items-center gap-3 px-4 py-3" class:border-b={index < directories.length - 1} class:border-border={index < directories.length - 1}>
          <svg class="shrink-0 text-text-muted" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 6.5h6l2 2h10v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 9h18"/></svg>
          <span class="min-w-0 flex-1 truncate text-sm" title={directory}>{directory}</span>
          <button type="button" class="ui-danger rounded-md px-2 py-1 text-xs font-medium" aria-label={`Remove ${directory}`} onclick={() => (directories = directories.filter((_, i) => i !== index))}>Remove</button>
        </div>
      {/each}
      {#if directories.length === 0}
        <div class="px-4 py-8 text-center text-sm text-text-muted">No folders selected</div>
      {/if}
    </div>

    <form class="mt-3 flex gap-2" onsubmit={(event) => { event.preventDefault(); addDirectory(); }}>
      <input class="ui-field min-w-0 flex-1" bind:value={newDirectory} placeholder={settings.platform === "windows" ? "C:\\Users\\you\\Books" : "/Users/you/Books"} aria-label="Folder path" />
      <button class="ui-button shrink-0" type="submit">Add folder</button>
    </form>
    <p class="mt-2 text-xs text-text-muted">Folder picker support will arrive with the signed macOS and Windows shells; paths are validated before saving.</p>

    <div class="mt-3 flex flex-wrap items-center gap-3">
      <p class="min-w-0 flex-1 text-xs {error ? 'text-error' : 'text-text-muted'}" role="status">
        {#if error}{error}{:else if foldersDirty}Unsaved folder changes — saving rescans your library.{:else}Folders are saved.{/if}
      </p>
      <button type="button" class="ui-button-primary px-4 py-2 text-sm disabled:opacity-40" disabled={saving || !foldersDirty} onclick={save}>{saving ? "Saving…" : "Save folders & rescan"}</button>
    </div>
  </section>

  <SettingGroup label="Catalog">
    <SettingRow title="Books per page" description="How many books All Library shows on each page. Applies instantly — no rescan needed.">
      <span class="flex items-center gap-2.5">
        {#if pageSizeSaved}<span class="text-xs text-text-muted" role="status">Saved</span>{/if}
        <Select id="catalog-page-size" label="Books per page" class="w-32 shrink-0" value={String(catalogPageSize)} options={pageSizeOptions} onchange={(value) => void changePageSize(Number(value))} />
      </span>
    </SettingRow>
  </SettingGroup>

  <SettingGroup label="Catalog tools">
    <a href="/review" class="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2">
      <svg class="shrink-0 text-text-muted" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="8" cy="8" r="5.8" /><path d="m5.4 8.3 1.9 1.9 3.3-3.7" /></svg>
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-medium text-text-primary">Metadata review</span>
        <span class="mt-0.5 block text-xs text-text-muted">Suggestions from Crossref, Open Library, and GROBID awaiting your decision.</span>
      </span>
      <span class="shrink-0 text-text-muted" aria-hidden="true">→</span>
    </a>
    <a href="/organize" class="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2">
      <svg class="shrink-0 text-text-muted" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 8.5h3l1.5 2h3L11 8.5h3v3.7c0 1-.8 1.8-1.8 1.8H3.8c-1 0-1.8-.8-1.8-1.8V8.5z" /><path d="M8 2.5v5.8M5.9 6.2 8 8.3l2.1-2.1" /></svg>
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-medium text-text-primary">Organize files</span>
        <span class="mt-0.5 block text-xs text-text-muted">Copy verified files into one consistent hierarchy. Originals stay untouched.</span>
      </span>
      <span class="shrink-0 text-text-muted" aria-hidden="true">→</span>
    </a>
  </SettingGroup>
</div>
