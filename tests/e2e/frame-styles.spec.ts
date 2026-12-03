// SPDX-License-Identifier: GPL-3.0-or-later

// Frame styles on the development page (docs/adr/0022): a frame drawn with
// the frame tool is invisible; its style, fill, outline width and clipping
// are changed from the properties panel with the keyboard, one undo step
// each, and undo takes them back. Runs in the "chromium" and
// "editor-firefox" projects (and "editor-webkit" where Playwright's WebKit
// runs). The pictures of the styles are in frame-styles-visual.spec.ts.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;
const FRAME = "core/frame";

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  selection: readonly string[];
  palette: readonly string[];
  services: {
    camera: { set(view: { space: null; cx: number; cy: number; zoom: number }): void };
    selection: { set(ids: readonly string[]): void };
  };
  live: {
    ids(): Iterable<string>;
    get(id: string): { type: string } | undefined;
    isGone(id: string): boolean;
    logicalParentOf(id: string): string | null;
  };
  undo: { undoStack: unknown[] };
  screen: { width: number; height: number };
  doc: unknown;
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

async function open(page: Page): Promise<{ x: number; y: number }> {
  await page.goto(URL);
  // After the page is opened again, a presentation edited a moment ago may
  // not have been closed in time, and the program offers to go on with it
  // ("Unsaved work"); a new one is fine here.
  const notNow = page.getByRole("button", { name: "Not now" });
  await expect
    .poll(
      async () =>
        (await notNow.isVisible()) ||
        (await page.evaluate(() =>
          Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
        )),
      { timeout: 90_000 },
    )
    .toBe(true);
  if (await notNow.isVisible()) await notNow.click();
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

async function frames(page: Page): Promise<string[]> {
  return page.evaluate((type) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return [...editor.live.ids()].filter(
      (id) => !editor.live.isGone(id) && editor.live.get(id)?.type === type,
    );
  }, FRAME);
}

/** A frame's data as stored. */
async function data(page: Page, id: string): Promise<Record<string, unknown>> {
  return page.evaluate((elementId) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const doc = editor.doc as {
      getMap(name: string): {
        get(id: string): { get(key: string): { toJSON(): unknown } } | undefined;
      };
    };
    return doc.getMap("elements").get(elementId)!.get("data").toJSON() as Record<
      string,
      unknown
    >;
  }, id);
}

async function steps(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.undo.undoStack.length,
  );
}

/** Draws a frame with the frame tool (F) from one point of the canvas to another. */
async function drawFrame(
  page: Page,
  origin: { x: number; y: number },
  from: [number, number],
  to: [number, number],
): Promise<string> {
  const before = await frames(page);
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("f");
  await page.mouse.move(origin.x + from[0], origin.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(origin.x + to[0], origin.y + to[1], { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await frames(page)).length).toBe(before.length + 1);
  return (await frames(page)).find((id) => !before.includes(id))!;
}

test("a frame's style, fill, outline and clipping from the properties panel, with the keyboard, one step each", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const frame = await drawFrame(page, origin, [120, 120], [440, 300]);
  expect(
    await page.evaluate(() => (window as unknown as Dev).galatsaDev.editor()!.selection),
  ).toEqual([frame]);
  const before = await data(page, frame);
  expect(before).toMatchObject({ style: "none", fill: null, clip: false });

  const panel = page.getByRole("complementary", { name: "Properties" });
  await expect(panel.getByRole("heading", { name: "Frame" })).toBeVisible();
  // An invisible frame: its style and clipping, but no fill or outline.
  await expect(panel.locator('[data-key="fill"]')).toHaveCount(0);
  await expect(panel.locator('[data-key="clip"]')).toHaveCount(1);
  const start = await steps(page);

  // The style, chosen in its list: one step, and the fill and outline appear.
  const style = panel.getByLabel("Style");
  await style.focus();
  await expect(style).toBeFocused();
  await style.selectOption({ label: "Ellipse" });
  await expect.poll(async () => (await data(page, frame))["style"]).toBe("ellipse");
  expect(await steps(page)).toBe(start + 1);
  await expect(panel.locator('[data-key="fill"]')).toHaveCount(1);
  await expect(panel.locator('[data-key="stroke"]')).toHaveCount(1);

  // The fill from the palette with the keyboard: Enter, two to the right, Enter.
  const palette = await page.evaluate(() => [
    ...(window as unknown as Dev).galatsaDev.editor()!.palette,
  ]);
  const swatch = panel.locator('[data-key="fill"] [data-galatsa-color-picker]');
  await swatch.focus();
  await page.keyboard.press("Enter");
  const picker = page.locator(".galatsa-color-panel");
  await expect(picker.locator('[data-palette="0"]')).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await data(page, frame))["fill"]).toBe(palette[2]);
  expect(await steps(page)).toBe(start + 2);
  await expect(picker).toHaveCount(0);

  // The outline's width, typed.
  const width = panel.getByLabel("Outline width");
  await width.fill("6");
  await width.press("Enter");
  await expect.poll(async () => (await data(page, frame))["strokeWidth"]).toBe(6);
  expect(await steps(page)).toBe(start + 3);

  // Clipping, with the space bar.
  const clip = panel.getByLabel("Hide what is outside the frame");
  await clip.focus();
  await page.keyboard.press("Space");
  await expect.poll(async () => (await data(page, frame))["clip"]).toBe(true);
  expect(await steps(page)).toBe(start + 4);

  // Undo takes each back, one at a time.
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await data(page, frame))["clip"]).toBe(false);
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(async () => (await data(page, frame))["strokeWidth"])
    .toBe(before["strokeWidth"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await data(page, frame))["fill"]).toBeNull();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await data(page, frame))["style"]).toBe("none");
  expect(await data(page, frame)).toEqual(before);
  expect(errors).toEqual([]);
});

test("the frame tool remembers the style chosen last, also after the page is opened again", async ({
  page,
}) => {
  const errors = collect(page);
  let origin = await open(page);
  const first = await drawFrame(page, origin, [120, 120], [440, 300]);
  expect((await data(page, first))["style"]).toBe("none");
  const panel = page.getByRole("complementary", { name: "Properties" });
  await panel.getByLabel("Style").selectOption({ label: "Corner brackets" });
  await expect.poll(async () => (await data(page, first))["style"]).toBe("brackets");

  // The next frame drawn has it.
  const second = await drawFrame(page, origin, [120, 360], [440, 520]);
  expect((await data(page, second))["style"]).toBe("brackets");
  await expect(panel.getByLabel("Style")).toHaveValue("3");

  // It is the user's, kept in the browser: the next presentation's frames have it too.
  expect(errors).toEqual([]);
  await page.reload();
  // What the page being left reports as its loads are cut off (WebKit: the
  // storage's worker "due to access control checks") is not the new page's.
  errors.length = 0;
  origin = await open(page);
  const third = await drawFrame(page, origin, [120, 120], [440, 300]);
  expect((await data(page, third))["style"]).toBe("brackets");
  expect(errors).toEqual([]);
});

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

async function parentOf(page: Page, id: string): Promise<string | null> {
  return page.evaluate(
    (elementId) =>
      (window as unknown as Dev).galatsaDev.editor()!.live.logicalParentOf(elementId),
    id,
  );
}

async function selection(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => [
    ...(window as unknown as Dev).galatsaDev.editor()!.selection,
  ]);
}

test("an ellipse is clicked and dropped into only inside its ellipse, its name still a handle", async ({
  page,
}) => {
  const errors = collect(page);
  const origin = await open(page);
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
  // A shape behind the frame's top left corner, the frame (a clipping
  // ellipse, 100..500 by 100..400), and a shape on the canvas beside it.
  const behind = await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: 104,
    y: 104,
    w: 30,
    h: 30,
  });
  const frame = await run(page, "galatsa.basics/frame", {
    rect: { x: 100, y: 100, w: 400, h: 300 },
    style: "ellipse",
  });
  await run(page, "galatsa.basics/set-frame", { ids: [frame], key: "clip", value: true });
  const moved = await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: 600,
    y: 400,
    w: 40,
    h: 40,
  });
  await page.evaluate(() =>
    (window as unknown as Dev).galatsaDev.editor()!.services.selection.set([]),
  );
  await page.locator(".galatsa-canvas").focus();

  // A click in the corner, outside the ellipse, takes what lies behind.
  const corner = at(112, 112);
  await page.mouse.click(corner.x, corner.y);
  await expect.poll(() => selection(page)).toEqual([behind]);
  // The name above the frame is still a handle.
  const name = at(115, 92);
  await page.mouse.click(name.x, name.y);
  await expect.poll(() => selection(page)).toEqual([frame]);

  // Dropped with its middle in the corner the ellipse clips away: it stays
  // on the canvas, where it can be seen.
  const drag = async (from: [number, number], to: [number, number]) => {
    const a = at(...from);
    const b = at(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
  };
  await drag([620, 420], [488, 388]);
  await expect.poll(() => selection(page)).toEqual([moved]);
  expect(await parentOf(page, moved)).toBeNull();
  // Dropped in the middle: into the frame.
  await drag([488, 388], [300, 250]);
  await expect.poll(() => parentOf(page, moved)).toBe(frame);
  expect(errors).toEqual([]);
});
