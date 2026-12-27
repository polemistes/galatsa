// SPDX-License-Identifier: GPL-3.0-or-later

// Small things around the selection, on the development page in a real
// browser with the mouse and the keyboard: a double click on empty canvas and
// on a frame's background starts a new text there; a click on a locked
// element shows a padlock that unlocks it; a right click on empty canvas
// opens the canvas's menu (a new frame there, a text, the visible area added
// to the path); and the toolbar over the selection, which never covers a
// handle, hides during a drag, is reached with Tab and runs its commands as
// one undo step each, and lets the wheel through to the canvas under it. Runs
// in the "chromium" and "editor-firefox" projects, and in "editor-webkit" where
// Playwright's WebKit runs.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;
const SHAPE = "galatsa.shape/shape";
const TEXT = "galatsa.text/text";
const FRAME = "core/frame";

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  selection: readonly string[];
  undo: { undoStack: readonly unknown[] };
  services: {
    camera: {
      set(view: { space: null; cx: number; cy: number; zoom: number }): void;
    };
    scene: {
      placement(
        id: string,
      ): { worldX: number; worldY: number; w: number; h: number } | null;
      visible(): readonly string[];
    };
    text: { current(): { id: string } | null };
  };
  live: {
    ids(): Iterable<string>;
    get(id: string): { type: string; locked?: boolean } | undefined;
    isGone(id: string): boolean;
    logicalParentOf(id: string): string | null;
  };
  screen: { width: number; height: number };
  doc: { getMap(name: string): { get(key: string): unknown } };
}

interface Dev {
  galatsaDev: { editor(): DevEditor | null };
}

/** Opens an empty document with root space one to one on the canvas. */
async function open(page: Page): Promise<{ x: number; y: number }> {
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

async function insertRect(page: Page, x: number, y: number, w: number, h: number) {
  return run(page, "galatsa.shape/insert", { kind: "rect", x, y, w, h });
}

/** Elements the user sees, of a type. */
async function ofType(page: Page, type: string): Promise<string[]> {
  return page.evaluate((only) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return [...editor.live.ids()].filter(
      (id) => !editor.live.isGone(id) && editor.live.get(id)?.type === only,
    );
  }, type);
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

async function locked(page: Page, id: string): Promise<boolean> {
  return page.evaluate(
    (elementId) =>
      (window as unknown as Dev).galatsaDev.editor()!.live.get(elementId)?.locked ===
      true,
    id,
  );
}

async function placed(page: Page, id: string) {
  return page.evaluate((elementId) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const p = editor.services.scene.placement(elementId)!;
    return { x: p.worldX, y: p.worldY, w: p.w, h: p.h };
  }, id);
}

async function parentOf(page: Page, id: string): Promise<string | null> {
  return page.evaluate(
    (elementId) =>
      (window as unknown as Dev).galatsaDev.editor()!.live.logicalParentOf(elementId),
    id,
  );
}

async function editing(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (window as unknown as Dev).galatsaDev.editor()!.services.text.current()?.id ?? null,
  );
}

function collect(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

test("a double click on empty canvas starts a text there, in a frame on its background", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });

  const before = await steps(page);
  await page.mouse.dblclick(at(200, 150).x, at(200, 150).y);
  await expect.poll(() => ofType(page, TEXT)).toHaveLength(1);
  const [first] = await ofType(page, TEXT);
  expect(await editing(page)).toBe(first);
  expect(await steps(page)).toBe(before + 1);
  expect((await placed(page, first!)).x).toBeCloseTo(200, 0);
  await page.keyboard.type("Hello");
  await page.keyboard.press("Escape");
  await expect.poll(() => editing(page)).toBeNull();
  expect(await parentOf(page, first!)).toBeNull();

  // On a frame's background, the text goes into the frame.
  const frame = await run(page, "galatsa.basics/frame", {
    rect: { x: 400, y: 300, w: 300, h: 200 },
    parent: null,
  });
  await page.mouse.click(at(100, 500).x, at(100, 500).y);
  await page.mouse.dblclick(at(500, 400).x, at(500, 400).y);
  await expect.poll(() => ofType(page, TEXT)).toHaveLength(2);
  const second = (await ofType(page, TEXT)).find((id) => id !== first)!;
  expect(await parentOf(page, second)).toBe(frame);
  // Left empty, it is taken back as if never made.
  await page.keyboard.press("Escape");
  await expect.poll(() => ofType(page, TEXT)).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("a click on a locked element shows a padlock that unlocks it", async ({ page }) => {
  const errors = collect(page);
  const origin = await open(page);
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
  const shape = await insertRect(page, 200, 200, 200, 100);
  await run(page, "galatsa.basics/lock", { ids: [shape] });
  expect(await locked(page, shape)).toBe(true);

  // Where the padlock stands: beyond the upper right corner, by its radius
  // (14) and a gap (6).
  const lock = at(400 + 20, 200 - 20);
  // Without a click on the element, there is no padlock there.
  await page.mouse.click(lock.x, lock.y);
  expect(await locked(page, shape)).toBe(true);
  await page.mouse.click(at(300, 250).x, at(300, 250).y);
  expect(await selection(page)).toEqual([]);
  const before = await steps(page);
  await page.mouse.click(lock.x, lock.y);
  await expect.poll(() => locked(page, shape)).toBe(false);
  expect(await selection(page)).toEqual([shape]);
  expect(await steps(page)).toBe(before + 1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => locked(page, shape)).toBe(true);
  expect(errors).toEqual([]);
});

test("a right click on empty canvas opens the canvas's menu", async ({ page }) => {
  const errors = collect(page);
  const origin = await open(page);
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
  const shape = await insertRect(page, 600, 100, 100, 100);
  expect(await selection(page)).toEqual([shape]);

  const rightClick = async (x: number, y: number) => {
    await page.mouse.click(at(x, y).x, at(x, y).y, { button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
  };
  await rightClick(150, 120);
  // The selection is cleared, as a click there does.
  expect(await selection(page)).toEqual([]);
  const items = await page.getByRole("menuitem").allTextContents();
  expect(items).toEqual([
    "Insert text",
    "Insert table",
    "Insert chart",
    "Insert from a file…",
    "Paste",
    "New frame here",
    "Add the visible area to the path",
    "Change the background…",
    "Select all",
  ]);

  // A new frame with its corner where the menu was opened: one undo step.
  let before = await steps(page);
  await page.getByRole("menuitem", { name: "New frame here" }).click();
  await expect.poll(() => ofType(page, FRAME)).toHaveLength(1);
  const [frame] = await ofType(page, FRAME);
  expect(await placed(page, frame!)).toMatchObject({ x: 150, y: 120 });
  expect(await steps(page)).toBe(before + 1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => ofType(page, FRAME)).toHaveLength(0);

  // A text there, being edited.
  await rightClick(150, 400);
  await page.getByRole("menuitem", { name: "Insert text" }).click();
  await expect.poll(() => ofType(page, TEXT)).toHaveLength(1);
  const [text] = await ofType(page, TEXT);
  expect(await editing(page)).toBe(text);
  await page.keyboard.type("Hi");
  await page.keyboard.press("Escape");
  await expect.poll(() => editing(page)).toBeNull();

  // The visible area as a new slide of the path: one undo step.
  await rightClick(150, 600);
  before = await steps(page);
  await page.getByRole("menuitem", { name: "Add the visible area to the path" }).click();
  await expect.poll(() => steps(page)).toBe(before + 1);
  await expect(page.getByRole("menu")).toBeHidden();

  // On the background of a frame that is not selected, the canvas's menu,
  // for a place in the frame: a text inserted there goes into the frame.
  const target = await run(page, "galatsa.basics/frame", {
    rect: { x: 400, y: 350, w: 300, h: 200 },
    parent: null,
  });
  await page.mouse.click(at(300, 60).x, at(300, 60).y);
  expect(await selection(page)).toEqual([]);
  await rightClick(450, 400);
  expect(await selection(page)).toEqual([]);
  await page.getByRole("menuitem", { name: "Insert text" }).click();
  await expect.poll(() => ofType(page, TEXT)).toHaveLength(2);
  const inFrame = (await ofType(page, TEXT)).find((id) => id !== text)!;
  expect(await parentOf(page, inFrame)).toBe(target);
  await page.keyboard.type("In the frame");
  await page.keyboard.press("Escape");
  await expect.poll(() => editing(page)).toBeNull();
  expect(errors).toEqual([]);
});

test("the toolbar over the selection keeps clear of the handles and runs its commands", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
  const back = await insertRect(page, 300, 300, 200, 100);
  const shape = await insertRect(page, 350, 320, 200, 100);
  await page.mouse.click(at(100, 600).x, at(100, 600).y);
  const bar = page.getByRole("toolbar", { name: "Selection tools" });
  await expect(bar).toHaveCount(0);

  await page.mouse.click(at(520, 400).x, at(520, 400).y);
  expect(await selection(page)).toEqual([shape]);
  await expect(bar).toBeVisible();
  // Above the rotation handle, which stands 24 px above the box, with its reach.
  const box = (await bar.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(at(0, 320 - 24 - 7).y);
  expect(box.x + box.width / 2).toBeCloseTo(at(450, 0).x, 0);

  // Hidden while the selection is dragged, back when it is let go.
  await page.mouse.move(at(520, 400).x, at(520, 400).y);
  await page.mouse.down();
  await page.mouse.move(at(540, 420).x, at(540, 420).y, { steps: 4 });
  await expect(bar).toHaveCount(0);
  await page.mouse.up();
  await expect(bar).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");

  // The colour: the shape's fill, from the program's picker (the palette's
  // red), one undo step.
  let before = await steps(page);
  await bar.locator('[data-id="color"]').click();
  await page.locator('.galatsa-color-panel [data-palette="6"]').click();
  await expect.poll(() => steps(page)).toBe(before + 1);
  await expect(page.locator(".galatsa-color-panel")).toHaveCount(0);

  // To the back, one step each.
  const order = () =>
    page.evaluate(
      ([a, b]) =>
        (window as unknown as Dev).galatsaDev
          .editor()!
          .services.scene.visible()
          .filter((id) => id === a || id === b),
      [back, shape] as const,
    );
  before = await steps(page);
  await bar.getByRole("button", { name: "Send to back" }).click();
  await expect.poll(order).toEqual([shape, back]);
  expect(await steps(page)).toBe(before + 1);

  // With the keyboard: Tab from the canvas reaches the toolbar, the arrow
  // keys move along it, and Escape gives the keyboard back to the canvas.
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Tab");
  await expect(bar.locator('[data-id="color"]')).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(bar.getByRole("button", { name: "Bring to front" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(order).toEqual([back, shape]);
  await page.keyboard.press("Escape");
  await expect(page.locator(".galatsa-canvas")).toBeFocused();

  // Lock, then delete another element, each one step.
  await bar.getByRole("button", { name: "Lock" }).click();
  await expect.poll(() => locked(page, shape)).toBe(true);
  await expect(bar).toHaveCount(0);
  await page.mouse.click(at(320, 310).x, at(320, 310).y);
  expect(await selection(page)).toEqual([back]);
  before = await steps(page);
  await bar.getByRole("button", { name: "Delete" }).click();
  await expect.poll(() => ofType(page, SHAPE)).toHaveLength(1);
  expect(await steps(page)).toBe(before + 1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => ofType(page, SHAPE)).toHaveLength(2);
  expect(errors).toEqual([]);
});

/** Where every handle of one selected element stands on the page, from its placement and the camera. */
async function handlesOnPage(
  page: Page,
  id: string,
): Promise<{ x: number; y: number }[]> {
  const canvas = (await page.locator(".galatsa-canvas").boundingBox())!;
  return page.evaluate(
    ([elementId, left, top]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      const p = editor.services.scene.placement(elementId)!;
      const camera = (
        editor as unknown as { camera: { cx: number; cy: number; zoom: number } }
      ).camera;
      const zoom = camera.zoom;
      const w = Math.max(p.w, 28 / zoom) / 2;
      const h = Math.max(p.h, 28 / zoom) / 2;
      const cx = p.worldX + p.w / 2;
      const cy = p.worldY + p.h / 2;
      const { width, height } = editor.screen;
      const local = [
        [-w, -h],
        [w, -h],
        [w, h],
        [-w, h],
        [0, -h],
        [w, 0],
        [0, h],
        [-w, 0],
        [0, -h - 24 / zoom],
      ];
      return local.map(([u, v]) => ({
        x: left + (cx + u! - camera.cx) * zoom + width / 2,
        y: top + (cy + v! - camera.cy) * zoom + height / 2,
      }));
    },
    [id, canvas.x, canvas.y] as const,
  );
}

test("the toolbar over the selection follows a change of the canvas's size; a colour gives the keyboard back", async ({
  page,
}) => {
  const errors = collect(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  const origin = await open(page);
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
  const shape = await insertRect(page, 400, 300, 200, 100);
  await page.mouse.click(at(500, 350).x, at(500, 350).y);
  const bar = page.getByRole("toolbar", { name: "Selection tools" });
  await expect(bar).toBeVisible();

  /** The toolbar stands inside the canvas and keeps every handle's reach (7 px) clear. */
  const clear = async (): Promise<void> => {
    const handles = await handlesOnPage(page, shape);
    const box = (await bar.boundingBox())!;
    const canvas = (await page.locator(".galatsa-canvas").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(canvas.x - 0.5);
    expect(box.x + box.width).toBeLessThanOrEqual(canvas.x + canvas.width + 0.5);
    for (const p of handles) {
      const apart =
        p.x + 7 <= box.x + 0.5 ||
        p.x - 7 >= box.x + box.width - 0.5 ||
        p.y + 7 <= box.y + 0.5 ||
        p.y - 7 >= box.y + box.height - 0.5;
      expect(apart, JSON.stringify({ p, box })).toBe(true);
    }
  };
  await clear();
  for (const [width, height] of [
    [1000, 600],
    [700, 900],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(async () => {
        try {
          await clear();
          return true;
        } catch {
          return false;
        }
      })
      .toBe(true);
  }

  // A colour chosen with the mouse: the canvas has the keyboard again, so
  // Delete deletes and Ctrl+Z takes it back.
  const before = await steps(page);
  await bar.locator('[data-id="color"]').click();
  await page.locator('.galatsa-color-panel [data-palette="3"]').click();
  await expect.poll(() => steps(page)).toBe(before + 1);
  await expect(page.locator(".galatsa-canvas")).toBeFocused();
  await page.keyboard.press("Delete");
  await expect.poll(() => ofType(page, SHAPE)).toHaveLength(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => ofType(page, SHAPE)).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("the wheel over the toolbar of the selection zooms the canvas, and never the page", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const shape = await insertRect(page, 400, 300, 200, 100);
  await page.mouse.click(origin.x + 500, origin.y + 350);
  const bar = page.getByRole("toolbar", { name: "Selection tools" });
  await expect(bar).toBeVisible();
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  /** How wide the shape is on the screen. */
  const width = async (): Promise<number> => {
    const xs = (await handlesOnPage(page, shape)).map(({ x }) => x);
    return Math.max(...xs) - Math.min(...xs);
  };
  for (const key of [null, "Control"] as const) {
    const box = (await bar.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const before = await width();
    if (key !== null) await page.keyboard.down(key);
    await page.mouse.wheel(0, -100);
    if (key !== null) await page.keyboard.up(key);
    await expect.poll(width).toBeGreaterThan(before * 1.05);
  }
  expect(await page.evaluate(() => window.devicePixelRatio)).toBe(ratio);
  expect(errors).toEqual([]);
});
