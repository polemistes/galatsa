// SPDX-License-Identifier: GPL-3.0-or-later

// 500 strokes drawn by hand (docs/adr/0062): drawing them all in view,
// panning over them close up, and zooming from all of them to one, against
// the benchmark's frame targets (bench/README.md, "The targets"): 95 % of
// frames within 16.7 ms of work in Chromium and 33 ms in Firefox and WebKit,
// and none over 100 ms. Every stroke is a pen's with its pressure changing
// along it, so each has a varying width (runs of lines where it is thin on
// the screen, one shape of bands close up), with smoothing. Each frame is
// shown before the next is drawn, as on the screen: drawn back to back
// without that, the browser holds the canvas's work and does it all at
// once, a stall no user meets. The numbers are written to the test's output
// and logged; a regression check in a headless browser, not a measurement
// on a user's machine.

import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;
const STROKES = Number(process.env["MEASURE_STROKES"] ?? 500);
/** Points per stroke before the stroke is simplified: a word written by hand. */
const POINTS = 80;
/** No frame over this (the benchmark's stall). */
const STALL_MS = 100;

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  services: {
    camera: { set(view: { space: null; cx: number; cy: number; zoom: number }): void };
  };
  renderer: { render(): void; stats: { lastFrameMs: number } };
}

interface Dev {
  galatsaDev: { editor(): DevEditor | null };
}

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(URL);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
}

function quantile(values: readonly number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
}

test("500 strokes of a pen with pressure are drawn within the frame targets", async ({
  page,
  browserName,
}, testInfo) => {
  test.setTimeout(300_000);
  await open(page);
  // In a grid of 25 by 20 cells of 160 by 90 units: a slide of 4000 by 1800.
  await page.evaluate(
    ({ count, points }) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      let seed = 7;
      const next = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 2 ** 32;
      };
      for (let k = 0; k < count; k++) {
        const flat: number[] = [];
        const turns = 2 + next() * 4;
        for (let i = 0; i < points; i++) {
          const t = i / (points - 1);
          flat.push(
            t,
            0.5 + 0.45 * Math.sin(t * Math.PI * 2 * turns + k) * (0.6 + 0.4 * next()),
            0.15 + 0.7 * Math.abs(Math.sin(t * Math.PI * 1.5 + k)),
          );
        }
        const ok = editor.run("galatsa.freehand/insert", {
          parent: null,
          x: (k % 25) * 160,
          y: Math.floor(k / 25) * 90,
          w: 150,
          h: 80,
          points: flat,
          color: k % 3 === 0 ? "#1e3a8a" : k % 3 === 1 ? "palette:2" : "#dc2626",
          width: 4,
          kind: "pen",
          smoothing: 0.5,
        }).ok;
        if (!ok) throw new Error(`stroke ${k} was refused`);
      }
    },
    { count: STROKES, points: POINTS },
  );
  const measure = (moves: { cx: number; cy: number; zoom: number }[]) =>
    page.evaluate(async (list) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      const out: number[] = [];
      for (const view of list) {
        editor.services.camera.set({ space: null, ...view });
        editor.renderer.render();
        out.push(editor.renderer.stats.lastFrameMs);
        // As the screen draws: the browser shows each frame before the next.
        await new Promise((done) => requestAnimationFrame(done));
      }
      return out;
    }, moves);
  // All of them in view (1280 pixels across 4000 units).
  const all = { cx: 2000, cy: 900, zoom: 0.3 };
  await measure([all]);
  await page.waitForTimeout(300);
  const whole = await measure(Array.from({ length: 60 }, () => all));
  // Panning close up, two rows of strokes in view, across the slide.
  const panned = await measure(
    Array.from({ length: 80 }, (_, i) => ({ cx: (4000 * i) / 79, cy: 400, zoom: 4 })),
  );
  // Zooming from all of them to one stroke and back.
  const zoomed = await measure(
    Array.from({ length: 80 }, (_, i) => {
      const t = i < 40 ? i / 39 : (79 - i) / 39;
      return { cx: 2000 - 1925 * t, cy: 900 - 860 * t, zoom: 0.3 * 2 ** (t * 5) };
    }),
  );
  const frames = [...whole, ...panned, ...zoomed];
  const target = browserName === "chromium" ? 16.7 : 33;
  const report = {
    browser: browserName,
    strokes: STROKES,
    target,
    whole: {
      median: quantile(whole, 0.5),
      p95: quantile(whole, 0.95),
      max: Math.max(...whole),
    },
    panned: {
      median: quantile(panned, 0.5),
      p95: quantile(panned, 0.95),
      max: Math.max(...panned),
    },
    zoomed: {
      median: quantile(zoomed, 0.5),
      p95: quantile(zoomed, 0.95),
      max: Math.max(...zoomed),
    },
    p95: quantile(frames, 0.95),
    max: Math.max(...frames),
  };
  writeFileSync(
    testInfo.outputPath("freehand-measure.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
  expect(report.p95).toBeLessThanOrEqual(target);
  expect(report.max).toBeLessThan(STALL_MS);
});
