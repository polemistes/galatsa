// SPDX-License-Identifier: GPL-3.0-or-later

// A measurement, not a test in the usual sets: a presentation with 200 image
// files of 3000 x 2000 pixels (photo-like: noise over shapes, so that each
// JPEG is a few megabytes) exported as one HTML file, with the browser's
// memory (PSS of every process below the test worker, Linux) sampled while
// it runs, and the file's size and the time. Prints one line per quality;
// the numbers go in docs/adr/0035-html-export.md. Skipped unless
// GALATSA_MEASURE is set (it takes many minutes); run by hand:
//   GALATSA_MEASURE=1 pnpm e2e export-html-measure.spec.ts --project=chromium

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";
import { browserMemory } from "./process-memory.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;
const COUNT = 200;

interface Dev {
  galatsaDev: {
    editor(): { importFiles(files: File[]): Promise<boolean> } | null;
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

/** Imports COUNT photo-like JPEGs in batches; returns their total size. */
async function importImages(page: Page): Promise<number> {
  return page.evaluate(async (count) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const width = 3000;
    const height = 2000;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d")!;
    // One layer of noise, reused: JPEG cannot compress it away.
    const noise = new ImageData(width, height);
    let s = 1;
    for (let i = 0; i < noise.data.length; i += 4) {
      s = (s * 1103515245 + 12345) % 2147483648;
      const v = s & 255;
      noise.data[i] = v;
      noise.data[i + 1] = (v * 7) & 255;
      noise.data[i + 2] = (v * 13) & 255;
      noise.data[i + 3] = 40;
    }
    const noiseCanvas = new OffscreenCanvas(width, height);
    noiseCanvas.getContext("2d")!.putImageData(noise, 0, 0);
    let total = 0;
    for (let batch = 0; batch < count / 20; batch++) {
      const files: File[] = [];
      for (let i = 0; i < 20; i++) {
        const seed = batch * 20 + i;
        const gradient = ctx.createLinearGradient(0, 0, width, height);
        gradient.addColorStop(0, `hsl(${(seed * 47) % 360} 70% 55%)`);
        gradient.addColorStop(1, `hsl(${(seed * 47 + 120) % 360} 70% 35%)`);
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(noiseCanvas, (seed * 37) % 50, (seed * 53) % 50);
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 500px sans-serif";
        ctx.fillText(String(seed), 150, 1200);
        const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
        total += blob.size;
        files.push(new File([blob], `photo-${seed}.jpg`, { type: "image/jpeg" }));
      }
      await editor.importFiles(files);
    }
    return total;
  }, COUNT);
}

test("200 image files of 3000 x 2000 exported as one HTML file: memory, size, time", async ({
  page,
}, testInfo) => {
  test.skip(!process.env["GALATSA_MEASURE"], "a measurement, run by hand");
  test.setTimeout(45 * 60_000);
  await page.addInitScript(saveOverPrivateFiles);
  await page.goto(URL);
  await page.waitForFunction(
    () => Boolean((window as unknown as Dev).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  const originals = await importImages(page);
  // Let the reduced versions be made and stored.
  await page.waitForTimeout(20_000);
  const idle = browserMemory();

  for (const quality of [
    "Optimised (sharp on large screens)",
    "Small (sharp on a laptop)",
    "Full quality (the originals)",
  ]) {
    await page.locator('[data-id="editor/export-menu"]').click();
    await page.getByRole("menuitem", { name: "Presentation as an HTML file" }).click();
    const box = page.getByRole("dialog", { name: "Export" });
    await box.locator('[data-option="images"] select').selectOption({ label: quality });
    const name = quality.startsWith("Optimised")
      ? "optimized"
      : quality.startsWith("Small")
        ? "small"
        : "full";
    await box.locator('[data-id="export-file-name"]').fill(name);
    let peak = idle ?? 0;
    const sampler = setInterval(() => {
      const now = browserMemory();
      if (now !== null && now > peak) peak = now;
    }, 200);
    const began = Date.now();
    await box.getByRole("button", { name: "Export" }).click();
    await expect(box.locator('[data-id="export-ready"]')).toHaveText(/is ready/, {
      timeout: 30 * 60_000,
    });
    const built = Date.now() - began;
    await box.getByRole("button", { name: "Save …" }).click();
    await expect(page.locator(".galatsa-ui")).toContainText(
      `Exported to “${name}.html”.`,
      {
        timeout: 10 * 60_000,
      },
    );
    const total = Date.now() - began;
    clearInterval(sampler);
    const size = await page.evaluate(async (file) => {
      const root = await navigator.storage.getDirectory();
      const f = await (await root.getFileHandle(file)).getFile();
      const bytes = f.size;
      await root.removeEntry(file);
      return bytes;
    }, `${name}.html`);
    const mb = (n: number) => Math.round(n / 1e6);
    const line = {
      quality: name,
      images: COUNT,
      originalsMB: mb(originals),
      fileMB: mb(size),
      buildS: Math.round(built / 1000),
      totalS: Math.round(total / 1000),
      idleMB: idle === null ? null : mb(idle),
      peakMB: mb(peak),
    };
    console.log(`html export measure ${JSON.stringify(line)}`);
    await testInfo.attach(`measure-${name}`, { body: JSON.stringify(line) });
    await page.keyboard.press("Escape");
  }
});
