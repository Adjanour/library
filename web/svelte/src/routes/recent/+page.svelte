<script lang="ts">
  import RecentView from "$lib/modes/RecentView.svelte";
</script>

<div class="space-y-4">
  <header>
    <p class="ui-label text-text-muted">Your workspace</p>
    <h1 class="ui-title mt-1 text-2xl text-text-primary">Recent activity</h1>
    <p class="mt-2 text-sm text-text-secondary">Recently opened documents, most recent first.</p>
  </header>
  <RecentView returnTo="/recent" />
</div>
