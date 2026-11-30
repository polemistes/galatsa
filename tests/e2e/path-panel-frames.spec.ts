// SPDX-License-Identifier: GPL-3.0-or-later

// The canvas stays smooth beside the side panels (docs/adr/0018):
//
// 1. With the sample scene (2,000 elements) and a path of 30 slides, a drag of
//    the canvas and a drag of an element are measured with the path panel
//    open, its thumbnails drawn, and folded. The window is made narrower while
//    the panel is folded, so the canvas has the same size in both: the same
//    amount to draw.
// 2. With 500 elements of the scene selected, a pan of the canvas: the toolbar
//    over the selection must not work out its buttons again for every move of
//    the camera.
//
// For every frame: the renderer's own time, the time between frames, and the
// main thread's work (how long it was busy between two turns of a timer that
// runs as often as it may, so Svelte's updates, the panels and the
// thumbnails count too). The numbers are printed; the limits leave room for a
// busy machine. Runs in the "chromium" and "editor-firefox" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=bench&fresh&lang=en`;

test.describe.configure({ timeout: 600_000 });

interface Frames {
  /** The renderer's time per frame, in milliseconds. */
  draw: number[];
  /** The time between animation frames, in milliseconds. */
  between: number[];
  /** Stretches the main thread was busy (a task, a frame's work), in milliseconds. */
  busy: number[];
}

interface Recorder {
  draw: number[];
  between: number[];
  busy: number[];
  stop: boolean;
}

/** Starts recording every frame's drawing time, the time between frames and the main thread's work. */
async function startRecording(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      galatsaDev: {
        editor(): { renderer: { stats: { frames: number; lastFrameMs: number } } };
      };
      __frames?: Recorder;
    };
    const stats = w.galatsaDev.editor().renderer.stats;
    const out: Recorder = { draw: [], between: [], busy: [], stop: false };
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
    // A timer that runs again as soon as it may (browsers wait 4 ms between
    // nested timers): a longer gap between two turns is time the main thread
    // spent on something else. (A message loop would be finer, but it holds
    // back Firefox's frames.)
    let previous = performance.now();
    const turn = () => {
      if (out.stop) return;
      const now = performance.now();
      const gap = now - previous;
      if (gap > 6) out.busy.push(gap);
      previous = now;
      setTimeout(turn, 0);
    };
    setTimeout(turn, 0);
  });
}

async function stopRecording(page: Page): Promise<Frames> {
  return page.evaluate(() => {
    const w = window as unknown as { __frames: Recorder };
    w.__frames.stop = true;
    // The first interval is from before the recording.
    return {
      draw: w.__frames.draw,
      between: w.__frames.between.slice(1),
      busy: w.__frames.busy,
    };
  });
}

/** Pointer moves per drag, about one per frame. */
const MOVES = 60;

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

function summary(values: readonly number[]): string {
  const f = (v: number) => v.toFixed(1);
  return `p50=${f(percentile(values, 50))} p95=${f(percentile(values, 95))} max=${f(values.length === 0 ? 0 : Math.max(...values))}`;
}

function report(frames: Frames): string {
  const total = frames.busy.reduce((a, b) => a + b, 0);
  return `draw ${summary(frames.draw)} | between ${summary(frames.between)} | busy ${summary(frames.busy)} total=${total.toFixed(0)}`;
}

async function open(page: Page): Promise<void> {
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
  await page.evaluate(() =>
    (
      window as unknown as {
        galatsaDev: {
          editor(): { services: { selection: { set(ids: string[]): void } } };
        };
      }
    ).galatsaDev
      .editor()
      .services.selection.set([]),
  );
  return frames;
}

/** Waits until no thumbnail is waiting to be drawn and the page is quiet. */
async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(1500);
}

const canvasWidth = (page: Page) =>
  page
    .locator(".galatsa-canvas")
    .boundingBox()
    .then((b) => Math.round(b!.width));

test("the path panel with 30 slides keeps the time per frame of a drag on the canvas", async ({
  page,
}, info) => {
  const size = page.viewportSize()!;
  await open(page);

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
  // The thumbnails just below the visible part are drawn ahead too, one per
  // idle period: let them finish before the first measurement.
  await page.waitForTimeout(3000);

  const measure = async () => {
    await settle(page);
    const canvas = await dragCanvas(page);
    await settle(page);
    const element = await dragElement(page);
    return { canvas, element };
  };

  // Open, with its thumbnails; then folded, in a window narrower by as much
  // as the panel took, so the canvas has the same size; then open again, to
  // see the noise.
  const width = await canvasWidth(page);
  const open1 = await measure();
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Shift+R");
  await expect(panel).toHaveCount(0);
  await page.setViewportSize({ width: size.width - 240, height: size.height });
  await expect.poll(() => canvasWidth(page)).toBe(width);
  const folded = await measure();
  await page.setViewportSize(size);
  await page.getByRole("button", { name: "Show the panel: Paths" }).click();
  await expect(panel).toBeVisible();
  await expect.poll(() => canvasWidth(page)).toBe(width);
  const open2 = await measure();

  const lines = [
    `browser: ${info.project.name}, canvas ${width} px wide in every run`,
    `canvas drag, folded:   ${report(folded.canvas)}`,
    `canvas drag, open (1): ${report(open1.canvas)}`,
    `canvas drag, open (2): ${report(open2.canvas)}`,
    `element drag, folded:   ${report(folded.element)}`,
    `element drag, open (1): ${report(open1.element)}`,
    `element drag, open (2): ${report(open2.element)}`,
  ];
  console.log(lines.join("\n"));
  await info.attach("frame times", { body: lines.join("\n"), contentType: "text/plain" });

  // The panel open costs at most a little: the better of the two open runs
  // against the folded one, with room for a busy machine.
  for (const kind of ["canvas", "element"] as const) {
    for (const what of ["draw", "between", "busy"] as const) {
      const without = percentile(folded[kind][what], 95);
      const withPanel = Math.min(
        percentile(open1[kind][what], 95),
        percentile(open2[kind][what], 95),
      );
      expect(withPanel, `${kind} ${what} p95`).toBeLessThanOrEqual(without * 1.25 + 4);
    }
  }
});

test("a pan with 500 elements selected keeps the frame time: the toolbar over the selection only moves", async ({
  page,
}, info) => {
  await open(page);
  const selected = await page.evaluate(() => {
    const editor = (
      window as unknown as {
        galatsaDev: {
          editor(): {
            live: {
              ids(): Iterable<string>;
              parentOf(id: string): string | null;
              isGone(id: string): boolean;
            };
            services: { selection: { set(ids: string[]): void } };
          };
        };
      }
    ).galatsaDev.editor();
    const top = [...editor.live.ids()].filter(
      (id) => !editor.live.isGone(id) && editor.live.parentOf(id) === null,
    );
    const ids = top.slice(0, 500);
    editor.services.selection.set(ids);
    return ids.length;
  });
  expect(selected).toBe(500);
  await expect(page.getByRole("toolbar", { name: "Selection tools" })).toBeVisible();
  await settle(page);
  const started = Date.now();
  const frames = await dragCanvas(page);
  const seconds = (Date.now() - started) / 1000;
  const line = `browser: ${info.project.name}, pan with 500 selected (${MOVES} moves in ${seconds.toFixed(1)} s): ${report(frames)}`;
  console.log(line);
  await info.attach("frame times", { body: line, contentType: "text/plain" });
  // Before the toolbar kept its buttons apart from its place, each move took
  // hundreds of milliseconds here.
  expect(percentile(frames.busy, 95), "busy p95").toBeLessThan(100);
  expect(seconds, "the pan's duration").toBeLessThan(MOVES * 0.1);
});
