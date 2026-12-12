<script lang="ts">
  import { page } from '$app/state';
  import EmptyState from '$lib/components/EmptyState.svelte';

  const status = $derived(page.status);
  const message = $derived(
    status === 404
      ? 'That page does not exist in this library. Check the address, or head back to your books.'
      : (page.error?.message ?? 'Something went wrong loading this page.'),
  );
</script>

<div class="mx-auto max-w-2xl pt-10">
  <EmptyState
    title={status === 404 ? 'Not found' : `Error ${status}`}
    message={message}
    tone={status === 404 ? 'empty' : 'error'}
    actionHref="/library"
    actionLabel="Browse library"
    secondaryHref="/"
    secondaryLabel="Go to Dashboard"
  />
</div>
