<script lang="ts">
  import { api, type OrganizationEntry } from '$lib/api';
  import { onMount } from 'svelte';

  let root = $state('');
  let savedRoot = $state('');
  let loadingFolder = $state(true);
  let entries = $state<OrganizationEntry[]>([]);
  let batchID = $state('');
  let busy = $state(false);
  let message = $state('');
  let selected = $state<Set<number>>(new Set());

  onMount(async () => {
    try { root = savedRoot = (await api.settings()).managed_library_root ?? ''; }
    catch { message = 'Could not load the managed folder. Try saving its path again.'; }
    finally { loadingFolder = false; }
  });
  async function saveRoot() {
    if (busy || loadingFolder || !root.trim() || root === savedRoot) return;
    busy = true;
    try {
      root = savedRoot = (await api.updateManagedLibraryRoot(root)).managed_library_root;
      batchID = '';
      entries = [];
      selected = new Set();
      message = 'Managed folder saved.';
    }
    catch { message = 'Enter an absolute folder path that Library can create.'; }
    finally { busy = false; }
  }
  async function enrich() {
    busy = true;
    try { const result = await api.enrichMissingMetadata(); message = `Checked ${result.attempted} documents and saved ${result.saved} review suggestions.`; }
    catch { message = 'Metadata lookup was unavailable.'; }
    finally { busy = false; }
  }
  async function prepare() {
    if (busy || !savedRoot || root !== savedRoot) return;
    busy = true;
    try {
      const batch = await api.prepareOrganization(); batchID = batch.id; entries = batch.entries;
      selected = new Set(entries.filter((entry) => entry.status === 'planned').map((entry) => entry.item_id));
      message = `${entries.length} documents prepared. Review selections before copying.`;
    } catch { message = 'Save a managed folder before preparing a batch.'; }
    finally { busy = false; }
  }
  function toggle(id: number) { const next = new Set(selected); next.has(id) ? next.delete(id) : next.add(id); selected = next; }
  async function apply() {
    if (busy || !batchID || !selected.size || root !== savedRoot) return;
    busy = true;
    try {
      const result = await api.applyOrganization(batchID, [...selected]);
      selected = new Set();
      message = `Copied ${result.applied} files. Skipped ${result.skipped}.${result.errors.length ? ` ${result.errors.join(' ')}` : ''}`;
      try {
        entries = (await api.organizationBatch(batchID)).entries;
      } catch {
        batchID = '';
        entries = [];
        message += ' Could not refresh the review.';
      }
    }
    catch { message = 'The organization batch could not be applied.'; }
    finally { busy = false; }
  }
</script>

<div class="mx-auto max-w-5xl space-y-6">
  <header>
    <a href="/settings" class="mb-3 inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 -ml-1 text-sm text-text-secondary transition-colors hover:text-text-primary"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>Back to settings</a>
    <p class="ui-label text-text-muted">Managed library</p><h2 class="ui-title mt-1 text-2xl text-text-primary">Organize files safely</h2><p class="mt-2 text-sm text-text-secondary">Library copies verified canonical files into one consistent hierarchy. Your original files remain untouched.</p></header>
  <form class="rounded-xl border border-border bg-surface-1 p-5" onsubmit={(event) => { event.preventDefault(); void saveRoot(); }}>
    <label class="text-sm font-medium" for="managed-root">Managed library folder</label>
    <div class="mt-3 flex flex-wrap gap-2">
      <input id="managed-root" class="ui-field min-w-0 flex-1 basis-48" bind:value={root}
        disabled={busy || loadingFolder} placeholder="/home/you/Managed Library" />
      <button class="ui-button" type="submit" disabled={busy || loadingFolder || !root.trim() || root === savedRoot}>Save folder</button>
    </div>
    <p class="mt-2 text-xs text-text-secondary">Books are filed by author. Papers and theses are filed by year.</p>
  </form>
  <section class="flex flex-wrap gap-3 rounded-xl border border-border bg-surface-1 p-5" aria-label="Organization actions">
    <button type="button" class="ui-button" disabled={busy} onclick={enrich}>Find missing metadata</button>
    <button type="button" class:ui-button={!!batchID} class:ui-button-primary={!batchID}
      disabled={busy || !savedRoot || root !== savedRoot} onclick={prepare}>Prepare review</button>
    {#if batchID}
      <button type="button" class="ui-button-primary" disabled={busy || !selected.size || root !== savedRoot}
        onclick={apply}>Copy selected ({selected.size})</button>
    {/if}
    <p class="basis-full text-xs text-text-secondary" role="status">{message}</p>
  </section>
  {#if entries.length}<section class="overflow-hidden rounded-xl border border-border bg-surface-1"><div class="border-b border-border px-5 py-4 text-sm font-medium">Batch review</div><div class="divide-y divide-border">{#each entries as entry}<label class="flex items-start gap-3 px-5 py-4 text-sm" class:opacity-60={entry.status !== 'planned'}><input class="mt-1" type="checkbox" checked={selected.has(entry.item_id)} disabled={entry.status !== 'planned'} onchange={() => toggle(entry.item_id)} /><div class="min-w-0 flex-1"><div class="font-medium">{entry.item.title}</div><div class="mt-1 break-all text-xs text-text-secondary">{entry.destination_path}</div><div class="mt-1 text-xs text-text-muted">{entry.work_type} · {Math.round(entry.confidence * 100)}% · {entry.reason}</div></div><span class="rounded bg-surface-2 px-2 py-1 text-xs">{entry.status}</span></label>{/each}</div></section>{/if}
</div>
