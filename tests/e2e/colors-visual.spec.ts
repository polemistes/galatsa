// SPDX-License-Identifier: GPL-3.0-or-later

// Pictures of a straight gradient as the canvas's background and a round one
// as a shape's fill (docs/adr/0021), compared with the stored pictures,
// colors-visual.spec.ts-snapshots/<name>-<project>-<platform>.png. The pixels
// come from the canvas itself (toDataURL), as in shapes-visual.spec.ts.
// Pictures are made per browser and platform; only Chromium and Firefox on
// Linux are stored, so this file is not in the WebKit project. New pictures
// are made with --update-snapshots=missing, looked at and checked in.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;
const SHAPE = "galatsa.shape/shape";

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  screen: { width: number; height: number };
  services: {
    camera: { set(view: { space: null; cx: number; cy: number; zoom: number }): void };
    selection: { set(ids: readonly string[]): void };
  };
  live: {
    ids(): Iterable<string>;
    get(id: string): { type: string } | undefined;
    isGone(id: string): boolean;
  };
}

interface Dev {
  galatsaDev: { editor(): DevEditor | null };
}

function collect(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(URL);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const { width, height } = editor.screen;
    editor.services.camera.set({ space: null, cx: width / 2, cy: height / 2, zoom: 1 });
  });
}

async function run(page: Page, command: string, args?: unknown): Promise<string> {
  return page.evaluate(
    ([id, a]) => {
      const outcome = (window as unknown as Dev).galatsaDev.editor()!.run(id, a);
      if (!outcome.ok) throw new Error(`${id} refused`);
      return outcome.value as string;
    },
    [command, args] as const,
  );
}

async function ofType(page: Page, type: string): Promise<string[]> {
  return page.evaluate((only) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return [...editor.live.ids()].filter(
      (id) => !editor.live.isGone(id) && editor.live.get(id)?.type === only,
    );
  }, type);
}

/** The editor's canvas as a PNG, after the next two frames. */
async function canvasPng(page: Page): Promise<Buffer> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  const data = await page.evaluate(() =>
    document
      .querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!
      .toDataURL("image/png")
      .replace(/^data:image\/png;base64,/, ""),
  );
  return Buffer.from(data, "base64");
}

test("pictures of a straight and a round gradient", async ({ page }) => {
  const errors = collect(page);
  await open(page);
  await run(page, "editor.canvas/set-background", {
    fill: { kind: "linear", from: "#0f172a", to: "#38bdf8", angle: 135 },
  });
  await page.evaluate(() =>
    (window as unknown as Dev).galatsaDev.editor()!.services.selection.set([]),
  );
  // Rendering is deterministic in one browser build; the allowance covers
  // rounding on another machine with the same build, as for the shapes.
  expect(await canvasPng(page)).toMatchSnapshot("straight-background.png", {
    threshold: 0.01,
    maxDiffPixels: 8,
  });
  await run(page, "editor.canvas/set-background", { fill: null });
  const shape = await run(page, "galatsa.shape/insert", {
    kind: "ellipse",
    x: 60,
    y: 40,
    w: 400,
    h: 240,
    style: {
      fill: { kind: "radial", from: "#fef08a", to: "#dc2626" },
      stroke: null,
    },
  });
  expect(await ofType(page, SHAPE)).toEqual([shape]);
  await page.evaluate(() =>
    (window as unknown as Dev).galatsaDev.editor()!.services.selection.set([]),
  );
  expect(await canvasPng(page)).toMatchSnapshot("round-gradient.png", {
    threshold: 0.01,
    maxDiffPixels: 8,
  });
  expect(errors).toEqual([]);
});
