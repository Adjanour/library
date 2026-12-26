<script lang="ts">
  let { options, value, onPick, ariaLabel }: {
    options: { value: string; label: string }[];
    value: string;
    onPick: (value: string) => void;
    ariaLabel: string;
  } = $props();
</script>

<div class="flex shrink-0 flex-wrap justify-end gap-0.5 rounded-full border border-border bg-surface-2/70 p-1" role="group" aria-label={ariaLabel}>
  {#each options as option (option.value)}
    <button
      type="button"
      class="seg-choice"
      class:on={value === option.value}
      aria-pressed={value === option.value}
      onclick={() => onPick(option.value)}
    >{option.label}</button>
  {/each}
</div>

<style>
  .seg-choice {
    border: 0;
    border-radius: 999px;
    padding: 5px 13px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--text-secondary);
    background: transparent;
    cursor: pointer;
    transition: transform 160ms var(--ease-out), background-color 160ms ease, color 160ms ease;
  }
  .seg-choice:hover { color: var(--text-primary); }
  .seg-choice:active { transform: scale(0.97); }
  .seg-choice.on { background: var(--ink); color: var(--on-ink); font-weight: 600; }
  @media (prefers-reduced-motion: reduce) {
    .seg-choice { transition: background-color 120ms ease, color 120ms ease; }
    .seg-choice:active { transform: none; }
  }
</style>
