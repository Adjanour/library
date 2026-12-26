<script lang="ts">
  import QueueView from "$lib/modes/QueueView.svelte";
</script>

<div class="space-y-4">
  <header>
    <p class="ui-label text-text-muted">Your workspace</p>
    <h1 class="ui-title mt-1 text-2xl text-text-primary">Reading queue</h1>
    <p class="mt-2 text-sm text-text-secondary">What is next, in order.</p>
  </header>
  <QueueView returnTo="/queue" />
</div>
