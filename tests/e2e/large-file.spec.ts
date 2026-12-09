// SPDX-License-Identifier: GPL-3.0-or-later

// Saving and opening a file a piece at a time
// (docs/adr/0067-saving-and-opening-in-pieces.md): a presentation with an
// asset of 24 MiB (several pieces) is opened with the browser's file
// chooser, with progress that ends at 100 %; saved as a file (Chromium: a
// file of the origin private file system, written a piece at a time and read
// back; Firefox: a download), with progress; the saved file holds the asset,
// checked by its id outside the browser. An opening cancelled half way
// keeps the open document and stores nothing; in Chromium it is cancelled
// with the "Cancel opening" button, while the processor is slowed so that
// the button is there long enough to press.
//
// Runs in the "chromium" and "editor-firefox" projects.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en`;
const ROOT = join(import.meta.dirname, "..", "..");

/** Runs bench/src/large-file.ts; its JSON. */
function largeFile(args: string[]): Record<string, unknown> {
  const run = spawnSync(
    process.execPath,
    ["--conditions=@galatsa/source", join("bench", "src", "large-file.ts"), ...args],
    { cwd: ROOT, encoding: "utf8" },
  );
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout) as Record<string, unknown>;
}

interface DevApp {
  state: {
    reading: { percent: number } | null;
    document: {
      state: { savePercent: number | null };
      subscribe(listener: (state: { savePercent: number | null }) => void): () => void;
    } | null;
    editor: { doc: unknown } | null;
  };
  subscribe(listener: (state: DevApp["state"]) => void): () => void;
  cancelOpen(): void;
  storage: { list(): Promise<unknown[]> };
}

type Seen = Window & {
  galatsaDev: { app(): DevApp | null; ready: Promise<unknown> };
  seenReading?: number[];
  seenSaving?: number[];
  cancelAtFirst?: boolean;
};

/**
 * Before the page's own scripts: open with the file chooser (no File System
 * Access picker), and, where the browser has one, save to a file of the
 * origin private file system.
 */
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

async function start(page: Page): Promise<void> {
  await page.addInitScript(pickers);
  await page.goto(URL);
  await page.waitForFunction(
    () => Boolean((window as unknown as Seen).galatsaDev?.app()?.state.editor),
    null,
    {
      timeout: 90_000,
    },
  );
  // What the program tells of the reading and the saving, as it tells it.
  await page.evaluate(() => {
    const w = window as unknown as Seen;
    const app = w.galatsaDev.app()!;
    w.seenReading = [];
    w.seenSaving = [];
    let doc: DevApp["state"]["document"] = null;
    let stopDoc = (): void => {};
    app.subscribe((state) => {
      if (state.reading !== null) {
        w.seenReading!.push(state.reading.percent);
        if (w.cancelAtFirst && state.reading.percent > 0) app.cancelOpen();
      }
      if (state.document !== doc) {
        stopDoc();
        doc = state.document;
        stopDoc =
          doc?.subscribe((s) => {
            if (s.savePercent !== null) w.seenSaving!.push(s.savePercent);
          }) ?? (() => {});
      }
    });
  });
}

async function openWithChooser(page: Page, path: string): Promise<void> {
  const toolbar = page.getByRole("toolbar", { name: "Toolbar" });
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    toolbar.locator('button[data-id="editor/open-file"]').click(),
  ]);
  await chooser.setFiles(path);
}

const seen = (page: Page, which: "seenReading" | "seenSaving") =>
  page.evaluate((key) => [...((window as unknown as Seen)[key] ?? [])], which);

test.describe("a large file, a piece at a time", () => {
  test.setTimeout(180_000);

  test("opens with progress, saves with progress, and the saved file holds the asset", async ({
    page,
    browserName,
  }, testInfo) => {
    const path = testInfo.outputPath("Large.galatsa");
    const made = largeFile(["make", path, String(24 * 2 ** 20)]);
    await start(page);
    const before = await page.evaluate(
      () => (window as unknown as Seen).galatsaDev.app()!.state.editor!.doc,
    );
    void before;
    await openWithChooser(page, path);
    await page.waitForFunction(
      () => {
        const app = (window as unknown as Seen).galatsaDev.app()!;
        return (
          app.state.editor !== null &&
          app.state.reading === null &&
          (window as unknown as Seen).seenReading!.length > 0
        );
      },
      null,
      { timeout: 60_000 },
    );
    const reading = await seen(page, "seenReading");
    expect(reading.at(-1)).toBe(100);
    expect(reading).toEqual([...reading].sort((a, b) => a - b));

    const toolbar = page.getByRole("toolbar", { name: "Toolbar" });
    const saved = testInfo.outputPath("Saved.galatsa");
    if (browserName === "chromium") {
      await toolbar.locator('button[data-id="editor/save-file"]').click();
      // Saved: no save running, and the file holds what the store holds.
      await page.waitForFunction(
        () => {
          const w = window as unknown as Seen;
          const doc = w.galatsaDev.app()!.state.document as unknown as {
            state: { savingFile: boolean; status: { unsavedToFile: boolean } };
          };
          return (
            (w.seenSaving?.length ?? 0) > 0 &&
            !doc.state.savingFile &&
            !doc.state.status.unsavedToFile
          );
        },
        null,
        { timeout: 60_000 },
      );
      // The file as the browser wrote it, out of the private file system.
      const base64 = await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        let name = "";
        for await (const key of (
          root as unknown as { keys(): AsyncIterable<string> }
        ).keys())
          if (key.endsWith(".galatsa")) name = key;
        const file = await (await root.getFileHandle(name)).getFile();
        const bytes = new Uint8Array(await file.arrayBuffer());
        let text = "";
        for (let i = 0; i < bytes.length; i += 0x8000)
          text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(text);
      });
      writeFileSync(saved, Buffer.from(base64, "base64"));
    } else {
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        toolbar.locator('button[data-id="editor/save-file"]').click(),
      ]);
      await download.saveAs(saved);
    }
    const saving = await seen(page, "seenSaving");
    expect(saving.length).toBeGreaterThan(0);
    expect(saving).toEqual([...saving].sort((a, b) => a - b));
    const checked = largeFile(["check", saved, String(made["id"])]);
    expect(checked["ok"]).toBe(true);
    expect(readFileSync(saved).length).toBeGreaterThan(24 * 2 ** 20);
  });

  test("an opening cancelled half way keeps the open document and stores nothing", async ({
    page,
    browserName,
  }, testInfo) => {
    const path = testInfo.outputPath("Large.galatsa");
    largeFile(["make", path, String(24 * 2 ** 20)]);
    await start(page);
    const stored = () =>
      page.evaluate(
        async () =>
          (await (window as unknown as Seen).galatsaDev.app()!.storage.list()).length,
      );
    const count = await stored();
    await page.evaluate(() => {
      (window as unknown as { galatsaOpenDoc?: unknown }).galatsaOpenDoc = (
        window as unknown as Seen
      ).galatsaDev.app()!.state.editor!.doc;
    });
    if (browserName === "chromium") {
      // Slowed, so that the button is there to press.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 20 });
      await openWithChooser(page, path);
      const cancel = page.getByRole("button", { name: "Cancel opening" });
      await cancel.click({ timeout: 60_000 });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    } else {
      await page.evaluate(() => {
        (window as unknown as Seen).cancelAtFirst = true;
      });
      await openWithChooser(page, path);
    }
    await expect(page.getByText(/Opening “Large.galatsa” was cancelled/)).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByRole("button", { name: "Cancel opening" })).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as Seen).galatsaDev.app()!.state.editor!.doc ===
          (window as unknown as { galatsaOpenDoc?: unknown }).galatsaOpenDoc,
      ),
    ).toBe(true);
    expect(await stored()).toBe(count);
  });

  test("a save cancelled half way leaves the file as it was", async ({
    page,
    browserName,
  }, testInfo) => {
    // A download cannot be stopped once the browser has it: Chromium's file.
    test.skip(browserName !== "chromium", "saving to a file in place is Chromium's");
    const path = testInfo.outputPath("Large.galatsa");
    largeFile(["make", path, String(24 * 2 ** 20)]);
    await start(page);
    await openWithChooser(page, path);
    await page.waitForFunction(
      () => {
        const app = (window as unknown as Seen).galatsaDev.app()!;
        return (
          app.state.editor !== null &&
          app.state.reading === null &&
          (window as unknown as Seen).seenReading!.length > 0
        );
      },
      null,
      { timeout: 60_000 },
    );
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 20 });
    const toolbar = page.getByRole("toolbar", { name: "Toolbar" });
    await toolbar.locator('button[data-id="editor/save-file"]').click();
    await page.getByRole("button", { name: "Cancel saving" }).click({ timeout: 60_000 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await expect(page.getByText(/Saving “Large.galatsa” was cancelled/)).toBeVisible({
      timeout: 60_000,
    });
    // Nothing reached the file: the browser drops what it wrote.
    const size = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const file = await (
        await root.getFileHandle("Large.galatsa", { create: true })
      ).getFile();
      return file.size;
    });
    expect(size).toBe(0);
  });
});
