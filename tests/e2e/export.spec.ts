// SPDX-License-Identifier: GPL-3.0-or-later

// Exporting on the development page (docs/adr/0031-export.md): the toolbar's
// export menu lists the PNG export, which is an extension of its own; its
// dialog offers one slide of the path, the slide in view, the width and a
// file name; Export writes a PNG of the slide as a screen of the
// presentation's format shows it, saved through the browser's save dialog
// (Chromium, over the origin private file system here) or as a download
// (Firefox, WebKit). The command search finds the export by its name. An
// export that is cancelled writes no file, and the dialog goes back to the
// choice. A picture drawn in bands of several tiles is the same as the one
// drawn in one piece, background gradient included. The dialog in Norwegian.
// Runs in the "chromium" and "editor-firefox" projects (and "editor-webkit"
// where Playwright's WebKit runs).

import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;

/** A frame named "Intro" at (100, 100), 320 x 180, filled, as a fragment the basics' paste takes. */
const FRAME_FRAGMENT = {
  elements: {
    frameIntro: {
      type: "core/frame",
      typeVersion: 1,
      parent: null,
      order: "a0",
      pos: { x: 100, y: 100, space: null },
      rebase: null,
      size: { w: 320, h: 180 },
      name: "Intro",
      locked: false,
      rev: {},
      deleted: {},
      dissolved: false,
      purged: false,
      refs: [],
      ext: {},
      data: { style: "rect", fill: "#2563eb", stroke: "#2563eb", strokeWidth: 0 },
    },
  },
  roots: ["frameIntro"],
  stops: {},
  routes: {},
  fallbackViews: {},
  assets: {},
};

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  services: { camera: { fit(rect: unknown, space: null): void } };
  exports: {
    useRenderOptions(options: unknown): void;
    state: { phase: string };
  };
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

/**
 * Chromium: the save dialog of the File System Access API gives a file of
 * the origin private file system, and counts how often it was asked for.
 */
function saveOverPrivateFiles(): void {
  const w = window as unknown as {
    showSaveFilePicker?: unknown;
    galatsaSaves?: number;
  };
  if (typeof w.showSaveFilePicker !== "function") return;
  w.galatsaSaves = 0;
  w.showSaveFilePicker = async (options: { suggestedName: string }) => {
    w.galatsaSaves = (w.galatsaSaves ?? 0) + 1;
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle(options.suggestedName, { create: true });
  };
}

async function open(page: Page, url = URL): Promise<void> {
  await page.addInitScript(saveOverPrivateFiles);
  await page.goto(url);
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
}

/** Pastes the frame and makes a slide that follows it, in a new path. */
async function frameWithSlide(page: Page): Promise<void> {
  const ok = await withEditor(
    page,
    (editor, fragment) => {
      const pasted = editor.run("galatsa.basics/paste", { fragment });
      if (!pasted.ok) return JSON.stringify(pasted);
      const ids = (pasted.value as { ids: string[] }).ids;
      const made = editor.run("galatsa.routes/add-stops-from-elements", { ids });
      return made.ok ? true : JSON.stringify(made);
    },
    FRAME_FRAGMENT,
  );
  expect(ok).toBe(true);
}

/** Whether the browser saves through the save dialog here (else by download). */
async function savesInPlace(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker ===
      "function",
  );
}

/** Clicks Export in the dialog and returns the saved file's bytes. */
async function exportFile(
  page: Page,
  testInfo: TestInfo,
  name: string,
  click: () => Promise<void>,
): Promise<Buffer> {
  if (await savesInPlace(page)) {
    await click();
    await expect(page.locator(".galatsa-ui")).toContainText(`Exported to “${name}”.`, {
      timeout: 30_000,
    });
    const bytes = await page.evaluate(async (file) => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle(file);
      return [...new Uint8Array(await (await handle.getFile()).arrayBuffer())];
    }, name);
    return Buffer.from(bytes);
  }
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    click(),
  ]);
  // Playwright's WebKit gives spaces in a download's name as "_" (seen in
  // GitHub); WebKitGTK, Firefox and Chromium keep them.
  expect([name, name.replaceAll(" ", "_")]).toContain(download.suggestedFilename());
  const path = testInfo.outputPath(name);
  await download.saveAs(path);
  return readFileSync(path);
}

/** Width and height from a PNG's header, after checking its signature. */
function pngSize(bytes: Buffer): { width: number; height: number } {
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(bytes.subarray(12, 16).toString("latin1")).toBe("IHDR");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** The pixels of a PNG as the page's browser decodes it, RGBA. */
async function decode(page: Page, bytes: Buffer): Promise<number[]> {
  return page.evaluate(
    async (data) => {
      const blob = new Blob([new Uint8Array(data)], { type: "image/png" });
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      return [...ctx.getImageData(0, 0, bitmap.width, bitmap.height).data];
    },
    [...bytes],
  );
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Export" });

test("a slide is exported as a PNG from the export menu", async ({ page }, testInfo) => {
  await open(page);
  await frameWithSlide(page);
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "The slide as PNG" }).click();
  const box = dialog(page);
  await expect(box).toBeVisible();
  await expect(box.getByRole("radio", { name: "One slide" })).toBeChecked();
  await expect(box.locator('[data-id="export-slide"] option:checked')).toHaveText(
    "1. Intro",
  );
  await expect(box.locator('[data-id="export-file-name"]')).toHaveValue(
    "Untitled presentation – 1 Intro.png",
  );
  const width = box.locator('[data-option="width"] input');
  await width.fill("640");
  await width.press("Tab");
  await box.locator('[data-id="export-file-name"]').fill("Intro slide");
  const bytes = await exportFile(page, testInfo, "Intro slide.png", () =>
    box.getByRole("button", { name: "Export" }).click(),
  );
  await expect(box).toBeHidden();
  // 16:9, the presentation's screen format.
  expect(pngSize(bytes)).toEqual({ width: 640, height: 360 });
  const pixels = await decode(page, bytes);
  // The frame fills the slide: its blue in the middle.
  const middle = (180 * 640 + 320) * 4;
  expect(pixels.slice(middle, middle + 3)).toEqual([0x25, 0x63, 0xeb]);
});

test("the command search finds the export, and Escape closes the dialog", async ({
  page,
}) => {
  await open(page);
  await frameWithSlide(page);
  await page.locator(".galatsa-canvas").click({ position: { x: 600, y: 500 } });
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.locator("dialog.galatsa-command-search");
  await expect(search).toBeVisible();
  await page.keyboard.type("png");
  const entry = search.getByRole("option", { name: /The slide as PNG/ });
  await expect(entry).toBeVisible();
  await expect(entry).toContainText("Export");
  await page.keyboard.press("Enter");
  const box = dialog(page);
  await expect(box).toBeVisible();
  await expect(box.locator('[data-id="export-format"]')).toHaveValue(
    "galatsa.export-png/slide",
  );
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
});

test("a cancelled export writes no file", async ({ page }) => {
  await open(page);
  await frameWithSlide(page);
  let downloads = 0;
  page.on("download", () => downloads++);
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "The slide as PNG" }).click();
  const box = dialog(page);
  // Large enough to be drawn in many bands, which takes a while.
  const width = box.locator('[data-option="width"] input');
  await width.fill("30000");
  await width.press("Tab");
  await box.getByRole("button", { name: "Export" }).click();
  await expect(box.getByRole("progressbar")).toBeVisible();
  await box.getByRole("button", { name: "Cancel" }).click();
  await expect(box.getByRole("button", { name: "Export" })).toBeVisible();
  await expect(box.getByRole("alert")).toHaveCount(0);
  // Nothing was saved: no save dialog, no download, nothing in the files.
  await page.waitForTimeout(1000);
  expect(downloads).toBe(0);
  const saves = await page.evaluate(
    () => (window as unknown as { galatsaSaves?: number }).galatsaSaves ?? 0,
  );
  expect(saves).toBe(0);
  if (await savesInPlace(page)) {
    const names = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const out: string[] = [];
      for await (const key of (
        root as unknown as { keys(): AsyncIterable<string> }
      ).keys())
        out.push(key);
      return out;
    });
    expect(names.filter((n) => n.endsWith(".png"))).toEqual([]);
  }
});

test("a picture drawn in bands of tiles is the one drawn in one piece", async ({
  page,
}, testInfo) => {
  await open(page);
  // A gradient background, which must span the whole picture, not each tile.
  const ok = await withEditor(
    page,
    (editor, fragment) => {
      const background = editor.run("editor.canvas/set-background", {
        fill: { kind: "linear", from: "#fde68a", to: "#1e3a8a", angle: 30 },
      });
      const pasted = editor.run("galatsa.basics/paste", { fragment });
      editor.services.camera.fit({ x: 0, y: 0, w: 600, h: 400 }, null);
      const slide = editor.run("galatsa.routes/add-stop-from-view");
      return background.ok && pasted.ok && slide.ok;
    },
    FRAME_FRAGMENT,
  );
  expect(ok).toBe(true);
  const exportOnce = async (name: string): Promise<number[]> => {
    await page.locator('[data-id="editor/export-menu"]').click();
    await page.getByRole("menuitem", { name: "The slide as PNG" }).click();
    const box = dialog(page);
    const width = box.locator('[data-option="width"] input');
    await width.fill("600");
    await width.press("Tab");
    await box.locator('[data-id="export-file-name"]').fill(name);
    const bytes = await exportFile(page, testInfo, `${name}.png`, () =>
      box.getByRole("button", { name: "Export" }).click(),
    );
    expect(pngSize(bytes)).toEqual({ width: 600, height: 338 });
    return decode(page, bytes);
  };
  const whole = await exportOnce("whole");
  // Bands of 40 rows, each of three tiles 200 pixels wide.
  await withEditor(
    page,
    (editor) =>
      editor.exports.useRenderOptions({
        limits: { maxSide: 65535, maxPixels: 1 },
        tilePixels: 600 * 40,
        tileSide: 200,
      }),
    null,
  );
  const tiled = await exportOnce("tiled");
  expect(tiled.length).toBe(whole.length);
  const width = 600;
  const height = 338;
  /** Pixels off by more than a rounding, in all and by row and column. */
  let differing = 0;
  const rows = new Array<number>(height).fill(0);
  const columns = new Array<number>(width).fill(0);
  for (let i = 0; i < whole.length; i += 4) {
    let most = 0;
    for (let c = 0; c < 3; c++)
      most = Math.max(most, Math.abs(whole[i + c]! - tiled[i + c]!));
    // Within a rounding: the browser's encoder and the program's may round
    // a gradient's last bit differently.
    if (most <= 2) continue;
    differing++;
    rows[Math.floor(i / 4 / width)]!++;
    columns[(i / 4) % width]!++;
  }
  // No seam where the tiles meet, in any engine: no row or column along a
  // tile's edge differs over a tenth of its length.
  const seams = [
    ...rows.filter((n, y) => (y % 40 === 0 || y % 40 === 39) && n > width / 10),
    ...columns.filter((n, x) => (x % 200 === 0 || x % 200 === 199) && n > height / 10),
  ];
  expect(seams).toEqual([]);
  // The same picture. (WebKit smooths edges differently on a small canvas;
  // tiles are drawn on a canvas of at least MIN_TILE_PIXELS for that,
  // docs/adr/0031-export.md.)
  expect(differing).toBe(0);
});

test("nothing deleted shows in the dialog or the file name", async ({ page }) => {
  await open(page);
  const ok = await withEditor(
    page,
    (editor, fragment) => {
      const secret = JSON.parse(JSON.stringify(fragment)) as typeof fragment;
      secret.elements.frameIntro.name = "Hemmelig plan";
      const pasted = editor.run("galatsa.basics/paste", { fragment: secret });
      if (!pasted.ok) return false;
      const ids = (pasted.value as { ids: string[] }).ids;
      const made = editor.run("galatsa.routes/add-stops-from-elements", { ids });
      // The frame deleted; its slide stays, showing where it was.
      const deleted = editor.run("galatsa.basics/delete", { ids });
      return made.ok && deleted.ok;
    },
    FRAME_FRAGMENT,
  );
  expect(ok).toBe(true);
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "The slide as PNG" }).click();
  const box = dialog(page);
  await expect(box).toBeVisible();
  await expect(box.locator('[data-id="export-slide"] option:checked')).toHaveText("1");
  await expect(box.locator('[data-id="export-file-name"]')).toHaveValue(
    "Untitled presentation – slide 1.png",
  );
  // The dialog's text, the lists' options included (their text content).
  await expect(box).not.toContainText("Hemmelig");
});

test("the export dialog in Norwegian", async ({ page }) => {
  await open(page, URL.replace("lang=en", "lang=nb"));
  await frameWithSlide(page);
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "Bildet som PNG" }).click();
  const box = page.getByRole("dialog", { name: "Eksporter" });
  await expect(box).toBeVisible();
  await expect(box.getByRole("radio", { name: "Ett bilde" })).toBeChecked();
  await expect(box.locator('[data-id="export-file-name"]')).toHaveValue(
    "Presentasjon uten navn – 1 Intro.png",
  );
  await expect(box.getByRole("button", { name: "Eksporter" })).toBeVisible();
  await box.getByRole("button", { name: "Lukk" }).click();
  await expect(box).toBeHidden();
});
