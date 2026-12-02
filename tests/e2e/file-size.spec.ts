// SPDX-License-Identifier: GPL-3.0-or-later

// File size (docs/adr/0037-file-size.md): a presentation with 50 large,
// photo-like image files exported as a copy to share. The size the dialog
// shows before Save is the saved file's, within 5 %; "Small" is a fraction
// of the originals, opens again with every image, and draws them; the
// presentation's own files are unchanged by the exports. The list of image
// files shows each file and which are not used, and "Tidy up" removes those
// after asking. Runs in the "chromium" and "editor-firefox" projects.

import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;
/** The criterion's number of files (fase-2.md, F2-06). */
const COUNT = 50;

interface Dev {
  galatsaDev: {
    editor(): {
      importFiles(files: File[]): Promise<boolean>;
      run(command: string, args?: unknown): { ok: boolean };
      live: { ids(): Iterable<string>; isGone(id: string): boolean };
      scene: { element(id: string): { type: string; data: unknown } | undefined };
      services: { selection: { set(ids: string[]): void } };
    } | null;
    ready: Promise<{
      storage: {
        importFile(
          bytes: Uint8Array,
          options: { name: string },
        ): Promise<{ ok: boolean; session: { slot: string; close(): Promise<unknown> } }>;
      };
      restore(slot: string): Promise<unknown>;
      state: { document: { session: { slot: string } } | null };
    }>;
  };
}

function saveOverPrivateFiles(): void {
  const w = window as unknown as { showSaveFilePicker?: unknown };
  if (typeof w.showSaveFilePicker !== "function") return;
  w.showSaveFilePicker = async (options: { suggestedName: string }) => {
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle(options.suggestedName, { create: true });
  };
}

async function open(page: Page): Promise<void> {
  await page.addInitScript(saveOverPrivateFiles);
  await page.goto(URL);
  await page.waitForFunction(
    () => Boolean((window as unknown as Dev).galatsaDev?.editor()),
    null,
    {
      timeout: 90_000,
    },
  );
}

/** Imports COUNT photo-like JPEGs of 2400 x 1600 (noise over a gradient). */
async function importImages(page: Page): Promise<number> {
  return page.evaluate(async (count) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const [width, height] = [2400, 1600];
    const noise = new OffscreenCanvas(width, height);
    const data = new ImageData(width, height);
    let s = 7;
    for (let i = 0; i < data.data.length; i += 4) {
      s = (s * 1103515245 + 12345) % 2147483648;
      data.data[i] = s & 255;
      data.data[i + 1] = (s >> 8) & 255;
      data.data[i + 2] = (s >> 16) & 255;
      data.data[i + 3] = 50;
    }
    noise.getContext("2d")!.putImageData(data, 0, 0);
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d")!;
    let total = 0;
    for (let batch = 0; batch < count / 10; batch++) {
      const files: File[] = [];
      for (let i = 0; i < 10; i++) {
        const seed = batch * 10 + i;
        const g = ctx.createLinearGradient(0, 0, width, height);
        g.addColorStop(0, `hsl(${(seed * 47) % 360} 70% 55%)`);
        g.addColorStop(1, `hsl(${(seed * 47 + 120) % 360} 70% 35%)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(noise, (seed * 13) % 40, (seed * 29) % 40);
        const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
        total += blob.size;
        files.push(new File([blob], `photo-${seed}.jpg`, { type: "image/jpeg" }));
      }
      await editor.importFiles(files);
    }
    return total;
  }, COUNT);
}

/** The presentation's asset descriptions: id, media type and length. */
async function assetList(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const ids = new Set<string>();
    for (const id of editor.live.ids()) {
      if (editor.live.isGone(id)) continue;
      const data = editor.scene.element(id)?.data as { asset?: string } | undefined;
      if (typeof data?.asset === "string") ids.add(data.asset);
    }
    return [...ids].sort();
  });
}

/** "12.3 MB" (or kB) in the dialog's text, as bytes. */
function shownBytes(text: string): number {
  const m = /\(([\d.,\s ]+)\s*(kB|MB|GB)\)/.exec(text);
  if (m === null) throw new Error(`no size in ${text}`);
  const value = Number(m[1]!.replace(/[\s ]/g, "").replace(",", "."));
  return value * { kB: 1e3, MB: 1e6, GB: 1e9 }[m[2] as "kB" | "MB" | "GB"];
}

/** Exports a copy to share at `quality`; the size shown and the saved file's. */
async function exportCopy(
  page: Page,
  testInfo: TestInfo,
  quality: string,
  name: string,
): Promise<{ shown: number; size: number; path: string | null }> {
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "A copy to share (.galatsa)" }).click();
  const box = page.getByRole("dialog", { name: "Export" });
  await box.locator('[data-option="images"] select').selectOption({ label: quality });
  await box.locator('[data-id="export-file-name"]').fill(name);
  await box.getByRole("button", { name: "Export" }).click();
  const ready = box.locator('[data-id="export-ready"]');
  await expect(ready).toHaveText(/is ready/, { timeout: 180_000 });
  const shown = shownBytes((await ready.textContent()) ?? "");
  if (await savesInPlace(page)) {
    // Chromium: saved over the private file system; read there, in the page.
    await box.getByRole("button", { name: "Save …" }).click();
    await expect(page.locator(".galatsa-ui")).toContainText(
      `Exported to “${name}.galatsa”.`,
      {
        timeout: 60_000,
      },
    );
    const size = await page.evaluate(async (n) => {
      const root = await navigator.storage.getDirectory();
      return (await (await root.getFileHandle(n)).getFile()).size;
    }, `${name}.galatsa`);
    return { shown, size, path: null };
  }
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 60_000 }),
    box.getByRole("button", { name: "Save …" }).click(),
  ]);
  const path = testInfo.outputPath(`${name}.galatsa`);
  await download.saveAs(path);
  return { shown, size: readFileSync(path).length, path };
}

async function savesInPlace(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker ===
      "function",
  );
}

/** Opens a saved copy as a new presentation: from the private file system, or the download. */
async function openCopy(page: Page, name: string, path: string | null): Promise<boolean> {
  const base64 = path === null ? null : readFileSync(path).toString("base64");
  return page.evaluate(
    async ([file, data]) => {
      let bytes: Uint8Array;
      if (data === null) {
        const root = await navigator.storage.getDirectory();
        const f = await (await root.getFileHandle(file!)).getFile();
        bytes = new Uint8Array(await f.arrayBuffer());
      } else bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const app = await (window as unknown as Dev).galatsaDev.ready;
      const result = await app.storage.importFile(bytes, { name: file! });
      if (!result.ok) return false;
      const slot = result.session.slot;
      await result.session.close();
      await app.restore(slot);
      return true;
    },
    [`${name}.galatsa`, base64] as const,
  );
}

test("a copy to share: the size shown is the file's, small opens again, the presentation is unchanged", async ({
  page,
}, testInfo) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await open(page);
  const originals = await importImages(page);
  await expect
    .poll(() => assetList(page).then((a) => a.length), { timeout: 60_000 })
    .toBe(COUNT);
  const before = await assetList(page);

  // How long the page's thread is held at a time while a copy is built
  // (a measurement for docs/adr/0037-file-size.md; long tasks: Chromium).
  await page.evaluate(() => {
    const w = window as unknown as { longest: number };
    w.longest = 0;
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.longest = Math.max(w.longest, e.duration);
      }).observe({ type: "longtask", buffered: false });
    } catch {
      w.longest = -1;
    }
  });
  const optimised = await exportCopy(
    page,
    testInfo,
    "Optimised (sharp on large screens)",
    "Optimised",
  );
  const longest = await page.evaluate(
    () => (window as unknown as { longest: number }).longest,
  );
  // Within 5 % (the criterion); the dialog rounds to three digits.
  expect(Math.abs(optimised.shown - optimised.size) / optimised.size).toBeLessThan(0.05);
  await page.keyboard.press("Escape");

  const small = await exportCopy(page, testInfo, "Small (sharp on a laptop)", "Small");
  expect(Math.abs(small.shown - small.size) / small.size).toBeLessThan(0.05);
  expect(small.size).toBeLessThan(optimised.size);
  // The 2400-pixel originals become 1280 pixels: far less than half.
  expect(small.size).toBeLessThan(originals / 2);
  await page.keyboard.press("Escape");
  console.log(
    `file size: originals ${Math.round(originals / 1e6)} MB, optimised ${Math.round(optimised.size / 1e6)} MB, small ${Math.round(small.size / 1e6)} MB; longest task while building ${Math.round(longest)} ms`,
  );

  // The exports changed nothing in the presentation.
  expect(await assetList(page)).toEqual(before);

  // The small copy opens with every image, as files of its own, and draws.
  const opened = await openCopy(page, "Small", small.path);
  expect(opened).toBe(true);
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as Dev).galatsaDev.editor() !== null),
    )
    .toBe(true);
  const copied = await assetList(page);
  expect(copied).toHaveLength(COUNT);
  expect(copied.filter((id) => before.includes(id))).toEqual([]);
  // Something other than the canvas's background is drawn.
  await page.waitForTimeout(1000);
  const drawn = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas");
    if (canvas === null) return 0;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return -1;
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const colours = new Set<number>();
    for (let i = 0; i < d.length; i += 4 * 997)
      colours.add((d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!);
    return colours.size;
  });
  expect(drawn).toBeGreaterThan(10);
  expect(errors).toEqual([]);
});

test("the list of image files shows what is not used, and tidy up removes it after asking", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await open(page);
  await page.evaluate(async () => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const files: File[] = [];
    for (let i = 0; i < 3; i++) {
      const c = new OffscreenCanvas(400, 300);
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = ["#dc2626", "#16a34a", "#2563eb"][i]!;
      ctx.fillRect(0, 0, 400, 300);
      files.push(
        new File([await c.convertToBlob({ type: "image/png" })], `c${i}.png`, {
          type: "image/png",
        }),
      );
    }
    await editor.importFiles(files);
  });
  await expect.poll(() => assetList(page).then((a) => a.length)).toBe(3);
  // One image deleted: its file is still in the presentation, not used.
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const image = [...editor.live.ids()].find(
      (id) =>
        !editor.live.isGone(id) &&
        editor.scene.element(id)?.type === "galatsa.image/image",
    )!;
    editor.run("galatsa.basics/delete", { ids: [image] });
  });
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "Image files in the presentation …" }).click();
  const box = page.getByRole("dialog", { name: "Image files in the presentation" });
  await expect(box).toBeVisible();
  await expect(box.locator("tbody tr")).toHaveCount(3);
  await expect(box.locator("tbody tr.unused")).toHaveCount(1);
  await expect(box.locator("tr.unused")).toContainText("not used");
  // Asked first; cancelling changes nothing.
  await box.getByRole("button", { name: "Tidy up …" }).click();
  await expect(box.getByRole("alertdialog")).toContainText("cannot be undone");
  await box.getByRole("button", { name: "Cancel" }).click();
  await expect(box.locator("tbody tr")).toHaveCount(3);
  await box.getByRole("button", { name: "Tidy up …" }).click();
  await box.getByRole("button", { name: "Tidy up", exact: true }).click();
  await expect(box.locator('[data-id="assets-done"]')).toHaveText(
    "1 image file and 1 deleted element were removed.",
  );
  await expect(box.locator("tbody tr")).toHaveCount(2);
  await expect(box.locator("tbody tr.unused")).toHaveCount(0);
  await box.getByRole("button", { name: "Close" }).click();
  await expect(box).toBeHidden();
});
