<script lang="ts">
  /**
   * Slim inline failure notice for partial errors: the page underneath
   * keeps working with whatever data it already has.
   */
  let { message, detail = undefined, onRetry = undefined, retrying = false }: {
    message: string;
    detail?: string;
    onRetry?: () => void;
    retrying?: boolean;
  } = $props();
</script>

<div
  role="alert"
  class="flex items-start gap-3 rounded-xl border border-error/40 bg-error/5 px-4 py-3"
>
  <svg class="mt-0.5 shrink-0 text-error" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    <path d="M8 2 1.8 13.2h12.4L8 2z" />
    <path d="M8 6.2v3.4" />
    <path d="M8 11.4h.01" />
  </svg>
  <div class="min-w-0 flex-1">
    <p class="text-sm font-medium text-text-primary">{message}</p>
    {#if detail}<p class="mt-0.5 font-mono text-xs break-all text-text-muted">{detail}</p>{/if}
  </div>
  {#if onRetry}
    <button type="button" class="ui-button shrink-0 px-3 py-1.5 text-xs" disabled={retrying} onclick={onRetry}>
      <svg class:animate-spin={retrying} viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M23 4v6h-6" /><path d="M1 20v-6h6" /><path d="M3.5 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" /></svg>
      {retrying ? 'Retrying…' : 'Retry'}
    </button>
  {/if}
</div>
