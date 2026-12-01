// SPDX-License-Identifier: GPL-3.0-or-later

// Guides and snapping on the development page, with the mouse in a real
// browser (docs/adr/0025): a shape dragged near another snaps onto its edge,
// and a guide is drawn there while dragging; with Ctrl (Cmd on macOS) held it
// does not snap; turned off from the menu of empty canvas, it does not snap
// either, and the menu shows it checked or not. Runs in the "chromium",
// "editor-firefox" and, where Playwright's WebKit can run, "editor-webkit"
// projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty&mode=advanced`;

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  services: {
    camera: { set(view: { space: null; cx: number; cy: number; zoom: number }): void };
    scene: { placement(id: string): { worldX: number; worldY: number } | null };
    selection: { set(ids: readonly string[]): void };
  };
  screen: { width: number; height: number };
}

interface Dev {
  galatsaDev: { editor(): DevEditor | null };
}

/** Opens an empty document with root space one to one on the canvas; returns the canvas's corner. */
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

async function insertRect(page: Page, x: number, y: number, w: number, h: number) {
  return page.evaluate(
    ([px, py, pw, ph]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      const outcome = editor.run("galatsa.shape/insert", {
        kind: "rect",
        x: px,
        y: py,
        w: pw,
        h: ph,
      });
      if (!outcome.ok) throw new Error("insert refused");
      editor.services.selection.set([]);
      return outcome.value as string;
    },
    [x, y, w, h],
  );
}

async function corner(page: Page, id: string): Promise<{ x: number; y: number }> {
  return page.evaluate((elementId) => {
    const p = (window as unknown as Dev).galatsaDev
      .editor()!
      .services.scene.placement(elementId)!;
    return { x: p.worldX, y: p.worldY };
  }, id);
}

/**
 * How many pixels of the guides' colour (#e11d48, red) the canvases show in a
 * column of the canvas (CSS pixels from its left), between two heights.
 */
async function guidePixels(page: Page, x: number, top: number, bottom: number) {
  return page.evaluate(
    ([cx, y0, y1]) => {
      let found = 0;
      for (const canvas of document.querySelectorAll<HTMLCanvasElement>(
        ".galatsa-canvas canvas",
      )) {
        const ctx = canvas.getContext("2d");
        if (ctx === null) continue;
        const ratio = canvas.width / canvas.getBoundingClientRect().width;
        const px = Math.round((cx - 2) * ratio);
        const data = ctx.getImageData(
          px,
          Math.round(y0 * ratio),
          Math.round(4 * ratio),
          Math.round((y1 - y0) * ratio),
        ).data;
        // A line one pixel wide may fall on two pixels at half strength.
        for (let i = 0; i < data.length; i += 4) {
          const [r, g, b, a] = [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!];
          if (a > 100 && r - g > 60 && r - b > 40) found++;
        }
      }
      return found;
    },
    [x, top, bottom] as const,
  );
}

test("a dragged shape snaps to another's edge with a guide, not with Ctrl held, nor when turned off", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const origin = await open(page);
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
  /** Presses at `from`, moves to `to` in steps, and runs `during` before letting go. */
  const drag = async (
    from: [number, number],
    to: [number, number],
    during?: () => Promise<void>,
  ) => {
    const a = at(...from);
    const b = at(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 10 });
    await during?.();
    await page.mouse.up();
  };

  await insertRect(page, 100, 100, 100, 100);
  const b = await insertRect(page, 400, 300, 100, 100);

  // B's left edge from 400 to 204: 4 px right of A's right edge. It snaps
  // to 200, with a guide along x = 200 from A's top to B's bottom while it
  // is dragged (seen between them, where nothing else is drawn).
  await drag([450, 350], [254, 350], async () => {
    await expect.poll(() => guidePixels(page, 200, 210, 290)).toBeGreaterThan(40);
  });
  expect(await corner(page, b)).toEqual({ x: 200, y: 300 });
  // No guide is left once it is let go.
  await expect.poll(() => guidePixels(page, 200, 210, 290)).toBe(0);

  // With Ctrl (Cmd) held, 4 px off stays 4 px off.
  await page.keyboard.down("ControlOrMeta");
  await drag([250, 350], [254, 353]);
  await page.keyboard.up("ControlOrMeta");
  expect(await corner(page, b)).toEqual({ x: 204, y: 303 });

  // Turned off from the menu of empty canvas, where it shows checked.
  await page.mouse.click(at(700, 500).x, at(700, 500).y, { button: "right" });
  const entry = page.getByRole("menuitemcheckbox", { name: "Guides" });
  await expect(entry).toHaveAttribute("aria-checked", "true");
  await entry.click();
  // 1 px off A's right edge after the drag: it would snap if guides were on.
  await drag([254, 353], [251, 351]);
  expect(await corner(page, b)).toEqual({ x: 201, y: 301 });
  await page.mouse.click(at(700, 500).x, at(700, 500).y, { button: "right" });
  await expect(page.getByRole("menuitemcheckbox", { name: "Guides" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});
