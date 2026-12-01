// SPDX-License-Identifier: GPL-3.0-or-later

// Editing the path on the canvas (docs/adr/0020), on the development page in
// a real browser with the mouse: "Edit path" in the path panel starts it, and
// its help, in the editor's message over the canvas, is dismissed; a
// path of four slides is made with four clicks on elements; one is put in
// between with a drag of the "+" on a line; one is pointed at another
// element with a drag of its mark; one is taken out of the path with a drag
// of its mark out onto empty canvas; each is one undo step, and Ctrl+Z takes
// the last back; Escape ends it. A right click on an element offers "Add to
// the path" and "Zoom here". Runs in the "chromium", "editor-firefox" and
// "editor-webkit" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;
const PATH_TOOL = "galatsa.routes/edit-path";

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  undo: { undoStack: readonly unknown[] };
  tools: { current: string | null };
  services: {
    camera: {
      set(view: { space: null; cx: number; cy: number; zoom: number }): void;
    };
    selection: { set(ids: readonly string[]): void };
  };
  screen: { width: number; height: number };
  doc: { getMap(name: string): { toJSON(): Record<string, unknown> } };
}

interface Dev {
  galatsaDev: { editor(): DevEditor | null };
}

test.use({ viewport: { width: 1400, height: 900 } });

/** Opens an empty document with root space one to one on the canvas, its origin at the top left. */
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

async function tool(page: Page): Promise<string | null> {
  return page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.tools.current,
  );
}

/**
 * What the slides of the first path follow, in playing order: the id of the
 * element, or the kind of the view.
 */
async function follows(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    type Marks = Record<string, { seen: Record<string, string> }>;
    const stops = editor.doc.getMap("stops").toJSON() as Record<
      string,
      { view: { kind: string; element?: string }; deleted: Marks }
    >;
    const routes = editor.doc.getMap("routes").toJSON() as Record<
      string,
      { order: string; entries: Record<string, { stop: string; order: string }> }
    >;
    const compare = (a: [string, { order: string }], b: [string, { order: string }]) =>
      a[1].order < b[1].order ? -1 : a[1].order > b[1].order ? 1 : a[0] < b[0] ? -1 : 1;
    const first = Object.entries(routes).sort(compare)[0];
    if (first === undefined) return [];
    return Object.entries(first[1].entries)
      .sort(compare)
      .map(([, entry]) => stops[entry.stop]!.view)
      .map((view) => view.element ?? view.kind);
  });
}

test("a path of four slides made with clicks, one put in between, one pointed elsewhere, one taken out", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const origin = await open(page);
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
  /**
   * The mouse is sent to a point on the page, whatever is there: the canvas
   * must be what is on top at a point on it before it is clicked or dragged
   * from, or the test would fail later and say less.
   */
  const expectCanvasAt = async (x: number, y: number) =>
    expect(
      await page.evaluate(
        ([px, py]) => {
          const top = document.elementFromPoint(px, py);
          if (top === null) return "nothing";
          if (top.closest(".galatsa-canvas") !== null) return "the canvas";
          return `${top.tagName.toLowerCase()}.${[...top.classList].join(".")}`;
        },
        [at(x, y).x, at(x, y).y] as const,
      ),
      `what is on top at (${x}, ${y}) on the canvas`,
    ).toBe("the canvas");
  let before: number;
  const rect = (x: number, y: number) =>
    run(page, "galatsa.shape/insert", { kind: "rect", x, y, w: 100, h: 80 });
  // Two rows of three, 100 x 80: the first row's centres at y = 100, the second's at 340.
  const a = await rect(40, 60);
  const b = await rect(260, 60);
  const c = await rect(480, 60);
  const d = await rect(40, 300);
  const e = await rect(260, 300);
  const f = await rect(480, 300);
  await page.evaluate(() =>
    (window as unknown as Dev).galatsaDev.editor()!.services.selection.set([]),
  );

  const panel = page.getByRole("region", { name: "Paths" });
  await panel.getByRole("button", { name: "Edit path" }).click();
  await expect.poll(() => tool(page)).toBe(PATH_TOOL);
  await expect(panel.getByRole("button", { name: "Done" })).toBeVisible();

  // How it works, the first time, in the editor's message over the top of
  // the canvas, until dismissed. A user reads it and dismisses it; the clicks
  // and drags below must not land on it. How far down it reaches depends on
  // the system's font: with the one on GitHub's runners, WebKit wraps it
  // onto four lines, over the top of the first row of rectangles.
  const hint = page.getByRole("alert");
  await expect(hint).toContainText("Click a frame or an element");
  before = await steps(page);
  await hint.getByRole("button", { name: "Dismiss the message" }).click();
  await expect(hint).toHaveCount(0);
  expect(await steps(page)).toBe(before);

  // Four clicks, four slides, one step each.
  for (const [x, y] of [
    [90, 100],
    [310, 100],
    [530, 100],
    [90, 340],
  ] as const) {
    await expectCanvasAt(x, y);
    await page.mouse.click(at(x, y).x, at(x, y).y);
    await expect.poll(() => steps(page)).toBe(++before);
  }
  expect(await follows(page)).toEqual([a, b, c, d]);
  await expect(
    panel.getByRole("list", { name: "Slides in the path" }).getByRole("listitem"),
  ).toHaveCount(4);

  const dragFrom = async (
    from: { x: number; y: number },
    to: { x: number; y: number },
  ) => {
    await expectCanvasAt(from.x, from.y);
    await expectCanvasAt(to.x, to.y);
    await page.mouse.move(at(from.x, from.y).x, at(from.x, from.y).y);
    await page.mouse.down();
    await page.mouse.move(at(to.x, to.y).x, at(to.x, to.y).y, { steps: 10 });
    await page.mouse.up();
  };

  // The "+" in the middle of the line from the first to the second, dragged to e: in between.
  await dragFrom({ x: 200, y: 100 }, { x: 270, y: 310 });
  await expect.poll(() => steps(page)).toBe(++before);
  expect(await follows(page)).toEqual([a, e, b, c, d]);

  // The mark of b (third now) dragged to f: it follows f.
  await dragFrom({ x: 310, y: 100 }, { x: 490, y: 310 });
  await expect.poll(() => steps(page)).toBe(++before);
  expect(await follows(page)).toEqual([a, e, f, c, d]);

  // The mark of c dragged out onto empty canvas: out of the path.
  await dragFrom({ x: 530, y: 100 }, { x: 530, y: 220 });
  await expect.poll(() => steps(page)).toBe(before + 1);
  expect(await follows(page)).toEqual([a, e, f, d]);

  // Ctrl+Z takes that back, and only that.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => follows(page)).toEqual([a, e, f, c, d]);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect.poll(() => follows(page)).toEqual([a, e, f, d]);

  // "+ Add the visible area" puts what is seen last, one step.
  before = await steps(page);
  await panel.getByRole("button", { name: "Add the visible area" }).click();
  await expect.poll(() => steps(page)).toBe(before + 1);
  expect(await follows(page)).toEqual([a, e, f, d, "rect"]);
  // "Add overview", among the choices behind "More path options": after the
  // chosen slide, the one just added.
  before = await steps(page);
  await panel.getByRole("button", { name: "More path options" }).click();
  await panel.getByRole("button", { name: "Add overview" }).click();
  await expect.poll(() => steps(page)).toBe(before + 1);
  expect(await follows(page)).toEqual([a, e, f, d, "rect", "overview"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => follows(page)).toEqual([a, e, f, d, "rect"]);

  // Escape ends it: the selection tool again, the button no longer pressed.
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Escape");
  await expect.poll(() => tool(page)).toBe("galatsa.select/select");
  await expect(panel.getByRole("button", { name: "Edit path" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(panel.getByRole("button", { name: "Done" })).toHaveCount(0);

  // A right click on an element: Add to the path and Zoom here.
  await expectCanvasAt(310, 100);
  await page.mouse.click(at(310, 100).x, at(310, 100).y, { button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Zoom here" })).toBeEnabled();
  before = await steps(page);
  await page.getByRole("menuitem", { name: "Add to the path" }).click();
  await expect.poll(() => steps(page)).toBe(before + 1);
  // After the chosen slide, as from the toolbar over the selection.
  const now = await follows(page);
  expect(now).toHaveLength(6);
  expect(now.filter((id) => id === b)).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("New frames become slides, turned on in the path panel: a frame drawn is put last in the path, in the frame's undo step", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const origin = await open(page);
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
  const panel = page.getByRole("region", { name: "Paths" });
  await panel.getByRole("button", { name: "Slide from the visible area" }).click();
  await expect.poll(() => follows(page)).toEqual(["rect"]);
  // Off at first.
  await panel.getByRole("button", { name: "More path options" }).click();
  const check = panel.getByRole("checkbox", { name: "New frames become slides" });
  await expect(check).not.toBeChecked();
  await check.check();
  await page.keyboard.press("Escape");
  // A frame drawn with the frame tool (F).
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("f");
  const before = await steps(page);
  await page.mouse.move(at(200, 200).x, at(200, 200).y);
  await page.mouse.down();
  await page.mouse.move(at(400, 320).x, at(400, 320).y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => steps(page)).toBe(before + 1);
  const now = await follows(page);
  expect(now).toHaveLength(2);
  expect(now[1]).not.toBe("rect");
  await expect(page.getByText("Added to the path")).toBeVisible();
  // One undo takes the frame and its slide back.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => follows(page)).toEqual(["rect"]);
  // The setting is kept after the page is loaded again.
  await page.reload();
  // The presentation was edited a moment ago: the program may offer to go on
  // with it ("Unsaved work"); a new one is fine here.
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
  await page
    .getByRole("region", { name: "Paths" })
    .getByRole("button", { name: "More path options" })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Paths" })
      .getByRole("checkbox", { name: "New frames become slides" }),
  ).toBeChecked();
  expect(errors).toEqual([]);
});
