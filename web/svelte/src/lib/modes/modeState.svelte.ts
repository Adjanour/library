import type { Mode } from "$lib/catalogQuery";
import { getDefaultView } from "$lib/settings/uiPrefs.svelte";

/** Last-used library mode, persisted so landing on /library without an
 *  explicit mode param returns to the mode the user left. The URL param
 *  (when present) always wins — see catalogQuery.modeFromParams. */
const KEY = "library-mode";

let current = $state<Mode>("find");

export function initModeState(initial: Mode) {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
  if (initial !== "find") { current = initial; return; }
  if (saved === "research" || saved === "explore") { current = saved; return; }
  const preferred = getDefaultView();
  current = preferred === "dashboard" ? "find" : preferred;
}

export function rememberMode(mode: Mode) {
  current = mode;
  if (typeof localStorage !== "undefined") localStorage.setItem(KEY, mode);
}

export function lastMode(): Mode {
  return current;
}
