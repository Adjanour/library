<script lang="ts">
  import type { Snippet } from "svelte";

  export type SettingsSectionId = "general" | "library" | "reading" | "cloud" | "diagnostics" | "shortcuts" | "about";

  let { active = $bindable<SettingsSectionId>("general"), showDiagnostics = true, children }: {
    active?: SettingsSectionId;
    showDiagnostics?: boolean;
    children: Snippet;
  } = $props();

  const rail = $derived<{ id: SettingsSectionId; label: string }[]>([
    { id: "general", label: "General" },
    { id: "library", label: "Library" },
    { id: "reading", label: "Reading" },
    { id: "cloud", label: "Cloud" },
    ...(showDiagnostics ? [{ id: "diagnostics" as SettingsSectionId, label: "Diagnostics" }] : []),
    { id: "shortcuts", label: "Shortcuts" },
    { id: "about", label: "About" },
  ]);
</script>

{#snippet railIcon(name: SettingsSectionId)}
  <svg class="shrink-0" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    {#if name === "general"}
      <path d="M2.8 5h10.4M2.8 11h10.4" /><path d="M5.5 3v4M10.5 9v4" />
    {:else if name === "library"}
      <path d="M2 4.8A1.8 1.8 0 0 1 3.8 3h2.9l1.6 2h4.9c1 0 1.8.8 1.8 1.8v5.4A1.8 1.8 0 0 1 13.2 14H3.8A1.8 1.8 0 0 1 2 12.2z" />
    {:else if name === "reading"}
      <path d="M8 13.5C6.6 12.4 4.7 11.9 2.5 12.1V3.6c2.2-.2 4.1.3 5.5-1.4 1.4-1.1 3.3-1.6 5.5-1.4v8.5c-2.2-.2-4.1.3-5.5 1.4z" /><path d="M8 5v8.5" />
    {:else if name === "cloud"}
      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
    {:else if name === "diagnostics"}
      <path d="M2 8h2.8l1.8-3.8 3 7.6L11.4 8H14" />
    {:else if name === "shortcuts"}
      <path d="M2 4.5h12v7H2z" /><path d="M4.3 8h.01M8 8h.01M11.7 8h.01M5 11h6" />
    {:else}
      <circle cx="8" cy="8" r="5.8" /><path d="M8 7.4v3.2" /><path d="M8 5h.01" />
    {/if}
  </svg>
{/snippet}

<div class="grid items-start gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
  <nav class="lg:sticky lg:top-24" aria-label="Settings sections">
    <div class="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {#each rail as item (item.id)}
        <button
          type="button"
          class="settings-rail-item"
          class:on={active === item.id}
          aria-current={active === item.id ? "page" : undefined}
          onclick={() => (active = item.id)}
        >
          {@render railIcon(item.id)}{item.label}
        </button>
      {/each}
    </div>
  </nav>

  <div class="min-w-0 max-w-3xl">
    {@render children()}
  </div>
</div>

<style>
  .settings-rail-item {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border: 0;
    border-radius: 10px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 14px;
    white-space: nowrap;
    text-align: left;
    cursor: pointer;
    transition: background-color 160ms ease, color 160ms ease, transform 160ms var(--ease-out);
  }
  .settings-rail-item:hover { background: var(--surface-2); color: var(--text-primary); }
  .settings-rail-item:active { transform: scale(0.98); }
  .settings-rail-item.on { background: var(--surface-3); color: var(--text-primary); font-weight: 600; }
  @media (prefers-reduced-motion: reduce) {
    .settings-rail-item { transition: background-color 120ms ease, color 120ms ease; }
    .settings-rail-item:active { transform: none; }
  }
</style>
