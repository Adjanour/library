<script lang="ts">
  import SettingGroup from "./SettingGroup.svelte";
  import SettingRow from "./SettingRow.svelte";
  import SegmentedControl from "./SegmentedControl.svelte";
  import Toggle from "$lib/components/Toggle.svelte";
  import {
    getDefaultView, setDefaultView, getLibraryLayout, setLibraryLayout,
    getPreviewDefault, setPreviewDefault, getSidebarCollapsed, setSidebarCollapsed,
    resetUiPrefs, type DefaultView, type LibraryLayout,
  } from "./uiPrefs.svelte";

  type ThemeMode = "system" | "light" | "dark";
  type MotionMode = "system" | "reduced" | "full";

  function storedTheme(): ThemeMode {
    try {
      const v = localStorage.getItem("library-theme");
      return v === "dark" || v === "light" ? v : "system";
    } catch { return "system"; }
  }
  function storedMotion(): MotionMode {
    try {
      const v = localStorage.getItem("library-motion");
      return v === "reduced" || v === "full" ? v : "system";
    } catch { return "system"; }
  }

  let themeMode = $state<ThemeMode>(storedTheme());
  let motionMode = $state<MotionMode>(storedMotion());
  let defaultView = $state<DefaultView>(getDefaultView());
  let layout = $state<LibraryLayout>(getLibraryLayout());
  let previewDefault = $state(getPreviewDefault());
  let sidebarCollapsed = $state(getSidebarCollapsed());
  let confirmReset = $state(false);

  function setTheme(mode: ThemeMode) {
    themeMode = mode;
    try {
      if (mode === "system") localStorage.removeItem("library-theme");
      else localStorage.setItem("library-theme", mode);
    } catch { /* storage unavailable */ }
    const dark = mode === "dark" || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    window.dispatchEvent(new Event("library-theme-change"));
  }
  function setMotion(mode: MotionMode) {
    motionMode = mode;
    try {
      if (mode === "system") localStorage.removeItem("library-motion");
      else localStorage.setItem("library-motion", mode);
    } catch { /* storage unavailable */ }
  }
  function pickLayout(v: string) { layout = v as LibraryLayout; setLibraryLayout(layout); }
  function pickPreview(v: string) { previewDefault = v === "on"; setPreviewDefault(previewDefault); }
  function pickSidebar(v: string) { sidebarCollapsed = v === "collapsed"; setSidebarCollapsed(sidebarCollapsed); }
  function resetAll() {
    if (!confirmReset) { confirmReset = true; return; }
    resetUiPrefs();
    themeMode = "system"; setTheme("system");
    motionMode = "system"; setMotion("system");
    defaultView = "dashboard"; layout = "covers"; previewDefault = true; sidebarCollapsed = false;
    confirmReset = false;
  }
</script>

<div class="space-y-8">
  <SettingGroup label="Appearance">
    <SettingRow title="Theme" description="System follows your operating system appearance.">
      <SegmentedControl ariaLabel="Theme" options={[
        { value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" },
      ]} value={themeMode} onPick={(v) => setTheme(v as ThemeMode)} />
    </SettingRow>
    <SettingRow title="Motion" description="Animations and transitions across the app.">
      <SegmentedControl ariaLabel="Motion" options={[
        { value: "system", label: "System" }, { value: "reduced", label: "Reduced" }, { value: "full", label: "Full" },
      ]} value={motionMode} onPick={(v) => setMotion(v as MotionMode)} />
    </SettingRow>
  </SettingGroup>

  <SettingGroup label="Startup">
    <SettingRow title="Default view" description="Where Library opens on launch. Dashboard stays one click away in the sidebar.">
      <SegmentedControl ariaLabel="Default view" options={[
        { value: "dashboard", label: "Dashboard" }, { value: "find", label: "Find" },
        { value: "research", label: "Research" }, { value: "explore", label: "Explore" },
      ]} value={defaultView} onPick={(v) => { defaultView = v as DefaultView; setDefaultView(defaultView); }} />
    </SettingRow>
    <SettingRow title="Default library layout" description="Covers or table when All Library opens (the view toggle still overrides per visit).">
      <SegmentedControl ariaLabel="Default library layout" options={[
        { value: "covers", label: "Covers" }, { value: "table", label: "Table" },
      ]} value={layout} onPick={pickLayout} />
    </SettingRow>
    <SettingRow title="Preview pane" description="Show the item preview when a book is selected in All Library.">
      <SegmentedControl ariaLabel="Preview pane" options={[
        { value: "on", label: "On" }, { value: "off", label: "Off" },
      ]} value={previewDefault ? "on" : "off"} onPick={pickPreview} />
    </SettingRow>
    <SettingRow title="Sidebar" description="Start with the sidebar expanded or collapsed. Ctrl+\ toggles it anytime.">
      <SegmentedControl ariaLabel="Sidebar" options={[
        { value: "expanded", label: "Expanded" }, { value: "collapsed", label: "Collapsed" },
      ]} value={sidebarCollapsed ? "collapsed" : "expanded"} onPick={pickSidebar} />
    </SettingRow>
  </SettingGroup>

  <SettingGroup label="Reset">
    <SettingRow title="Reset local preferences" description="Theme, motion, startup view, layout, preview pane, and sidebar — back to defaults. Library folders and reading preferences are not touched.">
      <button
        type="button"
        class={confirmReset ? "ui-button-danger ui-button" : "ui-button"}
        onclick={resetAll}
        onblur={() => (confirmReset = false)}
      >{confirmReset ? "Click again to reset" : "Reset defaults"}</button>
    </SettingRow>
  </SettingGroup>
</div>
