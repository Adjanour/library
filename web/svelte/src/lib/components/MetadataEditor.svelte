<script lang="ts">
  import { api, type Item, type ItemUpdate } from '$lib/api';
  import { PURPOSES, stripHtml } from '$lib/utils';

  let {
    item,
    onSaved,
    initiallyEditing = false
  }: {
    item: Item;
    onSaved: (updated: Item) => void;
    initiallyEditing?: boolean;
  } = $props();

  let editing = $state(initiallyEditing);
  let saving = $state(false);

  function makeForm(it: Item) {
    return {
      title: it.title,
      authors: it.authors,
      year: it.year,
      category: it.category,
      purpose: it.purpose,
      tags: it.tags,
      description: stripHtml(it.description)
    };
  }

  let form = $state({ title: '', authors: '', year: 0, category: '', purpose: '', tags: '', description: '' });

  // Sync form when the selected item changes
  $effect(() => {
    form = makeForm(item);
    editing = initiallyEditing;
  });

  async function save() {
    saving = true;
    try {
      const updates: ItemUpdate = {
        title: form.title,
        authors: form.authors,
        year: Number(form.year) || 0,
        category: form.category,
        purpose: form.purpose,
        tags: form.tags,
        description: form.description
      };
      const updated = await api.updateItem(item.id, updates);
      editing = false;
      onSaved(updated);
    } catch (e) {
      console.error('save failed', e);
    }
    saving = false;
  }

  function cancel() {
    editing = false;
  }
</script>

{#if editing}
  <div class="space-y-2">
    <div>
      <label for="meta-title" class="text-xs text-text-muted">Title</label>
      <input id="meta-title" bind:value={form.title} class="ui-field text-xs" />
    </div>
    <div>
      <label for="meta-authors" class="text-xs text-text-muted">Authors</label>
      <input id="meta-authors" bind:value={form.authors} class="ui-field text-xs" placeholder="Comma-separated" />
    </div>
    <div class="grid grid-cols-2 gap-2">
      <div>
        <label for="meta-year" class="text-xs text-text-muted">Year</label>
        <input id="meta-year" type="number" bind:value={form.year} class="ui-field text-xs" />
      </div>
      <div>
        <label for="meta-category" class="text-xs text-text-muted">Category</label>
        <input id="meta-category" bind:value={form.category} class="ui-field text-xs" />
      </div>
    </div>
    <div>
      <label for="meta-purpose" class="text-xs text-text-muted">Purpose</label>
      <select id="meta-purpose" bind:value={form.purpose} class="ui-field text-xs">
        <option value="">None</option>
        {#each PURPOSES as p}<option value={p}>{p}</option>{/each}
      </select>
    </div>
    <div>
      <label for="meta-tags" class="text-xs text-text-muted">Tags (comma-separated)</label>
      <input id="meta-tags" bind:value={form.tags} class="ui-field text-xs" />
    </div>
    <div>
      <label for="meta-description" class="text-xs text-text-muted">Description</label>
      <textarea id="meta-description" bind:value={form.description} rows="3" class="ui-field resize-none text-xs"></textarea>
    </div>
    <div class="flex gap-2 justify-end">
      <button class="ui-button px-2.5 py-1 text-xs" onclick={cancel}>Cancel</button>
      <button class="ui-button ui-button-primary px-2.5 py-1 text-xs disabled:opacity-50" disabled={saving} onclick={save}>
        {saving ? 'Saving…' : 'Save'}
      </button>
    </div>
  </div>
{:else}
  <button
    class="text-xs text-text-muted hover:text-accent transition-colors flex items-center gap-1"
    onclick={() => (editing = true)}
  >
    <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
    Edit metadata (e)
  </button>
{/if}
