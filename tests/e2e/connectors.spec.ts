// SPDX-License-Identifier: GPL-3.0-or-later

// Lines fastened to elements (docs/adr/0063) on the development page in a
// real browser: an arrow drawn with the mouse from one shape to another is
// fastened to both; moving a shape with the mouse moves the arrow's end in
// the same undo step, so one Ctrl+Z takes back both; dragging the arrow's
// end handle off into empty canvas lets it go; dragging it onto a third
// shape fastens it there; with Ctrl held, it is not fastened. Runs in the
// "chromium", "editor-firefox" and "editor-webkit" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  services: {
    camera: { set(view: unknown): void };
    selection: { get(): readonly string[]; set(ids: readonly string[]): void };
  };
  scene: {
    element(
      id: string,
    ): { data: Record<string, unknown>; pos: { x: number; y: number } } | undefined;
  };
  undo: { undoStack: unknown[] };
  tools: { select(id: string): void; current: string | null };
}

type Dev = { galatsaDev: { editor(): DevEditor | null } };

async function run(page: Page, command: string, args?: unknown): Promise<unknown> {
  const result = await page.evaluate(
    ([command, args]) =>
      (window as unknown as Dev).galatsaDev.editor()!.run(command as string, args),
    [command, args] as const,
  );
  if (!result.ok) throw new Error(`${command} was refused`);
  return result.value;
}

async function lineData(page: Page, id: string) {
  return page.evaluate(
    (id) => (window as unknown as Dev).galatsaDev.editor()!.scene.element(id)!.data,
    id,
  );
}

test("an arrow fastened to two shapes follows them, and its ends are moved by their handles", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(URL);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  await page.evaluate(() =>
    (window as unknown as Dev).galatsaDev
      .editor()!
      .services.camera.set({ space: null, cx: 0, cy: 0, zoom: 1 }),
  );
  const shape = (x: number, y: number) =>
    run(page, "galatsa.shape/insert", {
      kind: "rect",
      x,
      y,
      w: 120,
      h: 80,
    }) as Promise<string>;
  const a = await shape(-400, -200);
  const b = await shape(150, -150);
  const c = await shape(-100, 150);
  // Points of the canvas (world units at zoom 1). Where they are on the
  // page is asked at each drag: the properties panel over the canvas comes
  // and goes with the selection, and the view's centre with it.
  const at = (x: number, y: number) => ({ x, y });
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const surface = (await page.locator(".galatsa-canvas").boundingBox())!;
    const origin = await page.evaluate(() =>
      (
        (window as unknown as Dev).galatsaDev.editor() as unknown as {
          worldToScreen(p: { x: number; y: number }): { x: number; y: number };
        }
      ).worldToScreen({ x: 0, y: 0 }),
    );
    const ox = surface.x + origin.x;
    const oy = surface.y + origin.y;
    // Away first and a moment later, so that a press where the last drag
    // ended is not a double click.
    await page.mouse.move(ox + from.x + 40, oy + from.y + 40);
    await page.waitForTimeout(600);
    await page.mouse.move(ox + from.x, oy + from.y);
    await page.mouse.down();
    await page.mouse.move(ox + (from.x + to.x) / 2, oy + (from.y + to.y) / 2, {
      steps: 4,
    });
    await page.mouse.move(ox + to.x, oy + to.y, { steps: 4 });
    await page.mouse.up();
  };

  // The arrow tool, by its key: from inside a to inside b.
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("a");
  await drag(at(-340, -160), at(210, -110));
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Dev).galatsaDev.editor()!.services.selection.get().length,
      ),
    )
    .toBe(1);
  const arrow = await page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.services.selection.get()[0]!,
  );
  expect(await lineData(page, arrow)).toMatchObject({
    kind: "arrow",
    fromEl: a,
    toEl: b,
  });

  // Move b with the mouse: the arrow follows, in the same undo step.
  await page.evaluate(() =>
    (window as unknown as Dev).galatsaDev.editor()!.services.selection.set([]),
  );
  const steps = await page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.undo.undoStack.length,
  );
  const bounds = (id: string) =>
    page.evaluate((id) => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as unknown as {
        services: {
          scene: { bounds(id: string): { x: number; y: number; w: number; h: number } };
        };
      };
      return editor.services.scene.bounds(id);
    }, id);
  const arrowBefore = await bounds(arrow);
  await drag(at(230, -100), at(230, 100));
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as Dev).galatsaDev.editor()!.undo.undoStack.length,
      ),
    )
    .toBe(steps + 1);
  const arrowAfter = await bounds(arrow);
  expect(arrowAfter.y + arrowAfter.h).toBeGreaterThan(
    arrowBefore.y + arrowBefore.h + 100,
  );
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await bounds(arrow)).h).toBeCloseTo(arrowBefore.h, 3);

  // Select the arrow and drag its end handle off into empty canvas: let go.
  await page.evaluate(
    (id) => (window as unknown as Dev).galatsaDev.editor()!.services.selection.set([id]),
    arrow,
  );
  const data = await lineData(page, arrow);
  expect(data["toEl"]).toBe(b);
  // The end stands at b's left side, at its middle.
  await drag(at(150, -110), at(250, 280));
  await expect.poll(async () => (await lineData(page, arrow))["toEl"]).toBeNull();
  // Onto c: fastened to c.
  await drag(at(250, 280), at(-40, 190));
  await expect.poll(async () => (await lineData(page, arrow))["toEl"]).toBe(c);
  // With Ctrl held, onto b: not fastened.
  const cEnd = await page.evaluate((id) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as unknown as {
      services: {
        scene: { bounds(id: string): { x: number; y: number; w: number; h: number } };
      };
    };
    return editor.services.scene.bounds(id);
  }, c);
  // The end is on c's top side, at its middle.
  const onC = { x: cEnd.x + cEnd.w / 2, y: cEnd.y };
  await page.keyboard.down("Control");
  await drag(at(onC.x, onC.y), at(210, -110));
  await page.keyboard.up("Control");
  await expect.poll(async () => (await lineData(page, arrow))["toEl"]).toBeNull();
  expect(errors).toEqual([]);
});
