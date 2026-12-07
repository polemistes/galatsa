// SPDX-License-Identifier: GPL-3.0-or-later

// Colours and the canvas's background (docs/adr/0021), on the development
// page in a real browser with the mouse and the keyboard: the program's own
// colour picker with the palette first, gradients and the palette changed from
// it; the canvas's background from the canvas's menu, the same at a zoom of
// 2^-20 and 2^20, in the presentation and in the thumbnails; and images used
// as a background, which the
// pointer treats as empty canvas and the background dialog lists and detaches.
// Every change is one undo step. Runs in the "chromium" and "editor-firefox"
// projects, and in "editor-webkit" where Playwright's WebKit runs. The
// pictures of the gradients are in colors-visual.spec.ts.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;
const IMAGE = "galatsa.image/image";

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  selection: readonly string[];
  palette: readonly string[];
  background: unknown;
  camera: { cx: number; cy: number; zoom: number };
  undo: { undoStack: readonly unknown[] };
  services: {
    camera: {
      set(view: { space: null; cx: number; cy: number; zoom: number }): void;
      viewport(): { x: number; y: number; w: number; h: number };
    };
    selection: { set(ids: readonly string[]): void };
    scene: {
      placement(
        id: string,
      ): { worldX: number; worldY: number; w: number; h: number } | null;
    };
  };
  live: {
    ids(): Iterable<string>;
    get(id: string): { type: string } | undefined;
    isGone(id: string): boolean;
  };
  screen: { width: number; height: number };
  invalidate(): void;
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

/** Opens an empty document with root space one to one on the canvas. */
async function open(page: Page): Promise<{ x: number; y: number }> {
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
  const box = (await page.locator(".galatsa-canvas").boundingBox())!;
  await page.locator(".galatsa-canvas").focus();
  return { x: box.x, y: box.y };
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

async function selection(page: Page): Promise<string[]> {
  return page.evaluate(() => [
    ...(window as unknown as Dev).galatsaDev.editor()!.selection,
  ]);
}

async function ofType(page: Page, type: string): Promise<string[]> {
  return page.evaluate((only) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return [...editor.live.ids()].filter(
      (id) => !editor.live.isGone(id) && editor.live.get(id)?.type === only,
    );
  }, type);
}

/** A key of an element's data (as JSON), or of its `ext` slots. */
async function stored(
  page: Page,
  id: string,
  part: "data" | "ext",
  key: string,
): Promise<unknown> {
  return page.evaluate(
    ([elementId, where, name]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      const map = editor.doc.getMap("elements").get(elementId!)?.get(where!) as
        { get(key: string): unknown } | undefined;
      const value = map?.get(name!);
      return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    },
    [id, part, key] as const,
  );
}

async function background(page: Page): Promise<unknown> {
  return page.evaluate(() =>
    JSON.parse(
      JSON.stringify((window as unknown as Dev).galatsaDev.editor()!.background ?? null),
    ),
  );
}

/** After the next two frames: what was asked for is drawn. */
async function drawn(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}

/** The colour of a canvas at a point given as a share of its size. */
async function pixel(page: Page, selector: string, fx: number, fy: number) {
  await drawn(page);
  return page.evaluate(
    ([sel, x, y]) => {
      const canvas = document.querySelector<HTMLCanvasElement>(sel!)!;
      const d = canvas
        .getContext("2d")!
        .getImageData(
          Math.min(canvas.width - 1, Math.floor(canvas.width * x!)),
          Math.min(canvas.height - 1, Math.floor(canvas.height * y!)),
          1,
          1,
        ).data;
      return [d[0]!, d[1]!, d[2]!];
    },
    [selector, fx, fy] as const,
  );
}

/** The editor's canvas as a PNG. */
async function canvasPng(page: Page): Promise<Buffer> {
  await drawn(page);
  const data = await page.evaluate(() =>
    document
      .querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!
      .toDataURL("image/png")
      .replace(/^data:image\/png;base64,/, ""),
  );
  return Buffer.from(data, "base64");
}

const EDITOR_CANVAS = ".galatsa-canvas canvas";
const near = (a: number[], b: number[], within = 24): boolean =>
  a.every((v, i) => Math.abs(v - b[i]!) <= within);

async function pngBytes(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 200;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#0f766e";
    ctx.fillRect(0, 0, 320, 200);
    ctx.fillStyle = "#fde047";
    ctx.fillRect(40, 40, 120, 80);
    const blob = await new Promise<Blob>((done) =>
      canvas.toBlob((b) => done(b!), "image/png"),
    );
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  return Buffer.from(bytes);
}

test("the colour picker: the palette first, gradients, the keyboard, one step each", async ({
  page,
}) => {
  const errors = collect(page);
  await open(page);
  const shape = await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: 100,
    y: 100,
    w: 200,
    h: 120,
  });
  const panel = page.getByRole("complementary", { name: "Properties" });
  const swatch = panel.locator('[data-key="fill"] [data-galatsa-color-picker]');
  const picker = page.locator(".galatsa-color-panel");
  const palette = await page.evaluate(() => [
    ...(window as unknown as Dev).galatsaDev.editor()!.palette,
  ]);
  expect(palette).toHaveLength(8);

  // With the keyboard: Enter opens it on the palette, the arrow keys move
  // along it, Enter chooses (one step) and closes it, back on the swatch.
  await swatch.focus();
  await page.keyboard.press("Enter");
  await expect(picker).toBeVisible();
  await expect(picker.locator("[data-palette]")).toHaveCount(8);
  await expect(picker.locator('[data-palette="0"]')).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(picker.locator('[data-palette="2"]')).toBeFocused();
  let before = await steps(page);
  await page.keyboard.press("Enter");
  // A colour of the palette follows it (docs/adr/0059).
  await expect.poll(() => stored(page, shape, "data", "fill")).toBe("palette:2");
  expect(await steps(page)).toBe(before + 1);
  await expect(picker).toHaveCount(0);
  await expect(swatch).toBeFocused();

  // A straight gradient, then its angle: one step each.
  await page.keyboard.press("Enter");
  before = await steps(page);
  await picker.getByRole("radio", { name: "Straight gradient" }).check();
  await expect
    .poll(() => stored(page, shape, "data", "fill"))
    .toEqual({ kind: "linear", from: "palette:2", to: "#ffffff", angle: 180 });
  expect(await steps(page)).toBe(before + 1);
  await picker.locator("[data-angle]").fill("90");
  await picker.locator("[data-angle]").press("Enter");
  await expect
    .poll(() => stored(page, shape, "data", "fill"))
    .toMatchObject({ kind: "linear", angle: 90 });
  expect(await steps(page)).toBe(before + 2);

  // The other end, dragged in the square: previewed, then one step.
  await picker.locator('[data-stop="to"]').click();
  const square = (await picker.locator("[data-shade]").boundingBox())!;
  await page.mouse.move(square.x + 5, square.y + 5);
  await page.mouse.down();
  await page.mouse.move(square.x + square.width - 5, square.y + 10, { steps: 6 });
  await page.mouse.move(square.x + square.width - 5, square.y + square.height / 2, {
    steps: 6,
  });
  expect(await steps(page)).toBe(before + 2);
  await page.mouse.up();
  await expect.poll(() => steps(page)).toBe(before + 3);
  const fill = (await stored(page, shape, "data", "fill")) as { to: string };
  expect(fill.to).not.toBe("#ffffff");
  // A colour code.
  await picker.locator("[data-code]").fill("#112233");
  await picker.locator("[data-code]").press("Enter");
  await expect
    .poll(() => stored(page, shape, "data", "fill"))
    .toMatchObject({ to: "#112233" });
  expect(await steps(page)).toBe(before + 4);
  // The swatch says what it shows.
  await expect(swatch).toHaveAttribute(
    "aria-label",
    `Fill: straight gradient from palette colour 3 (${palette[2]}) to #112233, 90 degrees`,
  );

  // The hue slider moved away and back, and let go: a slider back where it
  // was sends no change; nothing is written, and the preview is dropped.
  await picker.locator("[data-hue]").evaluate((element) => {
    const slider = element as HTMLInputElement;
    const start = slider.value;
    for (const value of [String(Number(start) + 40), start]) {
      slider.value = value;
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    }
    slider.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  });
  expect(await steps(page)).toBe(before + 4);
  await expect
    .poll(() => stored(page, shape, "data", "fill"))
    .toMatchObject({ to: "#112233" });
  // A key on it: one step when it is let go.
  await picker.locator("[data-hue]").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => steps(page)).toBe(before + 5);
  // Dragged with the mouse to another hue: one step.
  const hue = (await picker.locator("[data-hue]").boundingBox())!;
  await page.mouse.move(hue.x + hue.width * 0.2, hue.y + hue.height / 2);
  await page.mouse.down();
  await page.mouse.move(hue.x + hue.width * 0.5, hue.y + hue.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => steps(page)).toBe(before + 6);
  await page.waitForTimeout(300);
  expect(await steps(page)).toBe(before + 6);
  // An emptied angle changes nothing.
  await picker.locator("[data-angle]").fill("");
  await picker.locator("[data-angle]").press("Enter");
  await picker.locator("[data-code]").focus();
  expect(await steps(page)).toBe(before + 6);
  await expect(picker.locator("[data-angle]")).toHaveValue("90");

  // Escape closes it, back on the swatch; undo takes the steps back one by one.
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(swatch).toBeFocused();
  await page.locator(".galatsa-canvas").focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press("ControlOrMeta+z");
  // A colour of the palette follows it (docs/adr/0059).
  await expect.poll(() => stored(page, shape, "data", "fill")).toBe("palette:2");

  // None, from the toolbar over the selection's picker.
  const bar = page.getByRole("toolbar", { name: "Selection tools" });
  await bar.locator('[data-id="color"]').click();
  before = await steps(page);
  await picker.locator("[data-none]").click();
  await expect.poll(() => stored(page, shape, "data", "fill")).toBe(null);
  expect(await steps(page)).toBe(before + 1);
  expect(errors).toEqual([]);
});

test("the palette is changed from the picker, and nothing coloured changes with it", async ({
  page,
}) => {
  const errors = collect(page);
  await open(page);
  const shape = await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: 100,
    y: 100,
    w: 100,
    h: 100,
  });
  const swatch = page
    .getByRole("complementary", { name: "Properties" })
    .locator('[data-key="fill"] [data-galatsa-color-picker]');
  const picker = page.locator(".galatsa-color-panel");
  await swatch.click();
  await picker.locator('[data-palette="3"]').click();
  const colour = await stored(page, shape, "data", "fill");
  await swatch.click();
  await picker.locator("[data-edit-palette]").click();
  await picker.locator('[data-palette="3"]').click();
  const before = await steps(page);
  await picker.locator("[data-code]").fill("#123456");
  await picker.locator("[data-code]").press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as Dev).galatsaDev.editor()!.palette[3]),
    )
    .toBe("#123456");
  expect(await steps(page)).toBe(before + 1);
  expect(await stored(page, shape, "data", "fill")).toBe(colour);
  await expect(picker.locator('[data-palette="3"]')).toHaveAttribute(
    "aria-label",
    /#123456/,
  );
  expect(errors).toEqual([]);
});

test("the canvas's background: from the canvas's menu, at every zoom, in the presentation and the thumbnails", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  // A slide of the visible area, whose thumbnail shows the background.
  await run(page, "galatsa.routes/add-stop-from-view");
  expect(near(await pixel(page, EDITOR_CANVAS, 0.02, 0.02), [255, 255, 255], 2)).toBe(
    true,
  );

  await page.mouse.click(origin.x + 300, origin.y + 300, { button: "right" });
  await page.getByRole("menuitem", { name: "Change the background…" }).click();
  const dialog = page.getByRole("dialog", { name: "Background" });
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-id="background-fill"]').click();
  const picker = page.locator(".galatsa-color-panel");
  const before = await steps(page);
  await picker.locator('[data-palette="0"]').click();
  await expect.poll(() => background(page)).toBe("palette:0");
  expect(await steps(page)).toBe(before + 1);
  await dialog.locator('[data-id="background-fill"]').click();
  await picker.getByRole("radio", { name: "Straight gradient" }).check();
  await expect
    .poll(() => background(page))
    .toEqual({ kind: "linear", from: "palette:0", to: "#ffffff", angle: 180 });
  expect(await steps(page)).toBe(before + 2);
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);

  // Downwards from dark to white, over the whole canvas.
  const top = await pixel(page, EDITOR_CANVAS, 0.5, 0.01);
  const bottom = await pixel(page, EDITOR_CANVAS, 0.5, 0.99);
  expect(near(top, [0x1e, 0x29, 0x3b], 12)).toBe(true);
  expect(near(bottom, [255, 255, 255], 12)).toBe(true);

  // The same at a zoom of 2^-20 and 2^20, wherever the camera is.
  const at = async (zoom: number, cx: number) => {
    await page.evaluate(
      ([z, x]) =>
        (window as unknown as Dev).galatsaDev
          .editor()!
          .services.camera.set({ space: null, cx: x!, cy: -x!, zoom: z! }),
      [zoom, cx] as const,
    );
    return canvasPng(page);
  };
  const far = await at(2 ** -20, 1e9);
  const close = await at(2 ** 20, -3e4);
  expect(far.equals(close)).toBe(true);

  // The thumbnail shows it, within a second or so.
  const thumbnail = async (fy: number) =>
    page.evaluate(async (y) => {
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
      const d = ctx.getImageData(
        Math.floor(canvas.width / 2),
        Math.floor((canvas.height - 1) * y),
        1,
        1,
      ).data;
      return [d[0]!, d[1]!, d[2]!];
    }, fy);
  await expect
    .poll(async () => near(await thumbnail(0), [0x1e, 0x29, 0x3b], 16), {
      timeout: 5000,
    })
    .toBe(true);

  // The presentation shows it, and so the canvas's background changes with undo.
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  await expect(page.locator(".galatsa-player")).toBeVisible();
  const stage = ".galatsa-player .gp-stage canvas";
  await expect
    .poll(async () => near(await pixel(page, stage, 0.5, 0.01), [0x1e, 0x29, 0x3b], 12))
    .toBe(true);
  expect(near(await pixel(page, stage, 0.5, 0.99), [255, 255, 255], 12)).toBe(true);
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
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => background(page)).toBe("palette:0");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => background(page)).toBe(null);
  expect(near(await pixel(page, EDITOR_CANVAS, 0.5, 0.01), [255, 255, 255], 2)).toBe(
    true,
  );
  expect(errors).toEqual([]);
});

test("images used as a background: empty canvas for the pointer, listed, detached and deleted in the dialog", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });

  // An image inserted from the canvas's menu at (300, 250).
  await page.mouse.click(at(300, 250).x, at(300, 250).y, { button: "right" });
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("menuitem", { name: "Insert from a file…" }).click(),
  ]);
  await chooser.setFiles({
    name: "backdrop.png",
    mimeType: "image/png",
    buffer: await pngBytes(page),
  });
  await expect.poll(() => ofType(page, IMAGE), { timeout: 30_000 }).toHaveLength(1);
  const [image] = await ofType(page, IMAGE);
  expect(await selection(page)).toEqual([image]);

  // "Use as background" in its menu: one step, and it is no longer selected.
  await page.mouse.click(at(300, 250).x, at(300, 250).y, { button: "right" });
  let before = await steps(page);
  await page.getByRole("menuitem", { name: "Use as background" }).click();
  await expect.poll(() => stored(page, image!, "ext", "core.background")).toBe(true);
  expect(await steps(page)).toBe(before + 1);
  expect(await selection(page)).toEqual([]);

  // A click selects nothing; a band selects nothing; select all selects nothing.
  await page.mouse.click(at(300, 250).x, at(300, 250).y);
  expect(await selection(page)).toEqual([]);
  await page.keyboard.down("Shift");
  await page.mouse.move(at(100, 100).x, at(100, 100).y);
  await page.mouse.down();
  await page.mouse.move(at(600, 500).x, at(600, 500).y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  expect(await selection(page)).toEqual([]);
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("ControlOrMeta+a");
  expect(await selection(page)).toEqual([]);

  // A drag on it moves the canvas, not the image: no step.
  const camera = () =>
    page.evaluate(() => {
      const c = (window as unknown as Dev).galatsaDev.editor()!.camera;
      return { cx: c.cx, cy: c.cy };
    });
  const place = () =>
    page.evaluate((id) => {
      const p = (window as unknown as Dev).galatsaDev
        .editor()!
        .services.scene.placement(id)!;
      return { x: p.worldX, y: p.worldY };
    }, image!);
  const where = await place();
  const was = await camera();
  before = await steps(page);
  await page.mouse.move(at(300, 250).x, at(300, 250).y);
  await page.mouse.down();
  await page.mouse.move(at(360, 280).x, at(360, 280).y, { steps: 6 });
  await page.mouse.up();
  const now = await camera();
  expect(now.cx).toBeCloseTo(was.cx - 60, 0);
  expect(now.cy).toBeCloseTo(was.cy - 30, 0);
  expect(await place()).toEqual(where);
  expect(await steps(page)).toBe(before);

  // A right click on it gives the canvas's menu.
  await page.mouse.click(at(360, 280).x, at(360, 280).y, { button: "right" });
  await expect(page.getByRole("menuitem", { name: "New frame here" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Use as background" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The dialog, from the toolbar, lists it; "Detach" is one step, and then a
  // click selects it.
  await page.locator('button[data-id="editor.canvas/change-background"]').click();
  const dialog = page.getByRole("dialog", { name: "Background" });
  await expect(dialog.locator("li")).toHaveCount(1);
  await expect(dialog.locator("li")).toContainText("backdrop.png");
  before = await steps(page);
  await dialog.getByRole("button", { name: "Detach from the background" }).click();
  await expect(dialog.locator("li")).toHaveCount(0);
  expect(await steps(page)).toBe(before + 1);
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.mouse.click(at(360, 280).x, at(360, 280).y);
  expect(await selection(page)).toEqual([image]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => stored(page, image!, "ext", "core.background")).toBe(true);

  // "Delete" in the dialog: one step, undone.
  await page.locator('button[data-id="editor.canvas/change-background"]').click();
  before = await steps(page);
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => ofType(page, IMAGE)).toHaveLength(0);
  expect(await steps(page)).toBe(before + 1);

  // "Choose an image…": it fills what is seen of the canvas, at the back.
  const [picked] = await Promise.all([
    page.waitForEvent("filechooser"),
    dialog.getByRole("button", { name: "Choose an image…" }).click(),
  ]);
  before = await steps(page);
  await picked.setFiles({
    name: "wall.png",
    mimeType: "image/png",
    buffer: await pngBytes(page),
  });
  await expect(dialog.locator("li")).toHaveCount(1, { timeout: 30_000 });
  await expect(dialog.locator("li")).toContainText("wall.png");
  expect(await steps(page)).toBe(before + 1);
  const [wall] = await ofType(page, IMAGE);
  const fits = await page.evaluate((id) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const p = editor.services.scene.placement(id)!;
    const v = editor.services.camera.viewport();
    return (
      p.worldX <= v.x + 1e-6 &&
      p.worldY <= v.y + 1e-6 &&
      p.worldX + p.w >= v.x + v.w - 1e-6 &&
      p.worldY + p.h >= v.y + v.h - 1e-6
    );
  }, wall!);
  expect(fits).toBe(true);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a band in a frame, and removing the frame, leave its background image unselected", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
  const behind = await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: 20,
    y: 20,
    w: 40,
    h: 40,
  });
  const frame = await run(page, "galatsa.basics/frame", {
    rect: { x: 0, y: 0, w: 400, h: 300 },
    parent: null,
  });
  const back = await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    parent: frame,
  });
  const front = await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: 300,
    y: 200,
    w: 50,
    h: 50,
    parent: frame,
  });
  // Marked as a background, as "Use as background" marks an image.
  await page.evaluate((id) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()! as unknown as {
      doc: {
        transact(f: () => void): void;
        getMap(n: string): {
          get(k: string): { get(k: string): { set(k: string, v: unknown): void } };
        };
      };
      services: { selection: { set(ids: string[]): void } };
    };
    editor.doc.transact(() =>
      editor.doc.getMap("elements").get(id).get("ext").set("core.background", true),
    );
    editor.services.selection.set([]);
  }, back);

  // Shift and a drag from the frame's background over everything in it.
  await page.keyboard.down("Shift");
  await page.mouse.move(at(150, 120).x, at(150, 120).y);
  await page.mouse.down();
  await page.mouse.move(at(395, 295).x, at(395, 295).y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  expect(await selection(page)).toEqual([front]);

  // In a locked frame, the dialog says why it cannot delete the background.
  await run(page, "galatsa.basics/rename", { id: frame, name: "Intro" });
  await run(page, "galatsa.basics/lock", { ids: [frame] });
  await page.locator('button[data-id="editor.canvas/change-background"]').click();
  const dialog = page.getByRole("dialog", { name: "Background" });
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(dialog.getByRole("status")).toContainText("“Intro” is locked");
  await dialog.getByRole("button", { name: "Close" }).click();
  await run(page, "galatsa.basics/unlock", { ids: [frame] });

  // Removing the frame selects what was in it but the background, which goes
  // to the back of the canvas, behind what lay behind the frame.
  await run(page, "galatsa.basics/remove-frame", { ids: [frame] });
  expect(await selection(page)).toEqual([front]);
  const order = await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()! as unknown as {
      live: { children(p: null): string[]; isGone(id: string): boolean };
    };
    return editor.live.children(null).filter((id) => !editor.live.isGone(id));
  });
  expect(order[0]).toBe(back);
  expect(order.indexOf(behind)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("gradients keep their colours at a zoom of 2^30, turned too", async ({ page }) => {
  const errors = collect(page);
  await open(page);
  const red = { r: 255, g: 0, b: 0 };
  const blue = { r: 0, g: 0, b: 255 };
  const mix = (t: number) => [
    Math.round(red.r + (blue.r - red.r) * t),
    Math.round(red.g + (blue.g - red.g) * t),
    Math.round(red.b + (blue.b - red.b) * t),
  ];
  // A 400 x 200 box centred on (300, 200); the point looked at is 100 units
  // from its centre along the box's own x axis.
  const cases = [
    {
      name: "round",
      fill: { kind: "radial", from: "#ff0000", to: "#0000ff" },
      rot: 0,
      at: { x: 400, y: 200 },
      // 100 of a radius of 200√2.
      expected: mix(100 / (200 * Math.SQRT2)),
    },
    {
      name: "round, turned",
      fill: { kind: "radial", from: "#ff0000", to: "#0000ff" },
      rot: Math.PI / 2,
      at: { x: 300, y: 300 },
      expected: mix(100 / (200 * Math.SQRT2)),
    },
    {
      name: "straight, turned",
      fill: { kind: "linear", from: "#ff0000", to: "#0000ff", angle: 90 },
      rot: Math.PI / 2,
      at: { x: 300, y: 300 },
      // Across the box from its left edge: 300 of 400.
      expected: mix(0.75),
    },
  ];
  for (const c of cases) {
    const id = await run(page, "galatsa.shape/insert", {
      kind: "rect",
      x: 100,
      y: 100,
      w: 400,
      h: 200,
      rot: c.rot,
      style: { fill: c.fill, stroke: null },
    });
    await page.evaluate(
      ([x, y]) => {
        const editor = (window as unknown as Dev).galatsaDev.editor()!;
        editor.services.selection.set([]);
        editor.services.camera.set({ space: null, cx: x!, cy: y!, zoom: 2 ** 30 });
      },
      [c.at.x, c.at.y] as const,
    );
    const seen = await pixel(page, EDITOR_CANVAS, 0.5, 0.5);
    expect(near(seen, c.expected, 8), `${c.name}: ${seen} for ${c.expected}`).toBe(true);
    await run(page, "galatsa.basics/delete", { ids: [id] });
  }
  expect(errors).toEqual([]);
});
