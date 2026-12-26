<script lang="ts">
  import SettingGroup from "./SettingGroup.svelte";
  import SettingRow from "./SettingRow.svelte";
  import Toggle from "$lib/components/Toggle.svelte";
  import { DIAGNOSTICS_BUILT_IN, diagnosticsState, setDiagnosticsEnabled } from "$lib/features.svelte";
</script>

<div class="space-y-8">
  <section>
    <h3 class="text-lg font-semibold">Diagnostics</h3>
    <p class="mt-1 text-sm leading-5 text-text-secondary">Runtime health, startup performance, and search-index status for this device.</p>
  </section>

  <SettingGroup label="Performance telemetry">
    <SettingRow
      title="Performance diagnostics"
      description={DIAGNOSTICS_BUILT_IN
        ? "Telemetry capture in this browser. Off hides the Diagnostics page and stops collection."
        : "Excluded from this build (VITE_LIBRARY_DIAGNOSTICS=false at build time)."}
    >
      <Toggle
        checked={diagnosticsState.enabled}
        disabled={!DIAGNOSTICS_BUILT_IN}
        ariaLabel="Performance diagnostics"
        label=""
        onChange={(next) => setDiagnosticsEnabled(next)}
      />
    </SettingRow>
  </SettingGroup>

  <SettingGroup label="Reports">
    <a href="/diagnostics" class="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2">
      <svg class="shrink-0 text-text-muted" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 8h2.8l1.8-3.8 3 7.6L11.4 8H14" /></svg>
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-medium text-text-primary">Open Diagnostics page</span>
        <span class="mt-0.5 block text-xs text-text-muted">Runtime status, startup timings, EPUB and search-index reports.</span>
      </span>
      <span class="shrink-0 text-text-muted" aria-hidden="true">→</span>
    </a>
  </SettingGroup>
</div>
