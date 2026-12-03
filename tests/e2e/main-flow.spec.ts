// SPDX-License-Identifier: GPL-3.0-or-later

// The main flow of the program, end to end, as a first visitor goes through
// it with the mouse and the keyboard: a text, a shape and an image from a
// file; a path of three slides, made in the path panel (one of the visible
// area, two of selected elements); saved as a file and opened again, with
// everything there, the image's bytes included; then presented: next,
// next, previous, a detour with the mouse and back with Backspace, and
// Escape back to the editor. The plan's acceptance flow for F1-18
// ("text, shape and image, a path of three slides, save, open, present"),
// in Chromium, Firefox and WebKit.
//
// shell.spec.ts goes through much of the same with more checks of the
// toolbar and the dialogs; this test keeps to the flow, so that it can run
// in every browser.
//
// Saving and opening: Chromium (and Edge) use the File System Access API,
// whose pickers the test answers with files of the origin private file
// system, as shell.spec.ts does. Firefox and WebKit have no such API: the
// file is downloaded and opened with the browser's file chooser, after the
// dialog that asks about the unsaved work (a download does not count as
// saved, docs/adr/0006 section 6). Runs in the "chromium", "editor-firefox"
// and "editor-webkit" projects; tests/e2e/webkitgtk/main_flow_check.py does
// the same in the system's WebKitGTK.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en`;

const TEXT = "galatsa.text/text";
const SHAPE = "galatsa.shape/shape";
const IMAGE = "galatsa.image/image";

/** The colours of the picture inserted from a file: its edge and its middle. */
const IMAGE_EDGE = "#0f766e";
const IMAGE_MIDDLE = "#fde047";

interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface View {
  space: string | null;
  cx: number;
  cy: number;
  zoom: number;
}

interface DevEditor {
  readonly doc: { getMap(name: string): { toJSON(): Record<string, unknown> } };
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    worldOrigin(id: string): { x: number; y: number };
  };
  readonly scene: {
    element(id: string): { type: string; data: Record<string, unknown> } | undefined;
  };
  readonly renderer: { screenBounds(id: string): ScreenRect | null };
  readonly selection: readonly string[];
  readonly textEdit: { id: string | null };
  readonly tools: { current: string | null };
  readonly presenting: {
    presentation: {
      picture(): { kind: "view"; view: View } | { kind: string };
    };
  } | null;
}

interface Dev {
  galatsaDev: {
    ready: Promise<{
      state: {
        document: { session: { getAsset(id: string): Promise<Uint8Array | undefined> } };
      };
    }>;
    editor(): DevEditor | null;
  };
  galatsaFlowDoc?: unknown;
}

/** What the document holds, as the user sees it. */
interface Contents {
  elements: { type: string; x: number; y: number; data: string }[];
  /** The slides of each live path, in order: the element each shows, or null for an area. */
  paths: (string | null)[][];
  /** Byte lengths of the images' assets in the open document's store. */
  imageBytes: number[];
}

async function contents(page: Page): Promise<Contents> {
  return page.evaluate(async () => {
    const dev = window as unknown as Dev;
    const editor = dev.galatsaDev.editor()!;
    const ids = [...editor.live.ids()].filter((id) => !editor.live.isGone(id));
    const elements = ids
      .map((id) => {
        const element = editor.scene.element(id)!;
        const at = editor.live.worldOrigin(id);
        return {
          type: element.type,
          x: Math.round(at.x),
          y: Math.round(at.y),
          data: JSON.stringify(element.data),
        };
      })
      .sort((a, b) => (a.type + a.data < b.type + b.data ? -1 : 1));
    const live = (record: unknown) =>
      Object.keys((record as { deleted?: object }).deleted ?? {}).length === 0;
    const stops = editor.doc.getMap("stops").toJSON() as Record<
      string,
      { view: { kind: string; element?: string } }
    >;
    const routes = Object.values(editor.doc.getMap("routes").toJSON()).filter(live) as {
      entries: Record<string, { stop: string; order: string }>;
    }[];
    const paths = routes.map((route) =>
      Object.values(route.entries)
        .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))
        .map(({ stop }) => {
          const view = stops[stop]!.view;
          return view.kind === "element"
            ? (editor.scene.element(view.element!)?.type ?? "?")
            : null;
        }),
    );
    const app = await dev.galatsaDev.ready;
    const imageBytes: number[] = [];
    for (const id of ids) {
      const element = editor.scene.element(id);
      if (element?.type !== "galatsa.image/image") continue;
      const bytes = await app.state.document.session.getAsset(
        String(element.data["asset"]),
      );
      imageBytes.push(bytes?.length ?? 0);
    }
    return { elements, paths, imageBytes };
  });
}

/** The ids of the live elements of a type. */
async function ofType(page: Page, type: string): Promise<string[]> {
  return page.evaluate((only) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return [...editor.live.ids()].filter(
      (id) => !editor.live.isGone(id) && editor.scene.element(id)?.type === only,
    );
  }, type);
}

/** A PNG drawn in the page: teal with a yellow middle. */
async function pngBytes(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(
    async ([edge, middle]) => {
      const canvas = new OffscreenCanvas(320, 200);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = edge!;
      ctx.fillRect(0, 0, 320, 200);
      ctx.fillStyle = middle!;
      ctx.fillRect(100, 60, 120, 80);
      const blob = await canvas.convertToBlob({ type: "image/png" });
      return [...new Uint8Array(await blob.arrayBuffer())];
    },
    [IMAGE_EDGE, IMAGE_MIDDLE] as const,
  );
  return Buffer.from(bytes);
}

/**
 * Chromium: the save and open pickers of the File System Access API give
 * files of the origin private file system (as in shell.spec.ts).
 */
function pickersOverPrivateFiles(): void {
  const w = window as unknown as {
    showSaveFilePicker?: unknown;
    showOpenFilePicker?: unknown;
  };
  if (typeof w.showSaveFilePicker !== "function") return;
  let last: FileSystemFileHandle | null = null;
  w.showSaveFilePicker = async (options: { suggestedName: string }) => {
    const root = await navigator.storage.getDirectory();
    last = await root.getFileHandle(options.suggestedName, { create: true });
    return last;
  };
  w.showOpenFilePicker = async () => {
    if (last === null) throw new DOMException("Nothing saved", "AbortError");
    return [last];
  };
}

const player = (page: Page) => page.locator(".galatsa-player");

/** Waits until the presentation shows step `position` (0 is the first) at rest. */
async function atStop(page: Page, position: number): Promise<void> {
  await expect(player(page)).toHaveAttribute("data-position", String(position), {
    timeout: 15_000,
  });
  await expect(player(page)).toHaveAttribute("data-phase", "stop", { timeout: 15_000 });
}

/** The presentation's camera, at rest. */
async function camera(page: Page): Promise<View | null> {
  return page.evaluate(() => {
    const picture = (window as unknown as Dev).galatsaDev
      .editor()!
      .presenting!.presentation.picture();
    return picture.kind === "view" ? (picture as { view: View }).view : null;
  });
}

/** The colour in the middle of the stage, as drawn on its canvas. */
async function middle(page: Page): Promise<string> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      ".galatsa-player .gp-stage canvas",
    )!;
    const data = canvas
      .getContext("2d")!
      .getImageData(
        Math.floor(canvas.width / 2),
        Math.floor(canvas.height / 2),
        1,
        1,
      ).data;
    return `#${[data[0]!, data[1]!, data[2]!].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  });
}

async function fullscreen(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.fullscreenElement?.classList.contains("galatsa-player") ?? false,
  );
}

test("text, shape and image, a path of three slides, saved, opened and presented", async ({
  page,
  browserName,
}, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(pickersOverPrivateFiles);
  await page.goto(URL);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  await page.evaluate(() => document.fonts.ready);

  // A first visit: an empty presentation.
  const toolbar = page.getByRole("toolbar", { name: "Toolbar" });
  await expect(toolbar).toBeVisible();
  expect((await contents(page)).elements).toEqual([]);
  const surface = page.locator(".galatsa-canvas");
  const box = (await surface.boundingBox())!;
  const at = (x: number, y: number) => ({ x: box.x + x, y: box.y + y });
  const button = (id: string) => toolbar.locator(`button[data-id="${id}"]`);
  const editing = () =>
    page.evaluate(() => (window as unknown as Dev).galatsaDev.editor()!.textEdit.id);

  // A text: the text tool, a click on the canvas, typing; Escape ends it.
  await button("galatsa.text/text").click();
  await page.mouse.click(at(120, 80).x, at(120, 80).y);
  await expect.poll(editing).not.toBeNull();
  await page.keyboard.type("Hello, Galatsa");
  await page.keyboard.press("Escape");
  await expect.poll(editing).toBeNull();
  await expect.poll(() => ofType(page, TEXT)).toHaveLength(1);

  // A rectangle, drawn with the mouse, at the bottom right, clear of the
  // image, which comes in the middle.
  await button("galatsa.shape/rect").click();
  await expect(button("galatsa.shape/rect")).toHaveAttribute("aria-pressed", "true");
  const from = at(box.width - 300, box.height - 200);
  const to = at(box.width - 80, box.height - 60);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => ofType(page, SHAPE)).toHaveLength(1);

  // An image from a file, through the toolbar's Insert menu and the file chooser.
  const png = await pngBytes(page);
  await button("editor/insert-menu").click();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.locator('[role="menu"] [data-id="editor/insert-file"]').click(),
  ]);
  await chooser.setFiles({ name: "picture.png", mimeType: "image/png", buffer: png });
  await expect.poll(() => ofType(page, IMAGE), { timeout: 30_000 }).toHaveLength(1);
  const [shape] = await ofType(page, SHAPE);
  const [image] = await ofType(page, IMAGE);

  // A path of three slides in the path panel: the visible area first, then
  // the shape and the image, each picked with a click on the canvas.
  const panel = page.getByRole("region", { name: "Paths" });
  const slides = panel.getByRole("list", { name: "Slides in the path" });
  await panel.getByRole("button", { name: "Slide from the visible area" }).click();
  await expect(slides.getByRole("listitem")).toHaveCount(1);
  for (const [index, id] of [
    [2, shape!],
    [3, image!],
  ] as const) {
    const bounds = (await page.evaluate(
      (element) =>
        (window as unknown as Dev).galatsaDev.editor()!.renderer.screenBounds(element),
      id,
    ))!;
    await page.mouse.click(
      at(bounds.x + bounds.w / 2, bounds.y + bounds.h / 2).x,
      at(bounds.x + bounds.w / 2, bounds.y + bounds.h / 2).y,
    );
    await expect
      .poll(() =>
        page.evaluate(() => [
          ...(window as unknown as Dev).galatsaDev.editor()!.selection,
        ]),
      )
      .toEqual([id]);
    await panel.getByRole("button", { name: "More path options" }).click();
    await panel.getByRole("button", { name: "Slides from selected elements" }).click();
    await expect(slides.getByRole("listitem")).toHaveCount(index);
  }

  const before = await contents(page);
  expect(before.elements.map((e) => e.type).sort()).toEqual([IMAGE, SHAPE, TEXT]);
  expect(before.elements.find((e) => e.type === TEXT)!.data).toContain("Hello, Galatsa");
  expect(before.paths).toEqual([[null, SHAPE, IMAGE]]);
  expect(before.imageBytes).toHaveLength(1);
  expect(before.imageBytes[0]).toBeGreaterThan(0);

  // Save as a file, then open it again.
  await page.evaluate(() => {
    const dev = window as unknown as Dev;
    dev.galatsaFlowDoc = dev.galatsaDev.editor()!.doc;
  });
  if (browserName === "chromium") {
    await button("editor/save-file").click();
    await expect(page.locator(".galatsa-save-status")).toHaveText(/Saved/);
    await button("editor/open-file").click();
  } else {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      button("editor/save-file").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.galatsa$/);
    const path = testInfo.outputPath("saved.galatsa");
    await download.saveAs(path);
    await button("editor/open-file").click();
    const dialog = page.getByRole("dialog", { name: "Open another presentation?" });
    await expect(dialog).toBeVisible();
    const [picker] = await Promise.all([
      page.waitForEvent("filechooser"),
      dialog.getByRole("button", { name: "Open without saving" }).click(),
    ]);
    await picker.setFiles(path);
  }
  await page.waitForFunction(() => {
    const dev = window as unknown as Dev;
    const editor = dev.galatsaDev.editor();
    return editor !== null && editor.doc !== dev.galatsaFlowDoc;
  });
  await expect.poll(async () => (await contents(page)).elements.length).toBe(3);
  const after = await contents(page);
  expect(after.elements).toEqual(before.elements);
  expect(after.paths).toEqual(before.paths);
  expect(after.imageBytes).toEqual(before.imageBytes);
  await expect(slides.getByRole("listitem")).toHaveCount(3);
  // The rectangle's fill, a plain colour on a new shape.
  const { fill } = JSON.parse(after.elements.find((e) => e.type === SHAPE)!.data) as {
    fill: string;
  };
  expect(fill).toMatch(/^#[0-9a-f]{6}$/);

  // Present from the start, with the toolbar's button.
  await button("galatsa.routes/present").click();
  await expect(player(page)).toBeVisible();
  await atStop(page, 0);
  // Next, next: the shape, then the image, each in the middle of the stage.
  await page.keyboard.press("PageDown");
  await atStop(page, 1);
  expect(await middle(page)).toBe(fill);
  const shapeView = await camera(page);
  expect(shapeView).not.toBeNull();
  await page.keyboard.press("ArrowRight");
  await atStop(page, 2);
  expect(await middle(page)).toBe(IMAGE_MIDDLE);
  // Previous: back to the shape, with the same camera.
  await page.keyboard.press("PageUp");
  await atStop(page, 1);
  expect(await camera(page)).toEqual(shapeView);

  // A detour: a drag with the mouse pauses the path; Backspace goes back.
  const stage = (await player(page).boundingBox())!;
  const mid = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.mouse.move(mid.x + 120, mid.y + 60, { steps: 6 });
  await expect(player(page)).toHaveAttribute("data-phase", "roaming");
  await page.mouse.up();
  await expect.poll(() => camera(page)).not.toEqual(shapeView);
  await expect(player(page)).toHaveAttribute("data-position", "1");
  await page.keyboard.press("Backspace");
  await atStop(page, 1);
  expect(await camera(page)).toEqual(shapeView);
  // And on from there: the image.
  await page.keyboard.press("PageDown");
  await atStop(page, 2);

  // Escape ends it (in full screen, the first one leaves full screen); the
  // editor is back with the keys, and the presentation changed nothing.
  if (await fullscreen(page)) {
    await page.keyboard.press("Escape");
    await expect.poll(() => fullscreen(page)).toBe(false);
  }
  await page.keyboard.press("Escape");
  await expect(player(page)).toHaveCount(0);
  await expect(surface).toBeFocused();
  expect(await contents(page)).toEqual(after);
  expect(errors).toEqual([]);
});
