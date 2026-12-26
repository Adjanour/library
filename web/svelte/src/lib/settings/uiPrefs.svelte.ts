import type { Mode } from "$lib/catalogQuery";

/** Local (per-browser) UI preferences, stored in localStorage.
 *  Server-backed settings (scan folders, page size, reading prefs)
 *  stay in the Deno settings API — this module is only for view
 *  defaults that are meaningless off this device. */

export type DefaultView = "dashboard" | Mode;
export type LibraryLayout = "covers" | "table";

const K = {
  defaultView: "library-default-view",
  layout: "library-catalog-view", // shared with the catalog page
  preview: "library-preview-default",
  sidebar: "library-sidebar-collapsed", // shared with the shell
} as const;

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* storage unavailable: preference applies this session only */ }
}

export function getDefaultView(): DefaultView {
  const v = read(K.defaultView);
  return v === "find" || v === "research" || v === "explore" ? v : "dashboard";
}
export function setDefaultView(v: DefaultView) {
  write(K.defaultView, v === "dashboard" ? null : v);
}

export function getLibraryLayout(): LibraryLayout {
  return read(K.layout) === "table" ? "table" : "covers";
}
export function setLibraryLayout(v: LibraryLayout) {
  write(K.layout, v);
}

export function getPreviewDefault(): boolean {
  return read(K.preview) !== "off";
}
export function setPreviewDefault(on: boolean) {
  write(K.preview, on ? "on" : "off");
}

export function getSidebarCollapsed(): boolean {
  return read(K.sidebar) === "1";
}
export function setSidebarCollapsed(collapsed: boolean) {
  write(K.sidebar, collapsed ? "1" : "");
  window.dispatchEvent(new Event("library-sidebar-pref-change"));
}

/** Drop every local UI preference (Settings → reset). */
export function resetUiPrefs() {
  write(K.defaultView, null);
  write(K.layout, null);
  write(K.preview, null);
  write(K.sidebar, null);
  window.dispatchEvent(new Event("library-sidebar-pref-change"));
}
