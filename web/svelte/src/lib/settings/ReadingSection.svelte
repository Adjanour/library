<script lang="ts">
  import Select from "$lib/components/Select.svelte";
  import SettingGroup from "./SettingGroup.svelte";
  import SettingRow from "./SettingRow.svelte";
  import SegmentedControl from "./SegmentedControl.svelte";
  import {
    CONTENT_WIDTHS, DEFAULT_READER_PREFERENCES, FONT_SIZES, LINE_HEIGHTS, PDF_ZOOMS,
    loadReaderPreferences, saveReaderPreferences, type ReaderPreferences,
  } from "$lib/readerPreferences";
  import type { AppSettings } from "$lib/api";

  let { settings, onSaveReading }: {
    settings: AppSettings;
    onSaveReading: (preferences: ReaderPreferences) => Promise<void>;
  } = $props();

  let readerPreferences = $state<ReaderPreferences>({ ...DEFAULT_READER_PREFERENCES });
  let savingReading = $state(false);
  let readingSaved = $state(false);
  let readingError = $state("");
  let noteTimer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    readerPreferences = settings.reading_preferences ?? loadReaderPreferences();
  });

  const typefaceOptions = [
    { value: "default", label: "IBM Plex Serif" },
    { value: "sans", label: "Inter" },
    { value: "serif", label: "Serif" },
    { value: "newsreader", label: "Newsreader" },
    { value: "mono", label: "Monospace" },
  ];

  async function persistReading() {
    savingReading = true;
    readingError = "";
    try {
      await onSaveReading({ ...readerPreferences });
      saveReaderPreferences(readerPreferences);
      readingSaved = true;
      if (noteTimer) clearTimeout(noteTimer);
      noteTimer = setTimeout(() => { readingSaved = false; }, 2500);
    } catch {
      readingError = "Could not save reading preferences.";
    } finally {
      savingReading = false;
    }
  }

  function setField<K extends keyof ReaderPreferences>(key: K, value: ReaderPreferences[K]) {
    readerPreferences[key] = value;
    void persistReading();
  }

  function step(key: "fontSize" | "lineHeight" | "contentWidth" | "pdfZoom", values: readonly number[], delta: number) {
    const current = readerPreferences[key];
    const index = values.indexOf(current);
    const next = values[Math.max(0, Math.min(values.length - 1, (index < 0 ? 0 : index) + delta))];
    if (next !== current) setField(key, next as ReaderPreferences[typeof key]);
  }

  function reset() {
    readerPreferences = { ...DEFAULT_READER_PREFERENCES };
    void persistReading();
  }
</script>

{#snippet stepper(label: string, sub: string, valueText: string, canMinus: boolean, canPlus: boolean, onMinus: () => void, onPlus: () => void)}
  <SettingRow title={label} description={sub}>
    <div class="flex shrink-0 items-center gap-1">
      <button type="button" class="ui-button grid size-8 place-items-center !px-0 text-sm" disabled={!canMinus} aria-label={`Decrease ${label}`} onclick={onMinus}>−</button>
      <span class="w-16 text-center text-sm tabular-nums">{valueText}</span>
      <button type="button" class="ui-button grid size-8 place-items-center !px-0 text-sm" disabled={!canPlus} aria-label={`Increase ${label}`} onclick={onPlus}>+</button>
    </div>
  </SettingRow>
{/snippet}

<div class="space-y-8">
  <section>
    <h3 class="text-lg font-semibold">Reading preferences</h3>
    <p class="mt-1 text-sm leading-5 text-text-secondary">Defaults used whenever a PDF or EPUB opens. Changes save immediately; the in-reader controls adjust the same preferences for the current book.</p>
  </section>

  <SettingGroup label="EPUB">
    <SettingRow title="Typeface" description="Book text font. Newsreader is optimized for screens.">
      <Select id="reader-font" label="Typeface" class="w-44 shrink-0" value={readerPreferences.fontFamily} options={typefaceOptions} onchange={(value) => setField("fontFamily", value as ReaderPreferences["fontFamily"])} />
    </SettingRow>
    {@render stepper("Text size", "Scales book text relative to the publisher size.", `${readerPreferences.fontSize}%`, readerPreferences.fontSize !== FONT_SIZES[0], readerPreferences.fontSize !== FONT_SIZES[FONT_SIZES.length - 1], () => step("fontSize", FONT_SIZES, -1), () => step("fontSize", FONT_SIZES, 1))}
    {@render stepper("Line spacing", "Vertical rhythm between lines of book text.", `${readerPreferences.lineHeight}`, readerPreferences.lineHeight !== LINE_HEIGHTS[0], readerPreferences.lineHeight !== LINE_HEIGHTS[LINE_HEIGHTS.length - 1], () => step("lineHeight", LINE_HEIGHTS, -1), () => step("lineHeight", LINE_HEIGHTS, 1))}
    {@render stepper("Text column", "Maximum width of the reading column on wide screens.", `${readerPreferences.contentWidth}px`, readerPreferences.contentWidth !== CONTENT_WIDTHS[0], readerPreferences.contentWidth !== CONTENT_WIDTHS[CONTENT_WIDTHS.length - 1], () => step("contentWidth", CONTENT_WIDTHS, -1), () => step("contentWidth", CONTENT_WIDTHS, 1))}
    <SettingRow title="EPUB theme" description="Paper color for books. Match app follows your app appearance.">
      <SegmentedControl ariaLabel="EPUB theme" options={[
        { value: "auto", label: "Match app" }, { value: "light", label: "Light" }, { value: "sepia", label: "Sepia" },
        { value: "dark", label: "Dark" }, { value: "black", label: "Black" },
      ]} value={readerPreferences.theme} onPick={(v) => setField("theme", v as ReaderPreferences["theme"])} />
    </SettingRow>
    <SettingRow title="Page flow" description="Pages turn one screen at a time; Scroll flows through the whole book.">
      <SegmentedControl ariaLabel="Page flow" options={[
        { value: "paginated", label: "Pages" }, { value: "scrolled", label: "Scroll" },
      ]} value={readerPreferences.flow} onPick={(v) => setField("flow", v as ReaderPreferences["flow"])} />
    </SettingRow>
    <SettingRow title="Page spread" description="Two pages side by side in paginated mode on wide screens.">
      <SegmentedControl ariaLabel="Page spread" options={[
        { value: "none", label: "Single" }, { value: "both", label: "Two pages" },
      ]} value={readerPreferences.spread} onPick={(v) => setField("spread", v as ReaderPreferences["spread"])} />
    </SettingRow>
  </SettingGroup>

  <SettingGroup label="PDF">
    {@render stepper("PDF zoom", "Opening zoom for PDFs. Fit-width stays available in the toolbar.", `${readerPreferences.pdfZoom}%`, readerPreferences.pdfZoom !== PDF_ZOOMS[0], readerPreferences.pdfZoom !== PDF_ZOOMS[PDF_ZOOMS.length - 1], () => step("pdfZoom", PDF_ZOOMS, -1), () => step("pdfZoom", PDF_ZOOMS, 1))}
  </SettingGroup>

  <div class="flex flex-wrap items-center gap-3">
    <p class="min-w-0 flex-1 text-xs {readingError ? 'text-error' : 'text-text-muted'}" role="status">
      {#if readingError}{readingError}{:else if savingReading}Saving…{:else if readingSaved}Saved.{/if}
    </p>
    <button type="button" class="ui-button" onclick={reset}>Reset defaults</button>
  </div>
</div>
