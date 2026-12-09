<script lang="ts">
  let {
    title,
    message,
    detail = undefined,
    actionHref = '/library',
    actionLabel = 'Browse library',
    onRetry = undefined,
    retrying = false,
    secondaryHref = undefined,
    secondaryLabel = undefined,
    tone = 'empty',
  }: {
    title: string;
    message: string;
    detail?: string;
    actionHref?: string;
    actionLabel?: string;
    onRetry?: () => void;
    retrying?: boolean;
    secondaryHref?: string;
    secondaryLabel?: string;
    tone?: 'empty' | 'error';
  } = $props();
</script>

<section
  class={`rounded-xl border border-dashed p-12 text-center ${tone === 'error' ? 'border-error/40 bg-error/5' : 'border-border bg-surface-1'}`}
  role={tone === 'error' ? 'alert' : undefined}
>
  <h2 class="text-base font-medium tracking-[-0.01em]">{title}</h2>
  <p class="mx-auto mt-2 max-w-md text-sm text-text-secondary">{message}</p>
  {#if detail}<p class="mx-auto mt-2 max-w-md font-mono text-xs break-all text-text-muted">{detail}</p>{/if}
  <div class="mt-6 flex flex-wrap items-center justify-center gap-2">
    {#if onRetry}
      <button type="button" class="ui-button-primary px-4 py-2 text-sm" disabled={retrying} onclick={onRetry}>
        <svg class:animate-spin={retrying} viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M23 4v6h-6" /><path d="M1 20v-6h6" /><path d="M3.5 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" /></svg>
        {retrying ? 'Retrying…' : 'Retry'}
      </button>
    {:else}
      <a class="ui-button-primary px-4 py-2 text-sm" href={actionHref}>{actionLabel}</a>
    {/if}
    {#if secondaryHref && secondaryLabel}
      <a class="ui-button px-4 py-2 text-sm" href={secondaryHref}>{secondaryLabel}</a>
    {/if}
  </div>
</section>
