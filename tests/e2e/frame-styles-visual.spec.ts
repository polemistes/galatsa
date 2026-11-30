// SPDX-License-Identifier: GPL-3.0-or-later

// Pictures of the four frame styles (docs/adr/0022), while editing and in
// the presentation, compared with the stored pictures,
// frame-styles-visual.spec.ts-snapshots/<name>-<project>-<platform>.png.
// Each frame holds a shape that reaches out of its box: a clipping
// rectangle and a clipping ellipse cut it to their shape, the corner
// brackets do not clip, and the invisible frame clips to its box and draws
// neither its fill nor its outline (while editing, only its dashed outline).
// The slide that follows the ellipse shows the whole ellipse: its outline
// reaches the stage's edges and nothing of it is cut off.
//
// The pixels come from the canvas itself (toDataURL), as in
// colors-visual.spec.ts. Only Chromium and Firefox on Linux are stored, so
// this file is not in the WebKit project. New pictures are made with
// --update-snapshots=missing, looked at and checked in.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  screen: { width: number; height: number };
  services: {
    camera: { set(view: { space: null; cx: number; cy: number; zoom: number }): void };
    selection: { set(ids: readonly string[]): void };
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

async function run(page: Page, command: string, args?: unknown): Promise<unknown> {
  return page.evaluate(
    ([id, a]) => {
      const outcome = (window as unknown as Dev).galatsaDev.editor()!.run(id, a);
      if (!outcome.ok) throw new Error(`${id} refused`);
      return outcome.value;
    },
    [command, args] as const,
  );
}

/** Where each style's frame is, in root space. */
const FRAMES = [
  { style: "rect", x: 0, y: 0 },
  { style: "ellipse", x: 800, y: 0 },
  { style: "brackets", x: 0, y: 500 },
  { style: "none", x: 800, y: 500 },
] as const;
const W = 640;
const H = 360;

/** Makes the four frames, each with a shape reaching out of its top-left corner, and a path of them. */
async function makeFrames(page: Page): Promise<string[]> {
  const ids: string[] = [];
  for (const { style, x, y } of FRAMES) {
    const frame = (await run(page, "galatsa.basics/frame", {
      rect: { x, y, w: W, h: H },
      style,
    })) as string;
    const set = (key: string, value: unknown) =>
      run(page, "galatsa.basics/set-frame", { ids: [frame], key, value });
    if (style === "ellipse")
      await set("fill", { kind: "radial", from: "#fef9c3", to: "#38bdf8" });
    else await set("fill", "#fef3c7");
    await set("stroke", "#1e3a8a");
    await set("strokeWidth", style === "brackets" ? 12 : 8);
    if (style !== "brackets") await set("clip", true);
    await run(page, "galatsa.shape/insert", {
      kind: "rect",
      x: -60,
      y: -60,
      w: 260,
      h: 200,
      parent: frame,
      style: { fill: "#dc2626", stroke: null },
    });
    ids.push(frame);
  }
  await page.evaluate(() =>
    (window as unknown as Dev).galatsaDev.editor()!.services.selection.set([]),
  );
  return ids;
}

/** A canvas as a PNG, after the next two frames. */
async function png(page: Page, selector: string): Promise<Buffer> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  const data = await page.evaluate(
    (s) =>
      document
        .querySelector<HTMLCanvasElement>(s)!
        .toDataURL("image/png")
        .replace(/^data:image\/png;base64,/, ""),
    selector,
  );
  return Buffer.from(data, "base64");
}

/** Colours of the stage's canvas at points given as shares of its size. */
async function stageColours(
  page: Page,
  points: readonly (readonly [number, number])[],
): Promise<string[]> {
  return page.evaluate((at) => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      ".galatsa-player .gp-stage canvas",
    )!;
    const ctx = canvas.getContext("2d")!;
    return at.map(([fx, fy]) => {
      const x = Math.min(canvas.width - 1, Math.floor(fx * canvas.width));
      const y = Math.min(canvas.height - 1, Math.floor(fy * canvas.height));
      const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
      return "#" + [r, g, b].map((v) => v!.toString(16).padStart(2, "0")).join("");
    });
  }, points);
}

const SAME = { threshold: 0.01, maxDiffPixels: 8 };
const player = (page: Page) => page.locator(".galatsa-player");

test("pictures of the frame styles, while editing and in the presentation", async ({
  page,
}) => {
  const errors = collect(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(URL);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  const ids = await makeFrames(page);

  // While editing: each frame in the middle of the canvas, at zoom 0.75.
  for (const { style, x, y } of FRAMES) {
    await page.evaluate(
      ([cx, cy]) =>
        (window as unknown as Dev).galatsaDev
          .editor()!
          .services.camera.set({ space: null, cx, cy, zoom: 0.75 }),
      [x + W / 2, y + H / 2] as const,
    );
    expect(await png(page, ".galatsa-canvas canvas")).toMatchSnapshot(
      `editing-${style}.png`,
      SAME,
    );
  }

  // In the presentation: a path of the four, one slide each.
  await run(page, "galatsa.routes/add-stops-from-elements", { ids });
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  await expect(player(page)).toBeVisible();
  for (const [position, { style }] of FRAMES.entries()) {
    await expect(player(page)).toHaveAttribute("data-position", String(position));
    await expect(player(page)).toHaveAttribute("data-phase", "stop", { timeout: 15_000 });
    expect(await png(page, ".galatsa-player .gp-stage canvas")).toMatchSnapshot(
      `presenting-${style}.png`,
      SAME,
    );
    if (style === "ellipse") {
      // The frame is wider than the stage (16:9 on 16:10), so the ellipse
      // meets the stage's left and right edges: its outline is there, in
      // full, and the stage's corners are outside it.
      const [left, right, corner, inside] = await stageColours(page, [
        [0.001, 0.5],
        [0.999, 0.5],
        [0.01, 0.12],
        [0.02, 0.5],
      ]);
      expect([left, right]).toEqual(["#1e3a8a", "#1e3a8a"]);
      expect(corner).toBe("#ffffff");
      expect(inside).not.toBe("#1e3a8a");
    }
    await page.keyboard.press("PageDown");
  }
  expect(errors).toEqual([]);
});
