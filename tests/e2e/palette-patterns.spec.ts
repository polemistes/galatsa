// SPDX-License-Identifier: GPL-3.0-or-later

// Colours that follow the palette, pattern fills and dashed lines
// (docs/adr/0059), on the development page in a real browser: a colour
// chosen from the palette follows it, on the canvas, in the thumbnail and in
// the presentation, as one undo step, until it is detached; a pattern chosen
// in the picker in advanced mode; a pattern drawn the same at zoom 1 near
// the origin and at zoom 2^20 in a frame 2^40 from the root, and as its
// average colour at zoom 2^-10; a dashed outline chosen in the properties.
// Runs in the "chromium" and "editor-firefox" projects, and in
// "editor-webkit" where Playwright's WebKit runs: the pixels are checked
// against the colours they must have, so one test holds for all three.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty&mode=advanced`;

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  palette: readonly string[];
  undo: { undoStack: readonly unknown[] };
  screen: { width: number; height: number };
  services: {
    camera: {
      set(view: { space: string | null; cx: number; cy: number; zoom: number }): void;
    };
    selection: { set(ids: readonly string[]): void };
  };
  doc: {
    getMap(name: string): {
      get(key: string): { get(key: string): unknown } | undefined;
    };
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
  await camera(page, null, 0, 0, 1);
}

async function camera(
  page: Page,
  space: string | null,
  cx: number,
  cy: number,
  zoom: number,
): Promise<void> {
  await page.evaluate(
    ([s, x, y, z]) =>
      (window as unknown as Dev).galatsaDev
        .editor()!
        .services.camera.set({ space: s as string | null, cx: x!, cy: y!, zoom: z! }),
    [space, cx, cy, zoom] as const,
  );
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

async function steps(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.undo.undoStack.length,
  );
}

async function select(page: Page, ids: readonly string[]): Promise<void> {
  await page.evaluate(
    (list) =>
      (window as unknown as Dev).galatsaDev.editor()!.services.selection.set(list),
    [...ids],
  );
}

/** A key of an element's data, as JSON. */
async function stored(page: Page, id: string, key: string): Promise<unknown> {
  return page.evaluate(
    ([elementId, name]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      const map = editor.doc.getMap("elements").get(elementId!)?.get("data") as
        { get(key: string): unknown } | undefined;
      const value = map?.get(name!);
      return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    },
    [id, key] as const,
  );
}

/** After the next two frames: what was asked for is drawn. */
async function drawn(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}

/**
 * The colours of a canvas at points given in CSS pixels of the canvas (its
 * centre is the camera's centre).
 */
async function pixels(
  page: Page,
  selector: string,
  points: readonly (readonly [number, number])[],
): Promise<number[][]> {
  await drawn(page);
  return page.evaluate(
    ([sel, at]) => {
      const canvas = document.querySelector<HTMLCanvasElement>(sel as string)!;
      const k = canvas.width / canvas.clientWidth;
      const ctx = canvas.getContext("2d")!;
      return (at as [number, number][]).map(([x, y]) => {
        const d = ctx.getImageData(
          Math.min(canvas.width - 1, Math.floor(x * k)),
          Math.min(canvas.height - 1, Math.floor(y * k)),
          1,
          1,
        ).data;
        return [d[0]!, d[1]!, d[2]!];
      });
    },
    [selector, points] as const,
  );
}

const EDITOR_CANVAS = ".galatsa-canvas canvas";
const near = (a: number[], b: number[], within = 24): boolean =>
  a.every((v, i) => Math.abs(v - b[i]!) <= within);
const rgb = (hex: string): number[] =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

test("a colour from the palette follows it on the canvas, in the thumbnail and the presentation, until detached", async ({
  page,
}) => {
  const errors = collect(page);
  await open(page);
  const { width, height } = await page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.screen,
  );
  // A shape over the middle of the screen, and a slide of what is seen.
  const shape = await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: -200,
    y: -150,
    w: 400,
    h: 300,
    style: { stroke: null },
  });
  await run(page, "galatsa.routes/add-stop-from-view");
  const panel = page.getByRole("complementary", { name: "Properties" });
  const swatch = panel.locator('[data-key="fill"] [data-galatsa-color-picker]');
  const picker = page.locator(".galatsa-color-panel");
  await select(page, [shape]);
  await swatch.click();
  await picker.locator('[data-palette="3"]').click();
  await expect.poll(() => stored(page, shape, "fill")).toBe("palette:3");
  await expect(swatch).toHaveAttribute("aria-label", /palette colour 4/);

  // Open again: the colour is marked as followed, with "Detach".
  await swatch.click();
  await expect(picker.locator('[data-palette="3"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(picker.getByText("Follows palette colour 4")).toBeVisible();

  // The palette's colour 4 changed from the picker: one step, and the shape
  // is drawn in it at once, in the thumbnail and in the presentation.
  await picker.locator("[data-edit-palette]").click();
  await picker.locator('[data-palette="3"]').click();
  const before = await steps(page);
  await picker.locator("[data-code]").fill("#7c2d12");
  await picker.locator("[data-code]").press("Enter");
  await expect.poll(() => steps(page)).toBe(before + 1);
  expect(await stored(page, shape, "fill")).toBe("palette:3");
  const middle = [[width / 2, height / 2]] as const;
  await expect
    .poll(async () =>
      near((await pixels(page, EDITOR_CANVAS, middle))[0]!, rgb("#7c2d12")),
    )
    .toBe(true);
  const thumbnail = () =>
    page.evaluate(async () => {
      const img = document.querySelector<HTMLImageElement>(
        '[aria-label="Slides in the path"] > li img',
      );
      if (!img || !img.complete || img.naturalWidth === 0) return [255, 255, 255];
      await img.decode().catch(() => {});
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
      return [d[0]!, d[1]!, d[2]!];
    });
  await expect
    .poll(async () => near(await thumbnail(), rgb("#7c2d12"), 16), { timeout: 5000 })
    .toBe(true);
  await page.keyboard.press("Escape");
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  await expect(page.locator(".galatsa-player")).toBeVisible();
  const stage = ".galatsa-player .gp-stage canvas";
  const stageMiddle = async () => {
    const size = await page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>(
        ".galatsa-player .gp-stage canvas",
      )!;
      return [c.clientWidth, c.clientHeight];
    });
    return (await pixels(page, stage, [[size[0]! / 2, size[1]! / 2]]))[0]!;
  };
  await expect.poll(async () => near(await stageMiddle(), rgb("#7c2d12"))).toBe(true);
  // Escape in full screen leaves full screen; in the window it ends.
  const fullscreen = () =>
    page.evaluate(
      () => document.fullscreenElement?.classList.contains("galatsa-player") ?? false,
    );
  if (await fullscreen()) {
    await page.keyboard.press("Escape");
    await expect.poll(fullscreen).toBe(false);
  }
  await page.keyboard.press("Escape");
  await expect(page.locator(".galatsa-player")).toHaveCount(0);

  // Undo takes the palette's colour back: the shape follows it.
  const palette = await page.evaluate(() => [
    ...(window as unknown as Dev).galatsaDev.editor()!.palette,
  ]);
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as Dev).galatsaDev.editor()!.palette[3]),
    )
    .not.toBe(palette[3]);
  const back = await page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.palette[3]!,
  );
  await expect
    .poll(async () => near((await pixels(page, EDITOR_CANVAS, middle))[0]!, rgb(back)))
    .toBe(true);

  // Detached: a plain colour, which a change of the palette leaves as it is.
  await select(page, [shape]);
  await swatch.click();
  await picker.locator("[data-detach]").click();
  await expect.poll(() => stored(page, shape, "fill")).toBe(back);
  await expect(picker.locator("[data-detach]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await run(page, "editor.canvas/set-palette-color", { index: 3, color: "#000000" });
  expect(await stored(page, shape, "fill")).toBe(back);
  await expect
    .poll(async () => near((await pixels(page, EDITOR_CANVAS, middle))[0]!, rgb(back)))
    .toBe(true);
  expect(errors).toEqual([]);
});

test("a pattern from the picker in advanced mode, and a dashed outline from the properties", async ({
  page,
}) => {
  const errors = collect(page);
  await open(page);
  const shape = await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: -200,
    y: -150,
    w: 400,
    h: 300,
  });
  await select(page, [shape]);
  const panel = page.getByRole("complementary", { name: "Properties" });
  const swatch = panel.locator('[data-key="fill"] [data-galatsa-color-picker]');
  const picker = page.locator(".galatsa-color-panel");
  await swatch.click();
  let before = await steps(page);
  await picker.getByRole("radio", { name: "Pattern" }).check();
  await expect
    .poll(() => stored(page, shape, "fill"))
    .toMatchObject({ kind: "pattern", pattern: "stripes", angle: 45 });
  expect(await steps(page)).toBe(before + 1);
  await picker.locator('[data-pattern="dots"]').check();
  await expect.poll(() => stored(page, shape, "fill")).toMatchObject({ pattern: "dots" });
  await picker.locator("[data-scale]").fill("24");
  await picker.locator("[data-scale]").press("Enter");
  await expect.poll(() => stored(page, shape, "fill")).toMatchObject({ scale: 24 });
  // The background, then none.
  await picker.locator('[data-stop="to"]').click();
  await picker.locator('[data-palette="4"]').click();
  await expect
    .poll(() => stored(page, shape, "fill"))
    .toMatchObject({ background: "palette:4" });
  await picker.locator("[data-no-background]").click();
  await expect
    .poll(() => stored(page, shape, "fill"))
    .toMatchObject({ background: null });
  expect(await steps(page)).toBe(before + 5);
  await page.keyboard.press("Escape");

  // The kind of line: dashed, one step.
  before = await steps(page);
  await panel.getByLabel("Line style").selectOption({ label: "Dashed" });
  await expect.poll(() => stored(page, shape, "strokeDash")).toBe("dash");
  expect(await steps(page)).toBe(before + 1);
  expect(errors).toEqual([]);
});

const RED = "#ff0000";
const BLUE = "#0000ff";

test("a pattern is the same at zoom 1, at 2^20 in a frame 2^40 from the root, and its average colour at 2^-10", async ({
  page,
}) => {
  const errors = collect(page);
  await open(page);
  const { width, height } = await page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.screen,
  );
  // Stripes across, red over blue, one repeat every 40 units at zoom 1:
  // from the top of the shape, 20 blue, then 20 red.
  const stripes = (scale: number) => ({
    fill: {
      kind: "pattern",
      pattern: "stripes",
      color: RED,
      background: BLUE,
      scale,
      angle: 0,
    },
    stroke: null,
  });
  const samples = (top: number): [number, number][] =>
    [10, 30, 50, 70, 90, 110].map((dy) => [width / 2, top + dy]);
  const expected = [BLUE, RED, BLUE, RED, BLUE, RED].map(rgb);
  const check = async (top: number) => {
    const seen = await pixels(page, EDITOR_CANVAS, samples(top));
    return seen.every((c, i) => near(c, expected[i]!, 16));
  };

  // Near the origin at zoom 1: the shape's top is 150 above the middle.
  const shape = await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: -200,
    y: -150,
    w: 400,
    h: 300,
    style: stripes(40),
  });
  await select(page, []);
  await expect.poll(() => check(height / 2 - 150)).toBe(true);
  await run(page, "galatsa.basics/delete", { ids: [shape] });

  // In a frame 2^40 from the root, at zoom 2^20: the same on the screen.
  const far = 2 ** 40;
  const frame = (await run(page, "galatsa.basics/frame", {
    rect: { x: far, y: far, w: 1, h: 1 },
  })) as string;
  const k = 2 ** -20;
  await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: 0,
    y: 0,
    w: 400 * k,
    h: 300 * k,
    parent: frame,
    style: stripes(40 * k),
  });
  await select(page, []);
  await camera(page, frame, 200 * k, 150 * k, 2 ** 20);
  await expect.poll(() => check(height / 2 - 150)).toBe(true);

  // At zoom 2^-10, the repeats a twenty-fifth of a pixel: the colour they average to.
  await camera(page, null, 0, 0, 1);
  const big = 2 ** 10;
  await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: -200 * big,
    y: -150 * big,
    w: 400 * big,
    h: 300 * big,
    style: stripes(40),
  });
  await select(page, []);
  await camera(page, null, 0, 0, 2 ** -10);
  await expect
    .poll(async () =>
      near(
        (await pixels(page, EDITOR_CANVAS, [[width / 2, height / 2]]))[0]!,
        [128, 0, 128],
        4,
      ),
    )
    .toBe(true);
  expect(errors).toEqual([]);
});
