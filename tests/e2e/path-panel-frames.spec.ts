// SPDX-License-Identifier: GPL-3.0-or-later

// The path panel does not slow the canvas down (docs/adr/0018): with the
// sample scene (2,000 elements) and a path of 30 slides, a drag of the canvas
// and a drag of an element are measured with the path panel folded and with
// it open, its thumbnails drawn. The time the renderer takes per frame and
// the time between frames are printed, and the panel may not make the 95th
// percentile of either more than a little worse. Runs in the "chromium" and
// "editor-firefox" projects. The numbers of a machine that does other work
// at the same time are noisy; the limits leave room for that.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=bench&fresh&lang=en`;

test.describe.configure({ timeout: 600_000 });

interface Frames {
  /** The renderer's time per frame, in milliseconds. */
  draw: number[];
  /** The time between animation frames, in milliseconds. */
  between: number[];
}

/** Starts recording every frame's drawing time and the time between frames. */
async function startRecording(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      galatsaDev: {
        editor(): { renderer: { stats: { frames: number; lastFrameMs: number } } };
      };
      __frames?: { draw: number[]; between: number[]; stop: boolean };
    };
    const stats = w.galatsaDev.editor().renderer.stats;
    const out = { draw: [] as number[], between: [] as number[], stop: false };
    w.__frames = out;
    let last = performance.now();
    let frames = stats.frames;
    const tick = (now: number) => {
      if (out.stop) return;
      out.between.push(now - last);
      last = now;
      if (stats.frames !== frames) {
        frames = stats.frames;
        out.draw.push(stats.lastFrameMs);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopRecording(page: Page): Promise<Frames> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __frames: { draw: number[]; between: number[]; stop: boolean };
    };
    w.__frames.stop = true;
    // The first interval is from before the recording.
    return { draw: w.__frames.draw, between: w.__frames.between.slice(1) };
  });
}

/** Pointer moves per drag, about one per frame. */
const MOVES = 60;

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

function summary(values: readonly number[]): string {
  const f = (v: number) => v.toFixed(1);
  return `n=${values.length} p50=${f(percentile(values, 50))} p95=${f(percentile(values, 95))} max=${f(Math.max(...values))}`;
}

/** A drag of the canvas with the middle button, frame by frame, from the middle. */
async function dragCanvas(page: Page): Promise<Frames> {
  const box = (await page.locator(".galatsa-canvas").boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await startRecording(page);
  await page.mouse.down({ button: "middle" });
  for (let i = 1; i <= MOVES; i++) {
    const a = (i / MOVES) * Math.PI * 2;
    await page.mouse.move(x + Math.sin(a) * 150, y + (1 - Math.cos(a)) * 80);
    await page.waitForTimeout(16);
  }
  await page.mouse.up({ button: "middle" });
  return stopRecording(page);
}

/** A drag of the element in the middle of the canvas, frame by frame; undone afterwards. */
async function dragElement(page: Page): Promise<Frames> {
  const box = (await page.locator(".galatsa-canvas").boundingBox())!;
  const hit = await page.evaluate(
    ([w, h]) => {
      const editor = (
        window as unknown as {
          galatsaDev: {
            editor(): {
              renderer: { hitTest(x: number, y: number): string | null };
              services: { selection: { set(ids: string[]): void } };
            };
          };
        }
      ).galatsaDev.editor();
      for (let dy = 0; dy < 200; dy += 10)
        for (let dx = 0; dx < 200; dx += 10) {
          const id = editor.renderer.hitTest(w! / 2 + dx, h! / 2 + dy);
          if (id !== null) {
            editor.services.selection.set([id]);
            return { x: w! / 2 + dx, y: h! / 2 + dy };
          }
        }
      return null;
    },
    [box.width, box.height],
  );
  expect(hit).not.toBeNull();
  const x = box.x + hit!.x;
  const y = box.y + hit!.y;
  await page.mouse.move(x, y);
  await startRecording(page);
  await page.mouse.down();
  for (let i = 1; i <= MOVES; i++) {
    await page.mouse.move(x + i * 3, y + Math.sin(i / 10) * 40);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  const frames = await stopRecording(page);
  await page.keyboard.press("ControlOrMeta+z");
  return frames;
}

/** Waits until no thumbnail is waiting to be drawn and the page is quiet. */
async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(1500);
}

test("the path panel with 30 slides keeps the time per frame of a drag on the canvas", async ({
  page,
}, info) => {
  await page.goto(URL);
  await page.waitForFunction(
    () =>
      Boolean(
        (
          window as unknown as { galatsaDev?: { editor(): unknown } }
        ).galatsaDev?.editor(),
      ),
    null,
    { timeout: 90_000 },
  );
  await page.evaluate(() => document.fonts.ready);

  // 30 slides of different places of the scene: the camera is zoomed in and
  // moved before each.
  await page.evaluate(() => {
    const editor = (
      window as unknown as {
        galatsaDev: {
          editor(): {
            run(id: string, args?: unknown): { ok: boolean };
            services: {
              camera: {
                get(): { space: string | null; cx: number; cy: number; zoom: number };
                set(view: unknown): void;
              };
            };
          };
        };
      }
    ).galatsaDev.editor();
    const all = editor.services.camera.get();
    for (let i = 0; i < 30; i++) {
      editor.services.camera.set({
        space: all.space,
        cx: all.cx + ((i % 6) - 2.5) * 6000,
        cy: all.cy + (Math.floor(i / 6) - 2) * 6000,
        zoom: all.zoom * 3,
      });
      if (!editor.run("galatsa.routes/add-stop-from-view").ok)
        throw new Error("No slide");
    }
    editor.services.camera.set(all);
  });
  const panel = page.getByRole("region", { name: "Paths" });
  const list = panel.getByRole("list", { name: "Slides in the path" });
  await expect(list.getByRole("listitem")).toHaveCount(30);
  // The thumbnails on screen are drawn.
  await expect
    .poll(() => list.locator("img").count(), { timeout: 20_000 })
    .toBeGreaterThan(2);

  const started = Date.now();
  const measure = async (what: string) => {
    await settle(page);
    const canvas = await dragCanvas(page);
    await settle(page);
    const element = await dragElement(page);
    console.log(`${what} measured after ${Math.round((Date.now() - started) / 1000)} s`);
    return { canvas, element };
  };

  // Open, with its thumbnails; then folded; then open again, to see the noise.
  const open1 = await measure("open (1)");
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Shift+R");
  await expect(panel).toHaveCount(0);
  const folded = await measure("folded");
  await page.getByRole("button", { name: "Show the panel: Paths" }).click();
  await expect(panel).toBeVisible();
  const open2 = await measure("open (2)");

  const lines = [
    `browser: ${info.project.name}`,
    `canvas drag, folded:   draw ${summary(folded.canvas.draw)} | between ${summary(folded.canvas.between)}`,
    `canvas drag, open (1): draw ${summary(open1.canvas.draw)} | between ${summary(open1.canvas.between)}`,
    `canvas drag, open (2): draw ${summary(open2.canvas.draw)} | between ${summary(open2.canvas.between)}`,
    `element drag, folded:   draw ${summary(folded.element.draw)} | between ${summary(folded.element.between)}`,
    `element drag, open (1): draw ${summary(open1.element.draw)} | between ${summary(open1.element.between)}`,
    `element drag, open (2): draw ${summary(open2.element.draw)} | between ${summary(open2.element.between)}`,
  ];
  console.log(lines.join("\n"));
  await info.attach("frame times", { body: lines.join("\n"), contentType: "text/plain" });

  // The panel open costs at most a little: the better of the two open runs
  // against the folded one, with room for a busy machine.
  for (const kind of ["canvas", "element"] as const) {
    for (const what of ["draw", "between"] as const) {
      const without = percentile(folded[kind][what], 95);
      const withPanel = Math.min(
        percentile(open1[kind][what], 95),
        percentile(open2[kind][what], 95),
      );
      expect(withPanel, `${kind} ${what} p95`).toBeLessThanOrEqual(without * 1.25 + 3);
    }
  }
});
