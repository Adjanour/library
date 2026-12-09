<script lang="ts">
  /** Switch-style toggle, styled after shadcn's Switch. */
  let { checked, onChange, label, disabled = false, ariaLabel = undefined }: {
    checked: boolean;
    onChange: (next: boolean) => void;
    label: string;
    disabled?: boolean;
    ariaLabel?: string;
  } = $props();
</script>

<button
  type="button"
  role="switch"
  aria-checked={checked}
  aria-label={ariaLabel}
  {disabled}
  class="group inline-flex items-center gap-2 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface-0 disabled:cursor-not-allowed disabled:opacity-50"
  onclick={() => onChange(!checked)}
>
  <span
    class="relative inline-flex h-4.5 w-8 shrink-0 rounded-full border border-border transition-[background-color,border-color] duration-300 [transition-timing-function:cubic-bezier(0.34,1.4,0.64,1)] {checked
      ? 'border-ink bg-ink'
      : 'bg-surface-3 group-hover:bg-surface-3/80'}"
    aria-hidden="true"
  >
    <span
      class="pointer-events-none absolute left-[3px] top-1/2 block h-3 w-3 -translate-y-1/2 rounded-full bg-on-ink shadow transition-transform duration-300 [transition-timing-function:cubic-bezier(0.34,1.4,0.64,1)] {checked
        ? 'translate-x-[14px]'
        : 'translate-x-0'}"
    ></span>
  </span>
  <span class="text-xs text-text-secondary group-hover:text-text-primary">{label}</span>
</button>
