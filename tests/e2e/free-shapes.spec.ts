// SPDX-License-Identifier: GPL-3.0-or-later

// Free shapes (docs/adr/0053) on the development page in a real browser,
// with the mouse and the keyboard, in advanced mode: the pen tool draws a
// shape point by point (a click for a corner, a drag for a curve, a click on
// the first point to close it) as one undo step; a double click on it opens
// the point tool, where a point is dragged (one step) and removed with
// Delete (one step), and Escape ends; a rectangle is made a free shape from
// the properties panel. Runs in "chromium", "editor-firefox" and, where
// Playwright's WebKit can run, "editor-webkit".

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en&mode=advanced`;
const SHAPE = "galatsa.shape/shape";

interface Shape {
  id: string;
  kind: unknown;
  nodes: {
    closed: boolean;
    points: { x: number; y: number; in?: unknown; out?: unknown }[];
  }[];
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What the page's editor holds now. */
async function probe(page: Page) {
  return page.evaluate((shapeType) => {
    const editor = (
      window as unknown as {
        galatsaDev: {
          editor(): {
            live: {
              ids(): Iterable<string>;
              get(id: string): { type: string } | undefined;
              isGone(id: string): boolean;
            };
            doc: {
              getMap(name: string): {
                get(id: string): {
                  toJSON(): {
                    data: Record<string, unknown>;
                    pos: { x: number; y: number };
                    size: { w: number; h: number };
                  };
                };
              };
            };
            undo: { undoStack: unknown[] };
            tools: { current: string | null };
            camera: { zoom: number; cx: number; cy: number };
          } | null;
        };
      }
    ).galatsaDev.editor();
    if (editor === null) throw new Error("No editor");
    const shapes = [...editor.live.ids()]
      .filter((id) => !editor.live.isGone(id) && editor.live.get(id)?.type === shapeType)
      .map((id) => {
        const e = editor.doc.getMap("elements").get(id).toJSON();
        return {
          id,
          kind: e.data["kind"],
          nodes: (e.data["nodes"] ?? []) as Shape["nodes"],
          x: e.pos.x,
          y: e.pos.y,
          w: e.size.w,
          h: e.size.h,
        };
      });
    return {
      shapes,
      undoSteps: editor.undo.undoStack.length,
      tool: editor.tools.current,
      zoom: editor.camera.zoom,
    };
  }, SHAPE);
}

async function open(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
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
  const surface = page.locator(".galatsa-canvas");
  await expect(surface).toBeVisible();
  const box = (await surface.boundingBox())!;
  // Whole page pixels: WebKit rounds mouse positions.
  const at = (fx: number, fy: number) => ({
    x: Math.round(box.x + box.width * fx),
    y: Math.round(box.y + box.height * fy),
  });
  return { errors, surface, at };
}

test("the pen draws a free shape, and the point tool edits its points", async ({
  page,
}) => {
  const { errors, surface, at } = await open(page);
  const start = await probe(page);
  await surface.focus();
  await page.keyboard.press("d");
  expect((await probe(page)).tool).toBe("galatsa.shape/pen");

  const a = at(0.3, 0.3);
  const b = at(0.5, 0.3);
  const c = at(0.4, 0.6);
  await page.mouse.click(a.x, a.y);
  // A drag puts a smooth point.
  await page.mouse.move(b.x, b.y);
  await page.mouse.down();
  await page.mouse.move(b.x + 40, b.y + 30, { steps: 6 });
  await page.mouse.up();
  await page.mouse.click(c.x, c.y);
  expect((await probe(page)).shapes).toEqual([]);
  // A click on the first point closes it.
  await page.mouse.click(a.x + 1, a.y + 1);
  await expect.poll(async () => (await probe(page)).shapes.length).toBe(1);
  const drawn = await probe(page);
  expect(drawn.undoSteps).toBe(start.undoSteps + 1);
  expect(drawn.tool).toBe("galatsa.select/select");
  const shape = drawn.shapes[0]!;
  expect(shape.kind).toBe("path");
  expect(shape.nodes).toHaveLength(1);
  expect(shape.nodes[0]!.closed).toBe(true);
  expect(shape.nodes[0]!.points).toHaveLength(3);
  expect(shape.nodes[0]!.points[1]!.out).toBeDefined();

  // A double click on the shape opens the point tool.
  const inside = at(0.4, 0.4);
  await page.mouse.dblclick(inside.x, inside.y);
  await expect.poll(async () => (await probe(page)).tool).toBe("galatsa.shape/points");

  // Drag the bottom point 30 pixels further down: one undo step.
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x, c.y + 30, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await probe(page)).undoSteps).toBe(start.undoSteps + 2);
  const moved = await probe(page);
  expect(Math.abs((moved.shapes[0]!.h - shape.h) * moved.zoom - 30)).toBeLessThanOrEqual(
    1,
  );

  // The point is picked: Delete removes it, one more step.
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await probe(page)).undoSteps).toBe(start.undoSteps + 3);
  expect((await probe(page)).shapes[0]!.nodes[0]!.points).toHaveLength(2);

  // Escape with nothing picked ends the tool; undo takes the steps back one by one.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await probe(page)).tool).toBe("galatsa.select/select");
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(async () => (await probe(page)).shapes[0]!.nodes[0]!.points.length)
    .toBe(3);

  expect(errors).toEqual([]);
});

test("a rectangle is made a free shape from the properties panel, keeping its place", async ({
  page,
}) => {
  const { errors, surface, at } = await open(page);
  await surface.focus();
  await page.keyboard.press("r");
  const from = at(0.3, 0.3);
  const to = at(0.45, 0.5);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await probe(page)).shapes.length).toBe(1);
  const before = (await probe(page)).shapes[0]!;
  await page.getByRole("button", { name: "Convert to free shape" }).click();
  await expect.poll(async () => (await probe(page)).shapes[0]!.kind).toBe("path");
  const after = (await probe(page)).shapes[0]!;
  expect(after.nodes[0]!.points).toHaveLength(4);
  for (const k of ["x", "y", "w", "h"] as const)
    expect(after[k]).toBeCloseTo(before[k], 6);
  expect(errors).toEqual([]);
});
