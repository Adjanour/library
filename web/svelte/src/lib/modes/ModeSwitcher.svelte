<script lang="ts">
  import { catalogModes, type Mode } from "$lib/catalogQuery";

  let { mode, onSelect }: { mode: Mode; onSelect: (mode: Mode) => void } = $props();

  const labels: Record<Mode, string> = { find: "Find", research: "Research", explore: "Explore" };
</script>

<div class="mode-switcher" role="group" aria-label="Library mode">
  {#each catalogModes as m (m)}
    <button
      type="button"
      class="mode-choice"
      aria-pressed={mode === m}
      onclick={() => onSelect(m)}
    >{labels[m]}</button>
  {/each}
</div>

<style>
  .mode-switcher {
    display: inline-flex;
    gap: 2px;
    padding: 3px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--surface-2);
  }
  .mode-choice {
    border: 0;
    border-radius: 999px;
    padding: 4px 13px;
    font-size: 13px;
    color: var(--text-secondary);
    background: transparent;
    cursor: pointer;
    transition: transform 160ms var(--ease-out), background-color 180ms var(--ease-out), color 180ms var(--ease-out);
  }
  .mode-choice:hover { color: var(--text-primary); }
  .mode-choice:active { transform: scale(0.97); }
  .mode-choice[aria-pressed="true"] { background: var(--ink); color: var(--on-ink); font-weight: 600; }
  @media (prefers-reduced-motion: reduce) {
    .mode-choice { transition: background-color 120ms ease, color 120ms ease; }
    .mode-choice:active { transform: none; }
  }
</style>
