// SPDX-License-Identifier: GPL-3.0-or-later

// An image file's colour adjustments and mask in a real browser
// (docs/adr/0051-image-adjustments-and-masks.md):
//
// - a picture of four colours, adjusted (brightness, contrast, saturation and
//   a tint) and masked by an ellipse, has the colours the matrix gives, the
//   same within a few levels on the canvas, in the picture the PNG, JPEG and
//   PDF exports draw (`renderRegion`) and in the SVG export, and nothing in
//   the corners the mask leaves out; the asset is the same before and after;
// - in quick mode the properties offer black and white and a round mask,
//   and "Reset adjustments" undoes the adjustments in one step;
// - dragging the brightness slider over a 12-megapixel image keeps the
//   frames within the time of the 12-megapixel zoom test (images.spec.ts),
//   writes once when let go, and makes the large version once.
//
// Runs in the "chromium", "editor-firefox" and "editor-webkit" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const PAGE = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;

/** The colours of the test picture, top left, top right, bottom left, bottom right. */
const COLOURS = ["#ef4444", "#3b82f6", "#eab308", "#10b981"];

/** The adjustments set, and what they make of COLOURS. */
const SETTINGS = { brightness: 0.1, contrast: 0.3, saturation: -0.4, tint: "#ff660080" };
/**
 * Computed with `adjustmentMatrix` and `applyColorMatrix` (whose numbers
 * packages/extensions/image/src/adjust.test.ts checks), rounded to bytes.
 */
const EXPECTED = [
  [188, 76, 50],
  [130, 113, 131],
  [255, 166, 45],
  [134, 149, 87],
];
/**
 * Levels a channel may differ by: the canvas smooths the picture where it is
 * scaled, and a browser's canvas may keep its pixels premultiplied by alpha.
 * Samples are taken in the middle of each colour, so 4 is ample; a missing
 * adjustment differs by tens.
 */
const LEVELS = 4;

interface Editor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  importFiles(files: File[], at?: { x: number; y: number }): Promise<boolean>;
  selection: readonly string[];
  renderNow(): void;
  undo: { undoStack: unknown[]; undo(): void };
  scene: { element(id: string): { data: Record<string, unknown> } | undefined };
  services: {
    selection: { set(ids: string[]): void };
    camera: { set(view: { space: null; cx: number; cy: number; zoom: number }): void };
    scene: { bounds(id: string): { x: number; y: number; w: number; h: number } | null };
    mode: { set(mode: "quick" | "advanced"): void };
  };
  renderer: {
    stats: { lastFrameMs: number; imagesIncomplete: boolean };
    images: {
      busy: boolean;
      adjusterKind: string;
      stats: { adjusts: number; adjustsNow: number };
    } | null;
    renderRegion(
      region: { space: null; rect: { x: number; y: number; w: number; h: number } },
      image: {
        width: number;
        height: number;
        mediaType: "image/png";
        transparent?: boolean;
      },
    ): Promise<Uint8Array>;
    renderRegionSvg(
      region: { space: null; rect: { x: number; y: number; w: number; h: number } },
      picture: { width: number; height: number },
      options: { transparent?: boolean },
    ): Promise<{ finish(): Promise<string> }>;
  };
}

interface Dev {
  galatsaDev: { ready: Promise<unknown>; editor(): Editor | null };
}

async function start(page: Page, query = ""): Promise<void> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(PAGE + query);
  await page.evaluate(async () => {
    await (window as unknown as Dev).galatsaDev.ready;
  });
  await page.waitForFunction(
    () => (window as unknown as Dev).galatsaDev.editor() !== null,
    null,
    { timeout: 90_000 },
  );
  expect(errors).toEqual([]);
}

/** Imports the picture of four colours (64 by 48), selected; returns its id. */
async function importFour(page: Page): Promise<string> {
  return page.evaluate(async (colours) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const canvas = new OffscreenCanvas(64, 48);
    const ctx = canvas.getContext("2d")!;
    colours.forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.fillRect((i % 2) * 32, Math.floor(i / 2) * 24, 32, 24);
    });
    const blob = await canvas.convertToBlob({ type: "image/png" });
    await editor.importFiles([new File([blob], "four.png", { type: "image/png" })]);
    return editor.selection[0]!;
  }, COLOURS);
}

/** Draws frames until every image on screen is drawn from the version it needs. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    for (let i = 0; i < 600; i++) {
      editor.renderNow();
      if (!editor.renderer.stats.imagesIncomplete && !editor.renderer.images?.busy)
        return;
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("images did not settle");
  });
}

function near(actual: number[], expected: number[]): boolean {
  return expected.every((v, i) => Math.abs(actual[i]! - v) <= LEVELS);
}

test("an adjusted, masked image has the matrix's colours on the canvas and in the exports", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await start(page);
  const id = await importFour(page);
  const asset = await page.evaluate((id) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return String(editor.scene.element(id)!.data["asset"]);
  }, id);
  await page.evaluate(
    ({ id, settings }) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      for (const [key, value] of [...Object.entries(settings), ["mask", "ellipse"]]) {
        const done = editor.run("galatsa.image/set-style", { ids: [id], key, value });
        if (!done.ok) throw new Error(`${String(key)} was refused`);
      }
      editor.services.selection.set([]);
      // The image 400 by 300 CSS pixels, in the middle of the canvas.
      const b = editor.services.scene.bounds(id)!;
      editor.services.camera.set({
        space: null,
        cx: b.x + b.w / 2,
        cy: b.y + b.h / 2,
        zoom: 400 / b.w,
      });
    },
    { id, settings: SETTINGS },
  );
  await settle(page);

  // The asset is the same: the adjustments are drawn, never written to the file.
  const after = await page.evaluate((id) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return String(editor.scene.element(id)!.data["asset"]);
  }, id);
  expect(after).toBe(asset);

  // On the canvas: the middle of each colour, a corner outside the ellipse,
  // and a point beside the image (the canvas's background).
  const canvas = await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    editor.renderNow();
    const el = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
    const k = el.width / el.clientWidth;
    const copy = new OffscreenCanvas(el.width, el.height);
    const ctx = copy.getContext("2d")!;
    ctx.drawImage(el, 0, 0);
    const cx = el.clientWidth / 2;
    const cy = el.clientHeight / 2;
    const at = (dx: number, dy: number) => [
      ...ctx.getImageData(Math.round((cx + dx) * k), Math.round((cy + dy) * k), 1, 1)
        .data,
    ];
    return {
      colours: [at(-100, -75), at(100, -75), at(-100, 75), at(100, 75)],
      corner: at(-195, -145),
      beside: at(-300, 0),
    };
  });
  canvas.colours.forEach((c, i) =>
    expect(near(c, EXPECTED[i]!), `canvas ${i}: ${c.join(",")}`).toBe(true),
  );
  expect(canvas.corner).toEqual(canvas.beside);

  // The exports' pictures: drawn by renderRegion (PNG, JPEG, PDF) and as SVG,
  // 640 by 480, with nothing behind the image.
  const exported = await page.evaluate(async (id) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const rect = editor.services.scene.bounds(id)!;
    const region = { space: null, rect };
    const size = { width: 640, height: 480 };
    const sample = async (blob: Blob) => {
      const image = new Image();
      const url = URL.createObjectURL(blob);
      image.src = url;
      await image.decode();
      const c = new OffscreenCanvas(size.width, size.height);
      const ctx = c.getContext("2d")!;
      ctx.drawImage(image, 0, 0, size.width, size.height);
      URL.revokeObjectURL(url);
      const at = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
      return {
        colours: [at(160, 120), at(480, 120), at(160, 360), at(480, 360)],
        corner: at(8, 8),
      };
    };
    const png = await editor.renderer.renderRegion(region, {
      ...size,
      mediaType: "image/png",
      transparent: true,
    });
    const svg = await editor.renderer.renderRegionSvg(region, size, {
      transparent: true,
    });
    const text = await svg.finish();
    return {
      png: await sample(new Blob([png as BlobPart], { type: "image/png" })),
      svg: await sample(new Blob([text], { type: "image/svg+xml" })),
      svgClips: text.includes("clip-path"),
    };
  }, id);
  for (const [name, picture] of Object.entries({
    png: exported.png,
    svg: exported.svg,
  })) {
    picture.colours.forEach((c, i) =>
      expect(near(c, EXPECTED[i]!), `${name} ${i}: ${c.join(",")}`).toBe(true),
    );
    // Outside the ellipse: nothing.
    expect(picture.corner[3], `${name} corner`).toBe(0);
  }
  expect(exported.svgClips).toBe(true);
});

test("quick mode offers black and white and a round mask; Reset adjustments is one step", async ({
  page,
}) => {
  await start(page, "&mode=quick");
  const id = await importFour(page);
  const properties = page.locator(".galatsa-properties");
  const filter = properties.locator('[data-key="filter"] select');
  const mask = properties.locator('[data-key="mask"] select');
  await expect(filter).toBeVisible();
  await expect(filter.locator("option")).toHaveText(["None", "Black and white"]);
  await expect(mask.locator("option")).toHaveText([
    "None",
    "Rounded rectangle",
    "Ellipse",
  ]);
  // The sliders and the tint are for advanced mode.
  await expect(properties.locator('[data-key="brightness"]')).toHaveCount(0);
  await filter.selectOption({ label: "Black and white" });
  await mask.selectOption({ label: "Ellipse" });
  const data = () =>
    page.evaluate((id) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      const d = editor.scene.element(id)!.data;
      return { filter: d["filter"], mask: d["mask"] };
    }, id);
  await expect.poll(data).toEqual({ filter: "grayscale", mask: "ellipse" });
  await properties.getByRole("button", { name: "Reset adjustments" }).click();
  await expect.poll(data).toEqual({ filter: "none", mask: "ellipse" });
  await expect(
    properties.getByRole("button", { name: "Reset adjustments" }),
  ).toBeDisabled();
  // One step back: black and white again.
  await page.evaluate(() => (window as unknown as Dev).galatsaDev.editor()!.undo.undo());
  await expect.poll(data).toEqual({ filter: "grayscale", mask: "ellipse" });
});

test("dragging the brightness slider over a 12-megapixel image keeps the frames", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await start(page, "&mode=advanced");
  const id = await page.evaluate(async () => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const canvas = new OffscreenCanvas(4000, 3000);
    const ctx = canvas.getContext("2d")!;
    const gradient = ctx.createLinearGradient(0, 0, 4000, 3000);
    gradient.addColorStop(0, "#1d4ed8");
    gradient.addColorStop(1, "#f97316");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 4000, 3000);
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `hsl(${i * 37} 80% 55%)`;
      ctx.beginPath();
      ctx.arc((i * 997) % 4000, (i * 613) % 3000, 150 + (i % 5) * 60, 0, 7);
      ctx.fill();
    }
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    await editor.importFiles([new File([blob], "twelve.jpg", { type: "image/jpeg" })]);
    const id = editor.selection[0]!;
    const b = editor.services.scene.bounds(id)!;
    const el = document.querySelector<HTMLElement>(".galatsa-canvas")!;
    // The image fills the canvas's width: a large version is drawn.
    editor.services.camera.set({
      space: null,
      cx: b.x + b.w / 2,
      cy: b.y + b.h / 2,
      zoom: el.clientWidth / b.w,
    });
    return id;
  });
  await settle(page);
  const slider = page.locator(
    '.galatsa-properties [data-key="brightness"] input[type="range"]',
  );
  await expect(slider).toBeVisible();
  const box = (await slider.boundingBox())!;
  const steps = () =>
    page.evaluate(
      () => (window as unknown as Dev).galatsaDev.editor()!.undo.undoStack.length,
    );
  const stepsBefore = await steps();
  const before = await page.evaluate(() => {
    const w = window as unknown as Dev & {
      __frames?: { intervals: number[]; renders: number[]; stop: boolean };
    };
    const editor = w.galatsaDev.editor()!;
    const record = { intervals: [] as number[], renders: [] as number[], stop: false };
    w.__frames = record;
    let last = performance.now();
    const tick = (now: number) => {
      record.intervals.push(now - last);
      record.renders.push(editor.renderer.stats.lastFrameMs);
      last = now;
      if (!record.stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return { ...editor.renderer.images!.stats };
  });
  // From the middle (0) to the right, in 60 moves, a frame apart.
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  for (let i = 1; i <= 60; i++) {
    await page.mouse.move(box.x + box.width / 2 + (i / 60) * (box.width * 0.4), y);
    await page.waitForTimeout(16);
  }
  // Nothing written while it is dragged (the scene shows the preview).
  expect(await steps()).toBe(stepsBefore);
  await page.mouse.up();
  const frames = await page.evaluate(() => {
    const w = window as unknown as {
      __frames: { intervals: number[]; renders: number[]; stop: boolean };
    };
    w.__frames.stop = true;
    return w.__frames;
  });
  await settle(page);
  const result = await page.evaluate((id) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return {
      brightness: editor.scene.element(id)!.data["brightness"] as number,
      stats: { ...editor.renderer.images!.stats },
      adjuster: editor.renderer.images!.adjusterKind,
    };
  }, id);
  // Skip the first frames: the measurement starts before the drag does.
  const intervals = frames.intervals.slice(2);
  const over = (limit: number) => intervals.filter((t) => t > limit).length;
  const maxRender = Math.max(...frames.renders);
  console.log(
    `12 MP slider: frames over 33 ms ${over(33)}, over 50 ms ${over(50)}, over 100 ms ` +
      `${over(100)} of ${intervals.length}; render() max ${maxRender.toFixed(1)} ms; ` +
      `made at once ${result.stats.adjustsNow - before.adjustsNow}, in the worker ` +
      `${result.stats.adjusts - before.adjusts}`,
  );
  expect(result.brightness).toBeGreaterThan(0.3);
  expect(await steps()).toBe(stepsBefore + 1);
  // As the 12-megapixel zoom test (images.spec.ts): no frame stalls, drawing
  // well within a frame.
  expect(over(100)).toBe(0);
  expect(over(50)).toBeLessThanOrEqual(3);
  expect(maxRender).toBeLessThan(25);
  // The large version was made once, for the value let go; the drag was
  // followed by small ones.
  expect(result.stats.adjusts - before.adjusts).toBe(1);
  expect(result.adjuster).toBe("worker");
  expect(result.stats.adjustsNow - before.adjustsNow).toBeGreaterThan(5);
});

test("the crop tool keeps the proportions with Shift and moves the image under the crop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await start(page);
  const before = await page.evaluate(async () => {
    const editor = (window as unknown as Dev).galatsaDev.editor()! as Editor & {
      tools: { select(id: string): void };
    };
    editor.services.camera.set({ space: null, cx: 0, cy: 0, zoom: 1 });
    const canvas = new OffscreenCanvas(320, 240);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#16a34a";
    ctx.fillRect(0, 0, 320, 240);
    ctx.fillStyle = "#dc2626";
    ctx.fillRect(80, 60, 160, 120);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    await editor.importFiles([new File([blob], "crop.png", { type: "image/png" })]);
    const id = editor.selection[0]!;
    editor.tools.select("galatsa.image/crop-tool");
    return { id, bounds: editor.services.scene.bounds(id)! };
  });
  expect(before.bounds.w).toBe(320);
  const surface = (await page.locator(".galatsa-canvas").boundingBox())!;
  const ox = surface.x + surface.width / 2;
  const oy = surface.y + surface.height / 2;
  const state = () =>
    page.evaluate((id) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      return {
        crop: editor.scene.element(id)!.data["crop"] as Record<string, number> | null,
        bounds: editor.services.scene.bounds(id)!,
        steps: editor.undo.undoStack.length,
      };
    }, before.id);
  const start0 = await state();
  // The bottom right corner, with Shift: further left than up, so the width
  // leads and the height follows (4 by 3): 320 less 100 is 220, by 165.
  const b = before.bounds;
  await page.mouse.move(ox + b.x + b.w, oy + b.y + b.h);
  await page.keyboard.down("Shift");
  await page.mouse.down();
  await page.mouse.move(ox + b.x + b.w - 50, oy + b.y + b.h - 10, { steps: 4 });
  await page.mouse.move(ox + b.x + b.w - 100, oy + b.y + b.h - 20, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  const shifted = await state();
  expect(shifted.crop).toEqual({ x: 0, y: 0, w: 220, h: 165 });
  expect(shifted.steps).toBe(start0.steps + 1);
  // Inside the crop, dragged up and left: the image follows, the box stays.
  const c = shifted.bounds;
  await page.mouse.move(ox + c.x + c.w / 2, oy + c.y + c.h / 2);
  await page.mouse.down();
  await page.mouse.move(ox + c.x + c.w / 2 - 20, oy + c.y + c.h / 2 - 15, { steps: 4 });
  await page.mouse.move(ox + c.x + c.w / 2 - 40, oy + c.y + c.h / 2 - 30, { steps: 4 });
  // Previewed while dragged, nothing written.
  expect((await state()).steps).toBe(shifted.steps);
  await page.mouse.up();
  const moved = await state();
  expect(moved.crop).toEqual({ x: 40, y: 30, w: 220, h: 165 });
  expect(moved.bounds).toEqual(shifted.bounds);
  expect(moved.steps).toBe(shifted.steps + 1);
});
