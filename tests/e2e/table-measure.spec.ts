// SPDX-License-Identifier: GPL-3.0-or-later

// A table of 30 rows and 10 columns with text in every cell
// (docs/adr/0048-tables.md): drawing the whole table in view, panning over
// it, and typing in one of its cells, against the frame target of the
// benchmark (16.7 ms of work for a frame). Each cell's layouts are kept
// apart, so a frame lays nothing out again, and typing in one cell lays out
// that cell (the others are found by their text). The numbers are written to
// the test's output and logged, with a key typed in a text box to compare;
// the limits are the benchmark's target for a frame for drawing, and three
// for the work of a key with its drawing, as a regression check in a
// headless browser, not a measurement on a user's machine.

import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;
// MEASURE_ROWS measures a larger table by hand (300 rows for the limit of docs/adr/0049).
const ROWS = Number(process.env["MEASURE_ROWS"] ?? 30);
const COLS = 10;
/** The benchmark's frame target (bench/src/stats.ts): work for a frame at 60 Hz. */
const FRAME_MS = 16.7;
/**
 * The work for a key typed in a cell, its drawing included: three frames.
 * Measured when this was written: 20 ms in Chromium and 27 ms in Firefox on
 * this machine, 36 ms in Firefox on GitHub's (against 15, 7 and 9 in a text
 * box); the rest is the table's data read again, whole, by each part of the
 * editor that follows a change (docs/adr/0048).
 */
const KEY_MS = 3 * FRAME_MS;

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  services: {
    camera: { set(view: { space: null; cx: number; cy: number; zoom: number }): void };
    scene: {
      placement(id: string): { worldX: number; worldY: number; w: number; h: number };
    };
  };
  screen: { width: number; height: number };
  renderer: {
    render(): void;
    stats: { lastFrameMs: number };
    textLayoutCount: number;
  };
}

interface Dev {
  galatsaDev: { editor(): DevEditor | null };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

async function open(page: Page): Promise<{ x: number; y: number }> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(URL);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  const box = (await page.locator(".galatsa-canvas").boundingBox())!;
  return { x: box.x, y: box.y };
}

test("a table of 30 by 10 is drawn and typed in within the frame target", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const origin = await open(page);
  const id = await page.evaluate(
    ({ rows, cols }) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      const cells = Array.from({ length: rows }, (_, r) =>
        Array.from({ length: cols }, (_, c) => `Cell ${r + 1}.${c + 1} with some words`),
      );
      return editor.run("galatsa.table/insert", { x: 0, y: 0, w: 3000, scale: 1, cells })
        .value as string;
    },
    { rows: ROWS, cols: COLS },
  );
  // The whole table in view.
  await page.evaluate((elementId) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const p = editor.services.scene.placement(elementId);
    const zoom = Math.min(editor.screen.width / p.w, editor.screen.height / p.h) * 0.95;
    editor.services.camera.set({
      space: null,
      cx: p.worldX + p.w / 2,
      cy: p.worldY + p.h / 2,
      zoom,
    });
  }, id);
  await page.waitForTimeout(500);
  const frames = await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const out: number[] = [];
    for (let i = 0; i < 40; i++) {
      editor.renderer.render();
      out.push(editor.renderer.stats.lastFrameMs);
    }
    return out;
  });
  // Panning over it, close enough to read: each frame draws other cells.
  const panned = await page.evaluate((elementId) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const p = editor.services.scene.placement(elementId);
    const out: number[] = [];
    for (let i = 0; i < 40; i++) {
      editor.services.camera.set({
        space: null,
        cx: p.worldX + (p.w * i) / 40,
        cy: p.worldY + p.h / 2,
        zoom: 1,
      });
      editor.renderer.render();
      out.push(editor.renderer.stats.lastFrameMs);
    }
    return out;
  }, id);
  // Typing in a cell in the middle of the table.
  await page.evaluate((elementId) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const p = editor.services.scene.placement(elementId);
    editor.services.camera.set({
      space: null,
      cx: p.worldX + p.w / 2,
      cy: p.worldY + p.h / 2,
      zoom: 1,
    });
  }, id);
  await page.waitForTimeout(300);
  const middle = { x: origin.x + 640 - 180, y: origin.y + 400 };
  await page.mouse.dblclick(middle.x, middle.y);
  await expect(page.locator(".galatsa-text-edit")).toBeFocused();
  /**
   * The work for each key: from the browser's input event until the program
   * has handled it (its tasks and the panel's update), and the drawing of the
   * next frame. Recorded in the page, so the browser's round trip with the
   * test does not count.
   */
  const typeKeys = async (): Promise<number[]> => {
    await page.evaluate(() => {
      const w = window as unknown as { keyWork: number[] };
      w.keyWork = [];
      document.addEventListener(
        "beforeinput",
        () => {
          const began = performance.now();
          setTimeout(() => {
            const handled = performance.now() - began;
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const editor = (window as unknown as Dev).galatsaDev.editor()!;
                w.keyWork.push(handled + editor.renderer.stats.lastFrameMs);
              }),
            );
          }, 0);
        },
        { capture: true },
      );
    });
    for (const ch of "typing in a cell") {
      await page.keyboard.type(ch);
      await page.evaluate(
        () =>
          new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
    }
    const out = await page.evaluate(
      () => (window as unknown as { keyWork: number[] }).keyWork,
    );
    // One listener for each round of typing.
    return out.slice(-16);
  };
  const keys = await typeKeys();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // The same keys in a text box: what the measuring itself takes (two frames
  // and the browser's round trip), which a key in the table adds to.
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    editor.services.camera.set({ space: null, cx: -5000, cy: -5000, zoom: 1 });
  });
  await page.mouse.click(origin.x + 300, origin.y + 300);
  await page
    .locator('[data-id="galatsa.text/text"]')
    .click()
    .catch(() => undefined);
  await page.keyboard.press("t");
  await page.mouse.click(origin.x + 300, origin.y + 300);
  await expect(page.locator(".galatsa-text-edit")).toBeFocused();
  const plain = await typeKeys();
  const layouts = await page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.renderer.textLayoutCount,
  );
  const result = {
    cells: ROWS * COLS,
    frameMedianMs: median(frames),
    frameFirstMs: frames[0],
    panMedianMs: median(panned),
    panMostMs: Math.max(...panned),
    keyMedianMs: median(keys),
    keyMostMs: Math.max(...keys),
    textBoxKeyMedianMs: median(plain),
    layoutsKept: layouts,
  };
  console.info(`table 30 × 10: ${JSON.stringify(result)}`);
  writeFileSync(
    testInfo.outputPath("table-measure.json"),
    JSON.stringify(result, null, 2),
  );
  expect(result.frameMedianMs).toBeLessThan(FRAME_MS);
  expect(result.panMedianMs).toBeLessThan(FRAME_MS);
  expect(result.keyMedianMs).toBeLessThan(KEY_MS);
  // Each cell keeps two contents at most, and a few layouts each.
  expect(layouts).toBeLessThan(ROWS * COLS * 8);
});
