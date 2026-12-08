/// <reference lib="dom" />

import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "npm:playwright-core@1.63.0";

const [binary, epub, pdf] = Deno.args;
if (!binary || !epub || !pdf) {
  throw new Error(
    "usage: desktop_reader_workflow.ts <app> <epub> <two-page PDF with outline>",
  );
}

const app = await Deno.realPath(binary);
const profile = await Deno.makeTempDir({ prefix: "library-reader-workflow-" });
const database = join(profile, "test.db");
const seed = fileURLToPath(
  new URL("../../deno/scripts/seed-reader-smoke.ts", import.meta.url),
);
let desktop: Deno.ChildProcess | undefined;
let desktopOutput: Promise<void> | undefined;
let launchOutput = "";

async function seedItem(path: string): Promise<number> {
  const result = await new Deno.Command(Deno.execPath(), {
    args: ["run", "--allow-all", seed, database, await Deno.realPath(path)],
    stdout: "piped",
    stderr: "inherit",
  }).output();
  assert(result.success, "could not seed reader fixture");
  return JSON.parse(new TextDecoder().decode(result.stdout)).item_id;
}

async function eventually<T>(
  read: () => Promise<T>,
  matches: (value: T) => boolean,
): Promise<T> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await read();
    if (matches(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("timed out waiting for expected reader state");
}

try {
  const epubId = await seedItem(epub);
  const pdfId = await seedItem(pdf);
  desktop = new Deno.Command(app, {
    cwd: dirname(app),
    env: {
      XDG_CACHE_HOME: join(profile, "cache"),
      XDG_CONFIG_HOME: join(profile, "config"),
      XDG_DATA_HOME: join(profile, "data"),
      LIBRARY_DB_PATH: database,
    },
    stdout: "piped",
    stderr: "inherit",
  }).spawn();
  const output = desktop.stdout.pipeThrough(new TextDecoderStream());
  desktopOutput = (async () => {
    for await (const chunk of output) launchOutput += chunk;
  })();
  const port = await eventually(
    () => Promise.resolve(launchOutput.match(/http:\/\/localhost:(\d+)/)?.[1]),
    Boolean,
  );
  const baseURL = `http://localhost:${port}`;
  const browser = await chromium.launch({
    executablePath: Deno.env.get("CHROMIUM_BIN") ?? "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage({
      baseURL,
      viewport: { width: 1100, height: 760 },
    });
    page.setDefaultTimeout(8_000);
    const progress = async (id: number) =>
      (await page.request.get(`/api/reading/progress/${id}`)).json();

    await page.goto(`/reader/${epubId}`);
    const body = page.frameLocator("iframe").locator("body");
    await body.waitFor();
    const fontSize = () =>
      body.evaluate((element) => getComputedStyle(element).fontSize);
    const originalSize = await fontSize();
    await page.getByRole("button", { name: "Reader settings" }).click();
    await page.getByTitle("Larger font").click();
    await eventually(fontSize, (size) => size !== originalSize);
    await page.getByRole("button", { name: "Add bookmark" }).click();
    await page.getByRole("button", { name: "Remove bookmark", exact: true })
      .waitFor();

    for (
      const [item_id, title] of [[pdfId, "PDF fixture"], [
        epubId,
        "EPUB fixture",
      ]] as const
    ) {
      const queued = await page.request.post("/api/reading/queue", {
        data: { item_id, title, author: "" },
      });
      assert(queued.ok(), await queued.text());
    }
    await page.goto(`/reader/${pdfId}`);
    await page.getByTitle("Fit to width").click();
    assert.equal(
      await page.getByTitle("Fit to width").getAttribute("aria-pressed"),
      "true",
    );
    await page.getByRole("button", { name: "Table of contents" }).click();
    await page.getByRole("button", { name: "Second page", exact: true })
      .click();
    await page.getByRole("button", { name: "Finish reading" }).waitFor();
    const lastPage = await eventually(
      () => progress(pdfId),
      (value) => value.current_page === 2,
    );
    assert.equal(lastPage.progress_percent, 100);
    assert.equal(lastPage.status, "reading");
    await page.getByRole("button", { name: "Add bookmark" }).click();
    await page.getByRole("button", { name: "Remove bookmark", exact: true })
      .waitFor();
    await page.close();

    const reopened = await browser.newPage({
      baseURL,
      viewport: { width: 1100, height: 760 },
    });
    reopened.setDefaultTimeout(8_000);
    await reopened.goto(`/reader/${pdfId}`);
    await reopened.getByRole("button", { name: "Remove bookmark", exact: true })
      .waitFor();
    assert.equal(
      await reopened.getByRole("spinbutton", { name: "PDF page number" })
        .inputValue(),
      "2",
    );
    await reopened.getByRole("button", { name: "Finish reading" }).click();
    await reopened.waitForURL((url) => url.pathname === `/reader/${epubId}`);
    await reopened.getByRole("button", { name: "Show EPUB bookmarks" }).click();
    await reopened.getByRole("complementary", { name: "Bookmarks" })
      .getByText("1 saved", { exact: true }).waitFor();
    const finished =
      await (await reopened.request.get(`/api/reading/progress/${pdfId}`))
        .json();
    assert.equal(finished.status, "finished");
    assert.equal(finished.location, "pdf-page:2");
    assert.deepEqual(
      (await (await reopened.request.get("/api/reading/queue")).json()).map((
        entry: { item_id: number },
      ) => entry.item_id),
      [epubId],
    );
    console.log(
      "Packaged reader workflow passed: EPUB live font and bookmark, PDF contents, fit, bookmark, resume, and queue completion",
    );
  } finally {
    await browser.close();
  }
} catch (error) {
  console.error(launchOutput);
  throw error;
} finally {
  if (desktop) {
    try {
      desktop.kill("SIGTERM");
    } catch { /* already exited */ }
    await desktop.status;
  }
  await desktopOutput;
  await Deno.remove(profile, { recursive: true });
}
