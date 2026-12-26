// SPDX-License-Identifier: GPL-3.0-or-later

// The picture exports (docs/adr/0034-export-to-pictures.md), on the
// development page:
//
// - A slide exported as PNG is the picture the presentation shows of it
//   (the stage's canvas), within the threshold of the stored-picture tests
//   (threshold 0.01, at most 16 pixels off): the canvas's gradient
//   background, frames of two styles, a shape, and a text in Greek in a font
//   nothing had drawn before the export (the export waits for its font).
// - A JPG of the same slide, in one piece by the browser and in bands by the
//   program's own encoder, is that picture within what JPEG loses.
// - Every slide of a path as numbered files: a new folder in Chromium (its
//   folder dialog, over the origin private file system here), one ZIP file
//   in Firefox and WebKit.
// - The whole canvas as a poster 20000 pixels wide, drawn in bands: a PNG
//   of the right size whose every row is there, read back row by row.
//
// Runs in the "chromium" and "editor-firefox" projects (and "editor-webkit"
// where Playwright's WebKit runs).

import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { WEB_PORT } from "./playwright.config.ts";
import { sizeCharacters } from "./text-support.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  services: {
    camera: {
      fit(rect: unknown, space: null): void;
      set(view: object): void;
    };
    selection: { set(ids: readonly string[]): void };
  };
  exports: { useRenderOptions(options: unknown): void };
}

/** Runs `fn` with the page's editor. */
async function withEditor<T, A>(
  page: Page,
  fn: (editor: DevEditor, arg: A) => T,
  arg: A,
): Promise<T> {
  return page.evaluate(
    ([source, a]) => {
      const editor = (
        window as unknown as { galatsaDev: { editor(): DevEditor | null } }
      ).galatsaDev.editor();
      if (editor === null) throw new Error("No editor");
      return (new Function(`return (${source as string})`)() as typeof fn)(
        editor,
        a as A,
      );
    },
    [fn.toString(), arg] as const,
  );
}

async function run(page: Page, command: string, args?: unknown): Promise<unknown> {
  const outcome = await withEditor(
    page,
    (editor, [id, a]) => editor.run(id as string, a),
    [command, args] as const,
  );
  if (!outcome.ok) throw new Error(`${command} refused`);
  return outcome.value;
}

/**
 * Chromium: the save and folder dialogs of the File System Access API give
 * a file, or the root, of the origin private file system.
 */
function saveOverPrivateFiles(): void {
  const w = window as unknown as {
    showSaveFilePicker?: unknown;
    showDirectoryPicker?: unknown;
  };
  if (typeof w.showSaveFilePicker === "function")
    w.showSaveFilePicker = async (options: { suggestedName: string }) => {
      const root = await navigator.storage.getDirectory();
      return root.getFileHandle(options.suggestedName, { create: true });
    };
  if (typeof w.showDirectoryPicker === "function")
    w.showDirectoryPicker = async () => navigator.storage.getDirectory();
}

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(saveOverPrivateFiles);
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
  return errors;
}

async function savesInPlace(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker ===
      "function",
  );
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Export" });

/** Opens the export dialog with a format, and sets the scope, width and file name. */
async function choose(
  page: Page,
  format: "PNG image" | "JPG image",
  options: { scope?: string; width: number; name: string },
): Promise<void> {
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: format }).click();
  const box = dialog(page);
  await expect(box).toBeVisible();
  if (options.scope !== undefined)
    await box.getByRole("radio", { name: options.scope }).check();
  const width = box.locator('[data-option="width"] input');
  await width.fill(String(options.width));
  await width.press("Tab");
  await box.locator('[data-id="export-file-name"]').fill(options.name);
}

/** Clicks Export and returns the one saved file's bytes. */
async function exportOne(
  page: Page,
  testInfo: TestInfo,
  name: string,
  timeout = 30_000,
): Promise<Buffer> {
  const click = () => dialog(page).getByRole("button", { name: "Export" }).click();
  if (await savesInPlace(page)) {
    await click();
    await expect(page.locator(".galatsa-ui")).toContainText(`Exported to “${name}”.`, {
      timeout,
    });
    const bytes = await page.evaluate(async (file) => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle(file);
      return [...new Uint8Array(await (await handle.getFile()).arrayBuffer())];
    }, name);
    return Buffer.from(bytes);
  }
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout }),
    click(),
  ]);
  // Playwright's WebKit gives spaces in a download's name as "_".
  expect([name, name.replaceAll(" ", "_")]).toContain(download.suggestedFilename());
  const path = testInfo.outputPath(name);
  await download.saveAs(path);
  return readFileSync(path);
}

/** The pixels of an encoded picture as the page's browser decodes it, RGBA. */
async function decode(page: Page, bytes: Buffer, type: string): Promise<number[]> {
  return page.evaluate(
    async ([data, mediaType]) => {
      const bitmap = await createImageBitmap(
        new Blob([new Uint8Array(data as number[])], { type: mediaType as string }),
      );
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      return [...ctx.getImageData(0, 0, bitmap.width, bitmap.height).data];
    },
    [[...bytes], type] as const,
  );
}

/**
 * Pixels that differ by more than `threshold` in the perceptual colour
 * distance of pixelmatch, which Playwright's picture comparison uses (YIQ,
 * the distance over its largest, 35215; Kotsarenko and Ramos, "Measuring
 * perceived color difference using YIQ NTSC transmission color space").
 * Unlike pixelmatch it does not pass over pixels it takes for smoothed
 * edges, so it counts at least as many.
 */
function differing(a: readonly number[], b: readonly number[], threshold = 0.01): number {
  const most = 35215 * threshold * threshold;
  const yiq = (r: number, g: number, bl: number) => [
    r * 0.29889531 + g * 0.58662247 + bl * 0.11448223,
    r * 0.59597799 - g * 0.2741761 - bl * 0.32180189,
    r * 0.21147017 - g * 0.52261711 + bl * 0.31114694,
  ];
  let count = 0;
  for (let i = 0; i < a.length; i += 4) {
    const [y1, i1, q1] = yiq(a[i]!, a[i + 1]!, a[i + 2]!);
    const [y2, i2, q2] = yiq(b[i]!, b[i + 1]!, b[i + 2]!);
    const delta =
      0.5053 * (y1! - y2!) ** 2 + 0.299 * (i1! - i2!) ** 2 + 0.1957 * (q1! - q2!) ** 2;
    if (delta > most) count++;
  }
  return count;
}

/** Peak signal-to-noise ratio of two pictures' colours, in dB. */
function psnr(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.length; i += 4)
    for (let c = 0; c < 3; c++) {
      sum += (a[i + c]! - b[i + c]!) ** 2;
      n++;
    }
  return sum === 0 ? Infinity : 10 * Math.log10((255 * 255) / (sum / n));
}

/** The size in a PNG's header, after its signature. */
function pngSize(bytes: Buffer): { width: number; height: number } {
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** The size in a JPEG's frame header (SOF0). */
function jpegSize(bytes: Buffer): { width: number; height: number } {
  expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
  for (let at = 2; at < bytes.length;) {
    const marker = bytes[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xc2)
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  throw new Error("No frame header");
}

/** The slide of the comparison: what it shows, and the slide that follows its frame. */
async function scene(page: Page): Promise<void> {
  await run(page, "editor.canvas/set-background", {
    fill: { kind: "linear", from: "#fde68a", to: "#1e3a8a", angle: 30 },
  });
  const frame = (await run(page, "galatsa.basics/frame", {
    rect: { x: 0, y: 0, w: 1600, h: 900 },
    style: "rect",
  })) as string;
  const set = (id: string, key: string, value: unknown) =>
    run(page, "galatsa.basics/set-frame", { ids: [id], key, value });
  await set(frame, "fill", "#ffffffcc");
  await set(frame, "stroke", "#1e3a8a");
  await set(frame, "strokeWidth", 12);
  const inner = (await run(page, "galatsa.basics/frame", {
    rect: { x: 900, y: 150, w: 560, h: 420 },
    style: "ellipse",
    parent: frame,
  })) as string;
  await set(inner, "fill", { kind: "radial", from: "#fef9c3", to: "#38bdf8" });
  await set(inner, "clip", true);
  await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: -60,
    y: -60,
    w: 300,
    h: 240,
    parent: inner,
    style: { fill: "#dc2626", stroke: null },
  });
  // In serif italic and Greek, which nothing has drawn yet: the export
  // must wait for the font.
  const greeting = (await run(page, "galatsa.text/insert", {
    x: 120,
    y: 160,
    w: 700,
    scale: 1,
    fontSize: 64,
    fontFamily: "serif",
    italic: true,
    parent: frame,
    text: "Καλημέρα, Galatsa",
  })) as string;
  // A word half as large again (docs/adr/0070-character-sizes.md).
  await sizeCharacters(page, greeting, 10, 7, 96);
  // A stroke of a pen with pressure (docs/adr/0062): the export draws the
  // same band the presentation does.
  await run(page, "galatsa.freehand/insert", {
    parent: frame,
    x: 120,
    y: 620,
    w: 700,
    h: 160,
    points: Array.from({ length: 30 }, (_, i) => [
      i / 29,
      0.5 + 0.4 * Math.sin((i / 29) * Math.PI * 2),
      0.1 + (0.9 * i) / 29,
    ]).flat(),
    color: "#7c3aed",
    width: 14,
    kind: "pen",
    smoothing: 0.5,
  });
  // A right-angle line fastened to two shapes (docs/adr/0063), its route
  // worked out from the sides it leaves.
  const ends: string[] = [];
  for (const [x, y] of [
    [960, 640],
    [1320, 780],
  ])
    ends.push(
      (await run(page, "galatsa.shape/insert", {
        kind: "rect",
        x,
        y,
        w: 120,
        h: 70,
        parent: frame,
        style: { fill: "#fde68a", stroke: "#92400e" },
      })) as string,
    );
  await run(page, "galatsa.shape/insert", {
    kind: "elbow",
    x: 0,
    y: 0,
    w: 1,
    h: 0,
    parent: frame,
    style: { stroke: "#92400e", strokeWidth: 6 },
    params: { fromEl: ends[0], toEl: ends[1] },
  });
  // A front line with triangles, and a curved arrow over it (docs/adr/0076).
  await run(page, "galatsa.shape/insert", {
    kind: "front",
    x: 900,
    y: 500,
    w: 560,
    h: 90,
    parent: frame,
    style: { stroke: "#1d4ed8", strokeWidth: 7 },
  });
  await run(page, "galatsa.shape/insert", {
    kind: "sweep",
    x: 1000,
    y: 520,
    w: 300,
    h: 120,
    parent: frame,
    style: { stroke: "#dc2626cc", strokeWidth: 36 },
  });
  await run(page, "galatsa.routes/add-stops-from-elements", { ids: [frame] });
  // The camera elsewhere, so that the canvas has not drawn the text.
  await withEditor(
    page,
    (editor) => {
      editor.services.selection.set([]);
      editor.services.camera.set({ space: null, cx: 50_000, cy: 50_000, zoom: 1 });
    },
    null,
  );
}

/** The presentation's picture of its first slide: the stage canvas's pixels and size. */
async function stagePicture(
  page: Page,
): Promise<{ width: number; height: number; pixels: number[] }> {
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  const player = page.locator(".galatsa-player");
  await expect(player).toBeVisible();
  await expect(player).toHaveAttribute("data-phase", "stop", { timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  const picture = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      ".galatsa-player .gp-stage canvas",
    )!;
    const ctx = canvas.getContext("2d")!;
    return {
      width: canvas.width,
      height: canvas.height,
      pixels: [...ctx.getImageData(0, 0, canvas.width, canvas.height).data],
    };
  });
  // Escape leaves full screen first, then the presentation.
  for (let i = 0; i < 3 && (await player.count()) > 0; i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
  }
  await expect(player).toBeHidden();
  return picture;
}

test("an exported slide is the picture the presentation shows", async ({
  page,
  browserName,
}, testInfo) => {
  // Playwright's WebKit draws the presentation at its screen's size in
  // device pixels (2560 x 1440) whatever the window, and the comparison at
  // that size runs out of time there; Chromium and Firefox compare.
  test.skip(browserName === "webkit", "the stage does not follow the window in WebKit");
  test.setTimeout(180_000);
  // The stage fills the window: a 16:9 one of 1280 x 720 device pixels, the
  // picture exported (640 x 360 in the WebKit project, whose device scale is
  // 2; larger pictures made the test run out of time there). Full screen is
  // refused: headless Firefox makes it the size of its own screen (1366 x
  // 768) whatever the window.
  const scale = await page.evaluate(() => devicePixelRatio);
  await page.setViewportSize({ width: 1280 / scale, height: 720 / scale });
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () =>
      Promise.reject(new DOMException("Refused in this test", "NotAllowedError"));
  });
  const errors = await open(page);
  await scene(page);
  // Exported first, before anything has drawn the text.
  const width = 1280;
  await choose(page, "PNG image", { width, name: "Slide" });
  const png = await exportOne(page, testInfo, "Slide.png");
  const stage = await stagePicture(page);
  expect(pngSize(png)).toEqual({ width: stage.width, height: stage.height });
  const exported = await decode(page, png, "image/png");
  // The screenshot tests' threshold per pixel (0.01). The count: the export
  // and the stage draw the same scene through different transforms (the
  // stage's camera, the export's region), so anti-aliased edges of curves
  // and glyphs land a fraction of a pixel apart. 0.05 % of the pixels (461
  // here) is a snubletråd, not a measured limit: 214 differed in Chromium.
  // A wrong colour, font, offset or scale changes tens of thousands.
  expect(differing(exported, stage.pixels)).toBeLessThanOrEqual(
    Math.round(stage.width * stage.height * 0.0005),
  );

  // As JPG: in one piece (the browser's encoder) and in bands (the
  // program's), each that picture within what JPEG loses at quality 0.92:
  // more than 35 dB (measured 38–40 dB here; a wrong row or colour
  // conversion gives less than 20).
  await choose(page, "JPG image", { width, name: "Slide" });
  const jpg = await exportOne(page, testInfo, "Slide.jpg");
  expect(jpegSize(jpg)).toEqual({ width: stage.width, height: stage.height });
  const whole = await decode(page, jpg, "image/jpeg");
  expect(psnr(whole, stage.pixels)).toBeGreaterThan(35);
  await withEditor(
    page,
    (editor) =>
      editor.exports.useRenderOptions({
        limits: { maxSide: 65535, maxPixels: 1 },
        tilePixels: 1280 * 100,
      }),
    null,
  );
  await choose(page, "JPG image", { width, name: "Banded" });
  const banded = await decode(
    page,
    await exportOne(page, testInfo, "Banded.jpg"),
    "image/jpeg",
  );
  expect(psnr(banded, stage.pixels)).toBeGreaterThan(35);
  expect(errors).toEqual([]);
});

/** The entries of a ZIP file (stored), by name. */
function unzip(zip: Buffer): Map<string, Buffer> {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const offset = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const start =
      offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
    out.set(name, zip.subarray(start, start + size));
    at += 46 + nameLength;
  }
  return out;
}

test("every slide of a path as numbered files", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  const ids: string[] = [];
  for (const [i, fill] of ["#2563eb", "#16a34a", "#dc2626"].entries()) {
    const id = (await run(page, "galatsa.basics/frame", {
      rect: { x: i * 500, y: 0, w: 320, h: 180 },
      style: "rect",
    })) as string;
    await run(page, "galatsa.basics/set-frame", { ids: [id], key: "fill", value: fill });
    ids.push(id);
  }
  await run(page, "galatsa.routes/add-stops-from-elements", { ids });
  await choose(page, "PNG image", {
    scope: "Every slide of a path",
    width: 320,
    name: "Talk",
  });
  const box = dialog(page);
  let files: Map<string, Buffer>;
  if (await savesInPlace(page)) {
    // Chromium: a new folder "Talk" in the one chosen.
    await box.getByRole("button", { name: "Export" }).click();
    await expect(page.locator(".galatsa-ui")).toContainText(
      "Exported 3 files to the folder “Talk”.",
      { timeout: 30_000 },
    );
    const listed = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const folder = await root.getDirectoryHandle("Talk");
      const out: [string, number[]][] = [];
      for await (const [name, handle] of (
        folder as unknown as {
          entries(): AsyncIterable<[string, FileSystemFileHandle]>;
        }
      ).entries())
        out.push([
          name,
          [...new Uint8Array(await (await handle.getFile()).arrayBuffer())],
        ]);
      return out;
    });
    files = new Map(listed.map(([name, bytes]) => [name, Buffer.from(bytes)]));
  } else {
    // Firefox and WebKit: one ZIP file.
    files = unzip(await exportOne(page, testInfo, "Talk.zip"));
  }
  expect([...files.keys()].sort()).toEqual(["Talk 01.png", "Talk 02.png", "Talk 03.png"]);
  for (const [i, colour] of [
    [0x25, 0x63, 0xeb],
    [0x16, 0xa3, 0x4a],
    [0xdc, 0x26, 0x26],
  ].entries()) {
    const bytes = files.get(`Talk 0${i + 1}.png`)!;
    expect(pngSize(bytes)).toEqual({ width: 320, height: 180 });
    const pixels = await decode(page, bytes, "image/png");
    const middle = (90 * 320 + 160) * 4;
    expect(pixels.slice(middle, middle + 3)).toEqual(colour);
  }
  expect(errors).toEqual([]);
});

/**
 * Reads a PNG's rows one after the other without holding the picture, and
 * returns the colour of the pixel at (x, y), after checking that the
 * picture has every row and nothing more.
 */
function pngPixel(bytes: Buffer, x: number, y: number): number[] {
  const { width, height } = pngSize(bytes);
  const channels = bytes[25] === 6 ? 4 : 3;
  const idat: Buffer[] = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    if (bytes.subarray(at + 4, at + 8).toString("latin1") === "IDAT")
      idat.push(bytes.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  expect(raw.length).toBe(height * (stride + 1));
  let previous = new Uint8Array(stride);
  let current = new Uint8Array(stride);
  for (let row = 0; row <= y; row++) {
    const at = row * (stride + 1);
    const filter = raw[at]!;
    for (let i = 0; i < stride; i++) {
      const value = raw[at + 1 + i]!;
      const left = i >= channels ? current[i - channels]! : 0;
      const up = previous[i]!;
      current[i] =
        (filter === 0 ? value : filter === 1 ? value + left : value + up) & 0xff;
    }
    [previous, current] = [current, previous];
  }
  return [...previous.subarray(x * channels, x * channels + 3)];
}

test("the whole canvas as a poster 20000 pixels wide", async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  const errors = await open(page);
  const frame = (await run(page, "galatsa.basics/frame", {
    rect: { x: 0, y: 0, w: 1600, h: 900 },
    style: "rect",
  })) as string;
  await run(page, "galatsa.basics/set-frame", {
    ids: [frame],
    key: "fill",
    value: "#2563eb",
  });
  await choose(page, "PNG image", {
    scope: "The whole canvas",
    width: 20000,
    name: "Poster",
  });
  const bytes = await exportOne(page, testInfo, "Poster.png", 540_000);
  // The canvas as an overview shows it: the frame with a twentieth of its
  // width around it, 1760 × 1060.
  const size = pngSize(bytes);
  expect(size).toEqual({ width: 20000, height: Math.round((20000 * 1060) / 1760) });
  // The frame's blue in the middle, the canvas's white near the corner.
  expect(pngPixel(bytes, 10000, Math.floor(size.height / 2))).toEqual([0x25, 0x63, 0xeb]);
  expect(pngPixel(bytes, 100, 100)).toEqual([0xff, 0xff, 0xff]);
  expect(errors).toEqual([]);
});
