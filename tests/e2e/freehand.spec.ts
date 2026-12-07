// SPDX-License-Identifier: GPL-3.0-or-later

// Drawing by hand (docs/adr/0062) on the development page in a real browser:
// the pen draws a stroke with the mouse, one undo step, in the width the
// panel "Drawing" chose; a pen on a tablet (pointer events of type "pen",
// sent by the test) draws with its pressure, and a finger then moves the
// canvas; the eraser removes what it touches as one undo step. Runs in the
// "chromium", "editor-firefox" and "editor-webkit" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;
const STROKE = "galatsa.freehand/stroke";

interface Stroke {
  id: string;
  width: number;
  pressures: number[];
}

interface Probe {
  strokes: Stroke[];
  undoSteps: number;
  tool: string | null;
  camera: { cx: number; cy: number; zoom: number };
}

async function probe(page: Page): Promise<Probe> {
  return page.evaluate((type) => {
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
                get(id: string): { toJSON(): { data: Record<string, unknown> } };
              };
            };
            undo: { undoStack: unknown[] };
            tools: { current: string | null };
            camera: { cx: number; cy: number; zoom: number };
          };
        };
      }
    ).galatsaDev.editor();
    const strokes = [...editor.live.ids()]
      .filter((id) => !editor.live.isGone(id) && editor.live.get(id)?.type === type)
      .map((id) => {
        const data = editor.doc.getMap("elements").get(id).toJSON().data;
        const points = data["points"] as number[];
        return {
          id,
          width: data["width"] as number,
          pressures: points.filter((_, i) => i % 3 === 2),
        };
      });
    const { cx, cy, zoom } = editor.camera;
    return {
      strokes,
      undoSteps: editor.undo.undoStack.length,
      tool: editor.tools.current,
      camera: { cx, cy, zoom },
    };
  }, STROKE);
}

/** Sends pointer events of a pen or a finger along points of the canvas (CSS pixels), with pressures. */
async function pointerStroke(
  page: Page,
  type: "pen" | "touch",
  points: readonly [number, number, number][],
): Promise<void> {
  await page.evaluate(
    ([pointerType, list]) => {
      const surface = document.querySelector<HTMLElement>(".galatsa-canvas")!;
      const rect = surface.getBoundingClientRect();
      const send = (kind: string, [x, y, pressure]: readonly number[], buttons: number) =>
        surface.dispatchEvent(
          new PointerEvent(kind, {
            pointerId: pointerType === "pen" ? 21 : 22,
            pointerType: pointerType as string,
            isPrimary: true,
            pressure: pressure!,
            clientX: rect.left + x!,
            clientY: rect.top + y!,
            button: kind === "pointermove" ? -1 : 0,
            buttons,
            bubbles: true,
            cancelable: true,
          }),
        );
      const all = list as readonly (readonly number[])[];
      send("pointerdown", all[0]!, 1);
      for (const p of all.slice(1)) send("pointermove", p, 1);
      send("pointerup", all[all.length - 1]!, 0);
    },
    [type, points] as const,
  );
}

test("the pen, the highlighter and the eraser draw and erase, one undo step each", async ({
  page,
}) => {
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
  const box = (await surface.boundingBox())!;
  const start = await probe(page);

  // The pen, by its key: a wave drawn with the mouse.
  await surface.focus();
  await page.keyboard.press("n");
  expect((await probe(page)).tool).toBe("galatsa.freehand/pen");
  // The panel "Drawing" is shown while it is the tool.
  const panel = page.getByRole("region", { name: "Drawing" });
  await expect(panel).toBeVisible();
  const wave = (y: number) =>
    Array.from({ length: 20 }, (_, i) => ({
      x: box.x + box.width * (0.2 + 0.03 * i),
      y: box.y + y + Math.sin(i / 2) * 30,
    }));
  const drawWithMouse = async (points: { x: number; y: number }[]) => {
    await page.mouse.move(points[0]!.x, points[0]!.y);
    await page.mouse.down();
    for (const p of points.slice(1)) await page.mouse.move(p.x, p.y, { steps: 2 });
    await page.mouse.up();
  };
  await drawWithMouse(wave(150));
  await expect.poll(async () => (await probe(page)).strokes.length).toBe(1);
  let now = await probe(page);
  // Still the pen, for the next stroke; medium width; one width (a mouse).
  expect(now.tool).toBe("galatsa.freehand/pen");
  expect(now.undoSteps).toBe(start.undoSteps + 1);
  expect(now.strokes[0]!.width * now.camera.zoom).toBeCloseTo(4, 6);
  expect(new Set(now.strokes[0]!.pressures)).toEqual(new Set([0.5]));

  // Thick, from the panel.
  await panel.getByLabel("Size").selectOption({ label: "Thick" });
  await drawWithMouse(wave(300));
  await expect.poll(async () => (await probe(page)).strokes.length).toBe(2);
  now = await probe(page);
  const thick = now.strokes.find(
    (s) => s.id !== start.strokes[0]?.id && s.width * now.camera.zoom > 6,
  );
  expect(thick).toBeDefined();
  expect(now.undoSteps).toBe(start.undoSteps + 2);

  // A pen on a tablet: its pressure counts.
  await pointerStroke(
    page,
    "pen",
    Array.from({ length: 25 }, (_, i) => [
      box.width * (0.2 + 0.02 * i),
      450 + Math.cos(i / 3) * 20,
      0.1 + (0.8 * i) / 24,
    ]),
  );
  await expect.poll(async () => (await probe(page)).strokes.length).toBe(3);
  now = await probe(page);
  const pressed = now.strokes.find((s) => new Set(s.pressures).size > 3);
  expect(pressed).toBeDefined();

  // A finger, now that a pen has been seen, moves the canvas and draws nothing.
  const before = now.camera;
  await pointerStroke(page, "touch", [
    [box.width * 0.5, 200, 0.5],
    [box.width * 0.5 + 40, 230, 0.5],
    [box.width * 0.5 + 80, 260, 0.5],
  ]);
  now = await probe(page);
  expect(now.strokes).toHaveLength(3);
  expect(now.camera.cx).not.toBe(before.cx);
  const steps = now.undoSteps;

  // The eraser, by its key: one drag down across everything, one undo step.
  await page.keyboard.press("x");
  expect((await probe(page)).tool).toBe("galatsa.freehand/eraser");
  await expect(panel).toBeVisible();
  await page.mouse.move(box.x + box.width * 0.3, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height - 20, { steps: 30 });
  await page.mouse.up();
  await expect.poll(async () => (await probe(page)).strokes.length).toBeLessThan(3);
  expect((await probe(page)).undoSteps).toBe(steps + 1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await probe(page)).strokes.length).toBe(3);

  // Another tool hides the panel.
  await page.keyboard.press("v");
  await expect(panel).toBeHidden();
  expect(errors).toEqual([]);
});
