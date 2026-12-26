<script lang="ts">
  import type { Snippet } from "svelte";

  let { title, description, children }: {
    title: string;
    description?: string;
    children: Snippet;
  } = $props();
</script>

<div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
  <div class="min-w-0 flex-1">
    <p class="text-sm font-medium text-text-primary">{title}</p>
    {#if description}<p class="mt-0.5 text-xs leading-4 text-text-muted">{description}</p>{/if}
  </div>
  {@render children()}
</div>
