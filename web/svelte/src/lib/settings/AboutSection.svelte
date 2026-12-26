<script lang="ts">
  import SettingGroup from "./SettingGroup.svelte";
  import SettingRow from "./SettingRow.svelte";
  import type { AppSettings } from "$lib/api";

  let { settings }: { settings: AppSettings } = $props();
</script>

<div class="space-y-8">
  <section>
    <h3 class="text-lg font-semibold">Library</h3>
    <p class="mt-1 text-sm text-text-secondary">A private, local-first home for books and papers.</p>
  </section>

  <SettingGroup label="About this install">
    <SettingRow title="Version"><span class="text-sm tabular-nums text-text-secondary">{settings.version}</span></SettingRow>
    <SettingRow title="Platform"><span class="text-sm capitalize text-text-secondary">{settings.platform}</span></SettingRow>
    <SettingRow title="Storage"><span class="text-sm text-text-secondary">On this device</span></SettingRow>
  </SettingGroup>
</div>
