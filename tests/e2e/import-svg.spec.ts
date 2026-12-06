// SPDX-License-Identifier: GPL-3.0-or-later

// "Convert to shapes" in a real browser (docs/adr/0054-import-svg-and-pdf.md),
// on the editor's development page with an empty document:
//
// - test drawings, inserted as images and converted, look as the images
//   did: drawn by the program before and after, their pixels differ only
//   along edges (the canvas smooths shapes and pictures differently);
// - the conversion is one undo step, and asks for nothing outside the page;
// - what a drawing loses is listed in the report, and texts become text
//   boxes with their words.
//
// Runs in "chromium", "editor-firefox" and "editor-webkit".

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const ORIGIN = `http://localhost:${WEB_PORT}`;
const URL = `${ORIGIN}/?lang=en&scene=empty`;
const TO_SHAPES = "galatsa.svg/to-shapes";
const IMAGE = "galatsa.image/image";
const SHAPE = "galatsa.shape/shape";
const TEXT = "galatsa.text/text";

/**
 * A pixel counts as different when a channel differs by more than this: the
 * smoothing of an edge differs by more, a wrong colour or a shape out of
 * place by much more over many pixels.
 */
const LEVELS = 40;
/** The part of the pixels that may differ: the edges of the shapes, no more. */
const DIFFERENT = 0.01;

interface Editor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  importFiles(files: File[]): Promise<boolean>;
  importing: boolean;
  selection: readonly string[];
  live: { ids(): Iterable<string>; isGone(id: string): boolean };
  scene: {
    element(id: string): { type: string; data: Record<string, unknown> } | undefined;
  };
  undo: { undo(): void };
  services: {
    scene: { bounds(id: string): { x: number; y: number; w: number; h: number } | null };
  };
  renderer: {
    renderRegion(
      region: { space: null; rect: { x: number; y: number; w: number; h: number } },
      image: { width: number; height: number; mediaType: "image/png" },
    ): Promise<Uint8Array>;
  };
}

interface Dev {
  galatsaDev: { ready: Promise<unknown>; editor(): Editor | null };
}

async function start(page: Page): Promise<string[]> {
  const errors: string[] = [];
  const outside: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (request) => {
    const url = request.url();
    if (!url.startsWith(`${ORIGIN}/`) && !/^(data|blob):/.test(url)) outside.push(url);
  });
  await page.goto(URL);
  await page.evaluate(async () => {
    await (window as unknown as Dev).galatsaDev.ready;
  });
  await page.waitForFunction(
    () => (window as unknown as Dev).galatsaDev.editor() !== null,
    null,
    { timeout: 90_000 },
  );
  expect(errors).toEqual([]);
  return outside;
}

/** Inserts an SVG as an image; returns its id (it is selected). */
async function insertSvg(page: Page, svg: string, name = "drawing.svg"): Promise<string> {
  return page.evaluate(
    async ({ svg, name }) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      await editor.importFiles([new File([svg], name, { type: "image/svg+xml" })]);
      return editor.selection[0]!;
    },
    { svg, name },
  );
}

/** Converts the image, and waits until the conversion has ended; returns the new selection. */
async function convert(page: Page, id: string): Promise<string> {
  const ok = await page.evaluate(
    ({ id, TO_SHAPES }) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      return editor.run(TO_SHAPES, { ids: [id] }).ok;
    },
    { id, TO_SHAPES },
  );
  expect(ok).toBe(true);
  await page.waitForFunction(
    (id) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      return !editor.importing && editor.live.isGone(id);
    },
    id,
    { timeout: 30_000 },
  );
  return page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.selection[0]!,
  );
}

/** The program's picture of a region of the canvas, as RGBA pixels (base64). */
async function picture(
  page: Page,
  rect: { x: number; y: number; w: number; h: number },
  width: number,
  height: number,
): Promise<number[]> {
  return page.evaluate(
    async ({ rect, width, height }) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      const png = await editor.renderer.renderRegion(
        { space: null, rect },
        { width, height, mediaType: "image/png" },
      );
      const bitmap = await createImageBitmap(
        new Blob([png as BlobPart], { type: "image/png" }),
      );
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      return [...ctx.getImageData(0, 0, width, height).data];
    },
    { rect, width, height },
  );
}

function difference(a: readonly number[], b: readonly number[]): number {
  let different = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(
      Math.abs(a[i]! - b[i]!),
      Math.abs(a[i + 1]! - b[i + 1]!),
      Math.abs(a[i + 2]! - b[i + 2]!),
    );
    if (d > LEVELS) different++;
  }
  return different / (a.length / 4);
}

/** Drawings of the kinds of things SVG files hold, without text (whose fonts are replaced). */
const DRAWINGS: { readonly name: string; readonly svg: string }[] = [
  {
    name: "basic shapes",
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200">
      <rect width="400" height="200" fill="#fefce8"/>
      <rect x="20" y="20" width="100" height="60" fill="#2563eb" stroke="#1e3a8a" stroke-width="6"/>
      <rect x="140" y="20" width="100" height="60" rx="15" fill="#16a34a"/>
      <circle cx="310" cy="50" r="35" fill="#dc2626" stroke="#000" stroke-width="3"/>
      <ellipse cx="70" cy="150" rx="50" ry="30" fill="#9333ea" opacity="0.6"/>
      <line x1="140" y1="110" x2="240" y2="190" stroke="#0f172a" stroke-width="8" stroke-linecap="round"/>
      <polygon points="280,110 380,130 340,190 270,170" fill="#f59e0b" stroke="#78350f" stroke-width="4" stroke-linejoin="round"/>
    </svg>`,
  },
  {
    name: "paths, transforms, styles and gradients",
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="400" height="200">
      <style>.ring { fill: #0ea5e9; fill-rule: evenodd } #wave { stroke: #be123c }</style>
      <path class="ring" d="M50 10 a40 40 0 1 0 0.01 0 Z M50 30 a20 20 0 1 1 -0.01 0 Z"/>
      <path id="wave" d="M100 50 C 110 20, 130 20, 140 50 S 170 80, 180 50" fill="none" stroke-width="4"/>
      <g transform="translate(150 80) rotate(30)" fill="#22c55e"><rect x="-15" y="-8" width="30" height="16"/></g>
      <defs><linearGradient id="g"><stop offset="0" stop-color="#facc15"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs>
      <rect x="100" y="5" width="90" height="15" fill="url(#g)"/>
      <path d="M10 95 Q 30 60 50 95 T 90 95" fill="#64748b"/>
    </svg>`,
  },
];

for (const drawing of DRAWINGS) {
  test(`${drawing.name} look as the image did once converted`, async ({ page }) => {
    const outside = await start(page);
    const id = await insertSvg(page, drawing.svg);
    const rect = await page.evaluate(
      (id) => (window as unknown as Dev).galatsaDev.editor()!.services.scene.bounds(id)!,
      id,
    );
    // Drawn larger than the file, so that the shapes are compared, not their smoothing.
    const before = await picture(page, rect, 800, 400);
    await convert(page, id);
    const kinds = await page.evaluate(() => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      return [...editor.live.ids()]
        .filter((id) => !editor.live.isGone(id))
        .map((id) => editor.scene.element(id)?.type)
        .filter((type) => type !== undefined && type !== "core/group");
    });
    expect(kinds.length).toBeGreaterThan(4);
    // Only shapes, and a frame that clips where a drawing reaches past its edge.
    expect(kinds.filter((type) => type !== SHAPE && type !== "core/frame")).toEqual([]);
    const after = await picture(page, rect, 800, 400);
    const share = difference(before, after);
    expect(share, `${(share * 100).toFixed(2)} % of the pixels differ`).toBeLessThan(
      DIFFERENT,
    );
    expect(outside).toEqual([]);
    // One undo step brings the image back.
    const back = await page.evaluate((id) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      editor.undo.undo();
      return [...editor.live.ids()]
        .filter((other) => !editor.live.isGone(other))
        .map((other) => [other === id, editor.scene.element(other)?.type]);
    }, id);
    expect(back).toEqual([[true, IMAGE]]);
  });
}

test("what a drawing loses is listed in the report, and texts become text boxes", async ({
  page,
}) => {
  await start(page);
  const id = await insertSvg(
    page,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
      <defs><filter id="f"><feGaussianBlur stdDeviation="2"/></filter></defs>
      <rect x="10" y="10" width="80" height="40" fill="#2563eb" filter="url(#f)"/>
      <path d="M10 80 H190" stroke="#000" stroke-dasharray="4 2"/>
      <text x="100" y="40" font-family="Comic Sans MS" font-size="16" text-anchor="middle">Hello <tspan font-weight="bold">world</tspan></text>
    </svg>`,
  );
  await convert(page, id);
  const report = page.locator('[data-id="import-report"]');
  await expect(report).toBeVisible();
  await expect(report).toContainText("Filters");
  await expect(report).toContainText("Dashed lines");
  await expect(report).toContainText("Comic Sans MS");
  const texts = await page.evaluate((TEXT) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return [...editor.live.ids()]
      .filter((id) => !editor.live.isGone(id) && editor.scene.element(id)?.type === TEXT)
      .map((id) => {
        const text = editor.scene.element(id)!.data["text"] as {
          delta: { insert: string; attributes?: Record<string, unknown> }[];
        };
        return text.delta;
      });
  }, TEXT);
  expect(texts).toEqual([
    [
      { insert: "Hello " },
      { insert: "world", attributes: { bold: true } },
      { insert: "\n" },
    ],
  ]);
  await report.getByRole("button").click();
  await expect(report).toBeHidden();
});
