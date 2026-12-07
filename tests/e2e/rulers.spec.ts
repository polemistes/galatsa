// SPDX-License-Identifier: GPL-3.0-or-later

// The rulers, the user's own guides and the grid on the development page,
// with the mouse in a real browser (docs/adr/0060): in advanced mode the
// rulers are shown over the canvas's top and left edges; a guide dragged out
// of the top ruler is drawn on the canvas and kept in the document, a shape
// dragged near it snaps onto it, and the guide is moved and then removed by
// dragging it back onto its ruler. Guides and the grid are never in the
// presentation, nor in a PNG or an SVG of the slide. Runs in the "chromium",
// "editor-firefox" and, where Playwright's WebKit can run, "editor-webkit"
// projects.

import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";
import { WEB_PORT } from "./playwright.config.ts";

const PAGE = `http://localhost:${WEB_PORT}/?lang=en&scene=empty&mode=advanced`;

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  screen: { width: number; height: number };
  services: {
    camera: {
      set(view: { space: string | null; cx: number; cy: number; zoom: number }): void;
    };
    scene: { placement(id: string): { worldX: number; worldY: number } | null };
    selection: { set(ids: readonly string[]): void };
  };
  doc: { getMap(name: string): { toJSON(): Record<string, unknown> } };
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

/** Saves exports into the origin's private files where the browser offers a save dialog. */
function saveOverPrivateFiles(): void {
  const w = window as unknown as { showSaveFilePicker?: unknown };
  if (typeof w.showSaveFilePicker !== "function") return;
  w.showSaveFilePicker = async (options: { suggestedName: string }) => {
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle(options.suggestedName, { create: true });
  };
}

/** Opens an empty document with root space one to one on the canvas; returns the canvas's corner. */
async function open(page: Page): Promise<{ x: number; y: number }> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(saveOverPrivateFiles);
  await page.goto(PAGE);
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
  const box = (await page.locator(".galatsa-canvas").boundingBox())!;
  await page.locator(".galatsa-canvas").focus();
  return { x: box.x, y: box.y };
}

async function run(page: Page, command: string, args?: unknown): Promise<unknown> {
  const outcome = await page.evaluate(
    ([id, a]) => (window as unknown as Dev).galatsaDev.editor()!.run(id as string, a),
    [command, args] as const,
  );
  if (!outcome.ok) throw new Error(`${command} was refused`);
  return outcome.value;
}

/** The guides on the canvas, as the document keeps them. */
async function canvasGuides(page: Page): Promise<{ axis: string; at: number }[]> {
  return page.evaluate(() => {
    const settings = (window as unknown as Dev).galatsaDev
      .editor()!
      .doc.getMap("settings")
      .toJSON();
    return Object.entries(settings)
      .filter(([key]) => key.startsWith("core.guides."))
      .map(([, value]) => value as { axis: string; at: number });
  });
}

async function corner(page: Page, id: string): Promise<{ x: number; y: number }> {
  return page.evaluate((elementId) => {
    const p = (window as unknown as Dev).galatsaDev
      .editor()!
      .services.scene.placement(elementId)!;
    return { x: p.worldX, y: p.worldY };
  }, id);
}

/**
 * How many pixels of the guides' colour the canvas shows (its own canvases,
 * not the rulers') in a rectangle, in CSS pixels of the canvas.
 */
async function guidePixels(
  page: Page,
  rect: { x: number; y: number; w: number; h: number },
  selector = ".galatsa-canvas canvas:not([data-ruler])",
): Promise<number> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  return page.evaluate(
    ([sel, r]) => {
      // The guides' colour (#0891b2), drawn one pixel wide.
      const isCyan = (r: number, g: number, b: number, a: number) =>
        a > 100 && r < 90 && g > 110 && b > 140 && b - r > 80;
      let found = 0;
      for (const canvas of document.querySelectorAll<HTMLCanvasElement>(sel as string)) {
        const ctx = canvas.getContext("2d");
        if (ctx === null || canvas.clientWidth === 0) continue;
        const k = canvas.width / canvas.clientWidth;
        const { x, y, w, h } = r as { x: number; y: number; w: number; h: number };
        const data = ctx.getImageData(
          Math.round(x * k),
          Math.round(y * k),
          Math.max(1, Math.round(w * k)),
          Math.max(1, Math.round(h * k)),
        ).data;
        for (let i = 0; i < data.length; i += 4)
          if (isCyan(data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!)) found++;
      }
      return found;
    },
    [selector, rect] as const,
  );
}

test("a guide dragged out of a ruler is drawn and kept, a shape snaps to it, and it is moved and removed by dragging", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
  const drag = async (from: [number, number], to: [number, number]) => {
    const a = at(...from);
    const b = at(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 10 });
    await page.mouse.up();
  };

  // The rulers are shown along the top and left of the canvas.
  const top = page.locator('.galatsa-canvas canvas[data-ruler="top"]');
  const left = page.locator('.galatsa-canvas canvas[data-ruler="left"]');
  await expect(top).toBeVisible();
  await expect(left).toBeVisible();
  expect((await top.boundingBox())!.height).toBe(20);
  expect((await left.boundingBox())!.width).toBe(20);

  // Out of the top ruler: a horizontal guide at y = 300, on the canvas.
  await drag([400, 10], [400, 302]);
  expect(await canvasGuides(page)).toEqual([{ axis: "y", at: 300 }]);
  await expect
    .poll(() => guidePixels(page, { x: 600, y: 296, w: 100, h: 8 }))
    .toBeGreaterThan(50);

  // A shape whose top is dragged to 4 px below it snaps onto it.
  const shape = (await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: 500,
    y: 100,
    w: 100,
    h: 100,
  })) as string;
  await page.evaluate(() =>
    (window as unknown as Dev).galatsaDev.editor()!.services.selection.set([]),
  );
  await drag([550, 150], [550, 354]);
  expect(await corner(page, shape)).toEqual({ x: 500, y: 300 });

  // The guide dragged down to 400, then back onto its ruler: removed.
  await drag([680, 300], [680, 400]);
  expect(await canvasGuides(page)).toEqual([{ axis: "y", at: 400 }]);
  await drag([680, 400], [680, 8]);
  expect(await canvasGuides(page)).toEqual([]);
  await expect.poll(() => guidePixels(page, { x: 620, y: 280, w: 100, h: 140 })).toBe(0);
  expect(errors).toEqual([]);
});

/** Exports the slide in view through the export dialog, as the user does. */
async function exportSlide(
  page: Page,
  testInfo: TestInfo,
  format: "PNG image" | "SVG drawing",
  name: string,
): Promise<Buffer> {
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: format }).click();
  const box = page.getByRole("dialog", { name: "Export" });
  await expect(box).toBeVisible();
  await box.locator('[data-id="export-file-name"]').fill(name.replace(/\.\w+$/, ""));
  const click = () => box.getByRole("button", { name: "Export" }).click();
  const inPlace = await page.evaluate(
    () =>
      typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker ===
      "function",
  );
  if (inPlace) {
    await click();
    await expect(page.locator(".galatsa-ui")).toContainText(`Exported to “${name}”.`, {
      timeout: 60_000,
    });
    const bytes = await page.evaluate(async (file) => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle(file);
      return [...new Uint8Array(await (await handle.getFile()).arrayBuffer())];
    }, name);
    return Buffer.from(bytes);
  }
  const [download] = await Promise.all([page.waitForEvent("download"), click()]);
  const path = testInfo.outputPath(name);
  await download.saveAs(path);
  return readFileSync(path);
}

/** How many pixels of a PNG, drawn by the browser, have the guides' colour. */
async function cyanInPicture(page: Page, bytes: Buffer): Promise<number> {
  return page.evaluate(
    async (data) => {
      // The guides' colour (#0891b2).
      const isCyan = (r: number, g: number, b: number, a: number) =>
        a > 100 && r < 90 && g > 110 && b > 140 && b - r > 80;
      const url = URL.createObjectURL(
        new Blob([new Uint8Array(data)], { type: "image/png" }),
      );
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      URL.revokeObjectURL(url);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let found = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (isCyan(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, pixels[i + 3]!)) found++;
      return found;
    },
    [...bytes],
  );
}

test("guides and the grid are not in the presentation, nor in a PNG or an SVG of the slide", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const errors = collect(page);
  await open(page);
  const frame = (await run(page, "galatsa.basics/frame", {
    rect: { x: 0, y: 0, w: 800, h: 450 },
    style: "rect",
  })) as string;
  await run(page, "galatsa.routes/add-stops-from-elements", { ids: [frame] });
  await run(page, "editor.canvas/vertical-guide", { space: frame, at: 400 });
  await run(page, "editor.canvas/horizontal-guide", { space: frame, at: 225 });
  await run(page, "editor.canvas/grid");
  await page.evaluate((id) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    editor.services.selection.set([]);
    editor.services.camera.set({ space: id, cx: 400, cy: 225, zoom: 1 });
  }, frame);
  // On the canvas they are drawn.
  const { width, height } = await page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.screen,
  );
  await expect
    .poll(() => guidePixels(page, { x: 40, y: 40, w: width - 80, h: height - 80 }))
    .toBeGreaterThan(200);

  const png = await exportSlide(page, testInfo, "PNG image", "slide.png");
  expect(await cyanInPicture(page, png)).toBe(0);
  const svg = (await exportSlide(page, testInfo, "SVG drawing", "slide.svg")).toString(
    "utf8",
  );
  expect(svg).toContain("<svg");
  expect(svg.toLowerCase()).not.toContain("0891b2");
  expect(svg).not.toMatch(/100,\s*116,\s*139/);

  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  await expect(page.locator(".galatsa-player")).toBeVisible();
  await expect
    .poll(() =>
      guidePixels(
        page,
        { x: 0, y: 0, w: width, h: height },
        ".galatsa-player .gp-stage canvas",
      ),
    )
    .toBe(0);
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});
