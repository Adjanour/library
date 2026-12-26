<script lang="ts">
  import type { Snippet } from "svelte";

  let { label, children }: { label: string; children: Snippet } = $props();
</script>

<section>
  <h3 class="ui-label text-text-muted">{label}</h3>
  <div class="mt-2 divide-y divide-border rounded-xl border border-border bg-surface-1">
    {@render children()}
  </div>
</section>
