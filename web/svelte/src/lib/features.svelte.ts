/**
 * Feature flags.
 *
 * Diagnostics has two levels of off:
 * 1. Build time — `VITE_LIBRARY_DIAGNOSTICS=false` at `pnpm build` time makes
 *    `DIAGNOSTICS_BUILT_IN` a literal `false`, so the guarded dynamic import
 *    of the Diagnostics panel is eliminated and its code is not in the bundle.
 * 2. Runtime — the General settings toggle stores
 *    `library-feature-diagnostics=false`, which hides the UI and stops
 *    telemetry collection in this browser without a rebuild.
 */
const buildValue = import.meta.env.VITE_LIBRARY_DIAGNOSTICS as string | undefined;

export const DIAGNOSTICS_BUILT_IN: boolean = buildValue !== 'false';

function initialDiagnosticsEnabled(): boolean {
  if (!DIAGNOSTICS_BUILT_IN) return false;
  try {
    return localStorage.getItem('library-feature-diagnostics') !== 'false';
  } catch {
    return true;
  }
}

export const diagnosticsState = $state({
  enabled: initialDiagnosticsEnabled(),
});

export function setDiagnosticsEnabled(enabled: boolean): void {
  diagnosticsState.enabled = enabled && DIAGNOSTICS_BUILT_IN;
  try {
    localStorage.setItem('library-feature-diagnostics', enabled ? 'true' : 'false');
  } catch {
    /* storage unavailable: the in-memory state still applies this session */
  }
  window.dispatchEvent(new Event('library-diagnostics-change'));
}
