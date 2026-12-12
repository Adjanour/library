<script lang="ts">
  import { onMount } from 'svelte';
  import Toggle from '$lib/components/Toggle.svelte';
  import { DIAGNOSTICS_BUILT_IN, diagnosticsState, setDiagnosticsEnabled } from '$lib/features.svelte';

  type ThemeMode = 'system' | 'light' | 'dark';
  type MotionMode = 'system' | 'reduced' | 'full';

  let themeMode = $state<ThemeMode>('system');
  let motionMode = $state<MotionMode>('system');

  onMount(() => {
    const syncThemeMode = () => {
      const saved = localStorage.getItem('library-theme');
      themeMode = saved === 'dark' || saved === 'light' ? saved : 'system';
    };
    syncThemeMode();
    window.addEventListener('library-theme-change', syncThemeMode);
    const savedTheme = localStorage.getItem('library-theme');
    themeMode = savedTheme === 'dark' || savedTheme === 'light' ? savedTheme : 'system';
    const savedMotion = localStorage.getItem('library-motion');
    motionMode = savedMotion === 'reduced' || savedMotion === 'full' ? savedMotion : 'system';
    return () => window.removeEventListener('library-theme-change', syncThemeMode);
  });

  function setTheme(mode: ThemeMode) {
    themeMode = mode;
    if (mode === 'system') localStorage.removeItem('library-theme');
    else localStorage.setItem('library-theme', mode);
    const dark =
      mode === 'dark' ||
      (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    window.dispatchEvent(new Event('library-theme-change'));
  }

  function setMotion(mode: MotionMode) {
    motionMode = mode;
    if (mode === 'system') localStorage.removeItem('library-motion');
    else localStorage.setItem('library-motion', mode);
  }

  const themeOptions: { value: ThemeMode; label: string }[] = [
    { value: 'system', label: 'System' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
  ];
  const motionOptions: { value: MotionMode; label: string }[] = [
    { value: 'system', label: 'System' },
    { value: 'reduced', label: 'Reduced' },
    { value: 'full', label: 'Full' },
  ];
</script>

{#snippet segmented<T extends string>(options: { value: T; label: string }[], current: T, onPick: (value: T) => void, label: string)}
  <div class="flex shrink-0 gap-0.5 rounded-full border border-border bg-surface-2/70 p-1 shadow-sm" role="group" aria-label={label}>
    {#each options as option (option.value)}
      <button
        type="button"
        class="rounded-full px-3 py-1.5 text-xs font-medium transition-colors {current === option.value ? 'bg-surface-3 text-text-primary shadow-sm' : 'text-text-secondary hover:text-text-primary'}"
        aria-pressed={current === option.value}
        onclick={() => onPick(option.value)}
      >{option.label}</button>
    {/each}
  </div>
{/snippet}

<div class="space-y-6">
  <section>
    <p class="ui-label text-text-muted">Appearance</p>
    <div class="mt-2 divide-y divide-border rounded-xl border border-border bg-surface-1">
      <div class="flex flex-wrap items-center gap-3 px-4 py-3">
        <svg class="shrink-0 text-text-muted" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="8" cy="8" r="3" /><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M12.6 3.4l-1 1M4.4 11.6l-1 1" /></svg>
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium">Theme</p>
          <p class="mt-0.5 text-xs text-text-muted">System follows your operating system appearance.</p>
        </div>
        {@render segmented(themeOptions, themeMode, setTheme, 'Theme')}
      </div>
      <div class="flex flex-wrap items-center gap-3 px-4 py-3">
        <svg class="shrink-0 text-text-muted" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 8h2.5l1.7-3.4L8.6 12l1.7-4H14" /></svg>
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium">Motion</p>
          <p class="mt-0.5 text-xs text-text-muted">Animations and transitions across the app.</p>
        </div>
        {@render segmented(motionOptions, motionMode, setMotion, 'Motion')}
      </div>
    </div>
  </section>

  <section>
    <p class="ui-label text-text-muted">Diagnostics</p>
    <div class="mt-2 divide-y divide-border rounded-xl border border-border bg-surface-1">
      <div class="flex flex-wrap items-center gap-3 px-4 py-3">
        <svg class="shrink-0 text-text-muted" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 8h2.8l1.8-3.8 3 7.6L11.4 8H14" /></svg>
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium">Performance diagnostics</p>
          <p class="mt-0.5 text-xs text-text-muted">
            {#if DIAGNOSTICS_BUILT_IN}
              Telemetry capture and the Diagnostics page in this browser. Off hides the page and stops collection.
            {:else}
              Excluded from this build (`VITE_LIBRARY_DIAGNOSTICS=false` at build time).
            {/if}
          </p>
        </div>
        <Toggle
          checked={diagnosticsState.enabled}
          disabled={!DIAGNOSTICS_BUILT_IN}
          ariaLabel="Performance diagnostics"
          label=""
          onChange={(next) => setDiagnosticsEnabled(next)}
        />
      </div>
    </div>
  </section>
</div>
