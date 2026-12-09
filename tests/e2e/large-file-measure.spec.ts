// SPDX-License-Identifier: GPL-3.0-or-later

// The measurement of saving and opening a large file in the browser
// (docs/adr/0067-saving-and-opening-in-pieces.md, "Measurements"): a file
// with one asset of LARGE_MEASURE_GIB GiB (made by bench/src/large-file.ts)
// is opened with the file chooser, then saved as a file (Chromium: a file of
// the origin private file system, written a piece at a time and read back;
// Firefox: a download). Each is timed, and the memory of the browser's
// processes is sampled every quarter second meanwhile (Linux; PSS, shared
// pages counted once). The browser runs with a profile on the disk, as the
// user's does. Without LARGE_MEASURE_GIB the test is skipped.
//
// The profile and the files go to the system's temporary folder: point
// TMPDIR at a disk (not a tmpfs, which is memory) with room for three
// copies of the file.
//
//   TMPDIR=/some/disk LARGE_MEASURE_GIB=1 LARGE_MEASURE_BROWSER=firefox \
//     pnpm --filter @galatsa/e2e exec playwright test large-file-measure --project=chromium

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, firefox, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";
import { browserMemory } from "./process-memory.ts";

const GIB = process.env["LARGE_MEASURE_GIB"];
const BROWSER = process.env["LARGE_MEASURE_BROWSER"] ?? "chromium";
const URL = `http://localhost:${WEB_PORT}/?lang=en`;
const ROOT = join(import.meta.dirname, "..", "..");

interface DevApp {
  state: {
    reading: unknown;
    editor: unknown;
    document: {
      state: { savingFile: boolean; status: { unsavedToFile: boolean } };
    } | null;
  };
}
type Dev = Window & { galatsaDev?: { app(): DevApp | null } };

/** Before the page's scripts: the file chooser to open; Chromium saves to a private file. */
function pickers(): void {
  const w = window as unknown as {
    showSaveFilePicker?: unknown;
    showOpenFilePicker?: unknown;
  };
  if (typeof w.showSaveFilePicker !== "function") return;
  w.showOpenFilePicker = undefined;
  w.showSaveFilePicker = async (options: { suggestedName: string }) => {
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle(options.suggestedName, { create: true });
  };
}

/** Runs `work`, sampling the browser's memory; its time in ms and the highest MB. */
async function measured(
  work: () => Promise<void>,
): Promise<{ ms: number; peakMB: number | null }> {
  let peak: number | null = null;
  const sample = (): void => {
    const bytes = browserMemory();
    if (bytes !== null) peak = Math.max(peak ?? 0, bytes);
  };
  sample();
  const timer = setInterval(sample, 250);
  const began = Date.now();
  try {
    await work();
  } finally {
    clearInterval(timer);
    sample();
  }
  return {
    ms: Date.now() - began,
    peakMB: peak === null ? null : Math.round(peak / 1e6),
  };
}

test.describe("a large file saved and opened in the browser (LARGE_MEASURE_GIB)", () => {
  test.skip(GIB === undefined, "LARGE_MEASURE_GIB is not set");

  test("time and memory of opening and saving", async () => {
    test.setTimeout(3_600_000);
    const type = { chromium, firefox }[BROWSER];
    if (type === undefined) throw new Error(`Unknown browser ${BROWSER}`);
    const folder = mkdtempSync(join(tmpdir(), "galatsa-large-measure-"));
    const file = join(folder, "Large.galatsa");
    const made = spawnSync(
      process.execPath,
      [
        "--conditions=@galatsa/source",
        join("bench", "src", "large-file.ts"),
        "make",
        file,
        String(Math.round(Number(GIB) * 2 ** 30)),
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    if (made.status !== 0) throw new Error(made.stderr);
    const figures: Record<string, unknown> = {
      browser: BROWSER,
      fileBytes: statSync(file).size,
    };
    const mb = (): number | null => {
      const bytes = browserMemory();
      return bytes === null ? null : Math.round(bytes / 1e6);
    };
    try {
      const context = await type.launchPersistentContext(join(folder, "profile"), {
        headless: true,
        acceptDownloads: true,
      });
      try {
        const page: Page = context.pages()[0] ?? (await context.newPage());
        await page.addInitScript(pickers);
        await page.goto(URL);
        await page.waitForFunction(
          () => Boolean((window as Dev).galatsaDev?.app()?.state.editor),
          null,
          {
            timeout: 120_000,
          },
        );
        await page.waitForTimeout(5000);
        figures["baseMB"] = mb();
        const toolbar = page.getByRole("toolbar", { name: "Toolbar" });
        figures["open"] = await measured(async () => {
          const [chooser] = await Promise.all([
            page.waitForEvent("filechooser"),
            toolbar.locator('button[data-id="editor/open-file"]').click(),
          ]);
          await chooser.setFiles(file);
          await page.waitForFunction(
            () => {
              const app = (window as Dev).galatsaDev!.app()!;
              return app.state.reading === null && app.state.document !== null;
            },
            null,
            { timeout: 3_000_000, polling: 250 },
          );
        });
        await page.waitForTimeout(5000);
        figures["afterOpenMB"] = mb();
        figures["save"] = await measured(async () => {
          if (BROWSER === "chromium") {
            // The save's own result, as the toolbar's button gets it.
            const result = await page.evaluate(async () => {
              const doc = (window as Dev).galatsaDev!.app()!.state
                .document as unknown as {
                saveFile(): Promise<{ ok: boolean } | null>;
              };
              return doc.saveFile();
            });
            if (result?.ok !== true) throw new Error(JSON.stringify(result));
          } else {
            const [download] = await Promise.all([
              page.waitForEvent("download", { timeout: 3_000_000 }),
              toolbar.locator('button[data-id="editor/save-file"]').click(),
            ]);
            await download.saveAs(join(folder, "Saved.galatsa"));
          }
        });
        await page.waitForTimeout(5000);
        figures["afterSaveMB"] = mb();
      } finally {
        await context.close();
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    console.log(JSON.stringify(figures));
    await test.info().attach("figures", { body: JSON.stringify(figures, null, 2) });
  });
});
