// SPDX-License-Identifier: GPL-3.0-or-later

// The curved arrow and the front line (docs/adr/0076) on the development
// page in a real browser, with the mouse and the keyboard. In quick mode, at
// 1280 pixels, where every button still stands in the toolbar: a curved arrow
// is dragged with its tool and bent with the handle in its middle, each one
// undo step. In advanced mode: a front line is drawn point by point, its teeth
// switched to the other side with one button, a point of it moved after a
// double click, and it is kept as a reusable and put in again. Runs in
// "chromium", "editor-firefox" and, where Playwright's WebKit can run,
// "editor-webkit".

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;
const SHAPE = "galatsa.shape/shape";

interface Shape {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  data: Record<string, unknown> & {
    nodes?: { closed: boolean; points: { x: number; y: number }[] }[];
  };
}

interface DevEditor {
  live: {
    ids(): Iterable<string>;
    get(id: string): { type: string } | undefined;
    isGone(id: string): boolean;
  };
  doc: { getMap(name: string): { get(id: string): { toJSON(): unknown } } };
  undo: { undoStack: unknown[] };
  tools: { current: string | null };
  run(command: string, args?: unknown): { ok: boolean };
  services: { camera: { set(view: unknown): void } };
  worldToScreen(p: { x: number; y: number }): { x: number; y: number };
}

/** What the page's editor holds now. */
const probe = (page: Page) =>
  page.evaluate((type) => {
    const editor = (
      window as unknown as { galatsaDev: { editor(): DevEditor } }
    ).galatsaDev.editor();
    const shapes = [...editor.live.ids()]
      .filter((id) => !editor.live.isGone(id) && editor.live.get(id)?.type === type)
      .map((id) => {
        const e = editor.doc.getMap("elements").get(id).toJSON() as {
          data: Shape["data"];
          pos: { x: number; y: number };
          size: { w: number; h: number };
        };
        return { id, data: e.data, ...e.pos, ...e.size } as Shape;
      });
    return {
      shapes,
      steps: editor.undo.undoStack.length,
      tool: editor.tools.current,
    };
  }, SHAPE);

async function open(page: Page, mode: string) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${URL}&mode=${mode}`);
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
  // One world unit per pixel, the origin in the middle.
  await page.evaluate(() =>
    (window as unknown as { galatsaDev: { editor(): DevEditor } }).galatsaDev
      .editor()
      .services.camera.set({ space: null, cx: 0, cy: 0, zoom: 1 }),
  );
  const surface = page.locator(".galatsa-canvas");
  await surface.focus();
  /**
   * A point of the canvas on the page. Asked each time: the panel beside the
   * canvas comes and goes with the selection, and the view's middle with it.
   */
  const at = async (x: number, y: number) => {
    const box = (await surface.boundingBox())!;
    const p = await page.evaluate(
      (q) =>
        (window as unknown as { galatsaDev: { editor(): DevEditor } }).galatsaDev
          .editor()
          .worldToScreen(q),
      { x, y },
    );
    return { x: Math.round(box.x + p.x), y: Math.round(box.y + p.y) };
  };
  const drag = async (from: [number, number], to: [number, number]) => {
    const a = await at(...from);
    const b = await at(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
  };
  const click = async (x: number, y: number) => {
    const p = await at(x, y);
    await page.mouse.click(p.x, p.y);
  };
  return { errors, surface, at, drag, click };
}

test("a curved arrow is dragged and bent in quick mode, with every button in the bar", async ({
  page,
}) => {
  const { errors, drag } = await open(page, "quick");
  await expect(page.locator('[data-id="galatsa.shape/sweep"]')).toBeVisible();
  await expect(page.locator('[data-id="galatsa.shape/front"]')).toHaveCount(0);
  await expect(page.locator('[data-id="editor/toolbar-more"]')).toHaveCount(0);

  await page.locator('[data-id="galatsa.shape/sweep"]').click();
  await drag([-200, 100], [100, 100]);
  await expect.poll(async () => (await probe(page)).shapes.length).toBe(1);
  const drawn = await probe(page);
  expect(drawn.steps).toBe(1);
  expect(drawn.tool).toBe("galatsa.select/select");
  const arrow = drawn.shapes[0]!;
  expect(arrow.data["kind"]).toBe("sweep");
  expect(arrow.data.nodes![0]!.points).toHaveLength(2);
  // A bow upwards, a fifth as high as it is long.
  expect(Math.abs(arrow.w - 300)).toBeLessThanOrEqual(2);
  expect(Math.abs(arrow.h - 60)).toBeLessThanOrEqual(2);
  expect(Math.abs(arrow.y - 40)).toBeLessThanOrEqual(2);

  // The handle in its middle, down past the ends: bent the other way.
  await page.waitForTimeout(600);
  await drag([-50, 40], [-50, 200]);
  await expect.poll(async () => (await probe(page)).steps).toBe(2);
  const bent = (await probe(page)).shapes[0]!;
  expect(Math.abs(bent.y - 100)).toBeLessThanOrEqual(2);
  expect(Math.abs(bent.h - 100)).toBeLessThanOrEqual(2);
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(async () => Math.abs((await probe(page)).shapes[0]!.h - 60))
    .toBeLessThanOrEqual(2);
  expect(errors).toEqual([]);
});

test("a front line is drawn point by point, its teeth switched, its points moved, and it is kept", async ({
  page,
}) => {
  const { errors, click, drag, at } = await open(page, "advanced");
  await page.keyboard.press("w");
  expect((await probe(page)).tool).toBe("galatsa.shape/front");
  await click(-250, 100);
  await click(-100, 0);
  await click(50, 100);
  await click(200, 0);
  expect((await probe(page)).shapes).toEqual([]);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await probe(page)).shapes.length).toBe(1);
  const drawn = await probe(page);
  expect(drawn.steps).toBe(1);
  expect(drawn.shapes[0]!.data).toMatchObject({ kind: "front", toothSide: 1 });
  expect(drawn.shapes[0]!.data.nodes![0]!.points).toHaveLength(4);

  // One button for the other side.
  await page.getByRole("button", { name: "Switch side" }).click();
  await expect
    .poll(async () => (await probe(page)).shapes[0]!.data["toothSide"])
    .toBe(-1);
  expect((await probe(page)).steps).toBe(2);

  // A double click on the line opens the point tool; its second point is dragged.
  const on = await at(-100, 0);
  await page.waitForTimeout(600);
  await page.mouse.dblclick(on.x, on.y);
  await expect.poll(async () => (await probe(page)).tool).toBe("galatsa.shape/points");
  await page.waitForTimeout(600);
  await drag([-100, 0], [-100, -80]);
  await expect.poll(async () => (await probe(page)).steps).toBe(3);
  const moved = (await probe(page)).shapes[0]!;
  expect(moved.data["kind"]).toBe("front");
  expect(moved.y).toBeLessThan(drawn.shapes[0]!.y - 70);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Kept as a reusable, and put in again: the same line.
  await page.evaluate((id) => {
    const editor = (
      window as unknown as {
        galatsaDev: {
          editor(): { services: { selection: { set(ids: string[]): void } } };
        };
      }
    ).galatsaDev.editor();
    editor.services.selection.set([id]);
  }, moved.id);
  const panel = page.locator("aside.reusables");
  await page.locator('[data-id="editor/reusables"]').click();
  await panel.locator('[data-id="reusable-name"]').fill("Front");
  await panel.locator('[data-action="keep"]').click();
  await expect(panel.locator('[data-id="reusables-status"]')).toContainText("Front");
  await panel.locator('li[data-reusable] [data-action="insert"]').click();
  await expect.poll(async () => (await probe(page)).shapes.length).toBe(2);
  const shapes = (await probe(page)).shapes;
  expect(shapes).toHaveLength(2);
  expect(shapes[1]!.data).toEqual(shapes[0]!.data);
  expect(errors).toEqual([]);
});
