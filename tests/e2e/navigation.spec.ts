// SPDX-License-Identifier: GPL-3.0-or-later

// Navigation and the user's settings on the development page, in a real
// browser: the wheel zooms about the pointer without Ctrl and the point under
// it stays within a pixel; a drag on empty canvas, and on the background of a
// frame that is not selected, moves the canvas; Shift and a drag draw a band
// that selects; a finger held still and then dragged draws a band too. The
// setting "Navigation", from the settings dialog (reached with the keyboard)
// and from the switch at the canvas's corner: with "Trackpad" the wheel moves
// the canvas and Ctrl with the wheel zooms, with "Mouse" both zoom, in the
// editor and in a presentation. The settings are kept when the page is
// loaded again. Runs in the "chromium", "editor-firefox" and, where
// Playwright's WebKit runs, "editor-webkit" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?lang=en&scene=empty`;

interface View {
  space: string | null;
  cx: number;
  cy: number;
  zoom: number;
}

interface DevEditor {
  camera: View;
  selection: readonly string[];
  screen: { width: number; height: number };
  screenToWorld(point: { x: number; y: number }): { x: number; y: number };
  services: {
    selection: { set(ids: readonly string[]): void };
    camera: { set(view: View): void };
    scene: { placement(id: string): { worldX: number; worldY: number } | null };
  };
  presenting: {
    presentation: { picture(): { kind: string; view?: View } };
    stage: { screen: { width: number; height: number } };
  } | null;
}

type Dev = { galatsaDev: { editor(): DevEditor | null } };

async function waitForEditor(page: Page): Promise<void> {
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  await expect(page.locator(".galatsa-canvas")).toBeVisible();
}

/** Opens the page on an empty document, root space one to one with the canvas. */
async function open(page: Page): Promise<{ x: number; y: number }> {
  await page.goto(URL);
  await waitForEditor(page);
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const { width, height } = editor.screen;
    editor.services.camera.set({ space: null, cx: width / 2, cy: height / 2, zoom: 1 });
  });
  const box = (await page.locator(".galatsa-canvas").boundingBox())!;
  await page.locator(".galatsa-canvas").focus();
  return { x: box.x, y: box.y };
}

async function camera(page: Page): Promise<View> {
  return page.evaluate(() => ({
    ...(window as unknown as Dev).galatsaDev.editor()!.camera,
  }));
}

async function tool(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          galatsaDev: { editor(): { tools: { current: string | null } } };
        }
      ).galatsaDev.editor().tools.current,
  );
}

async function selection(page: Page): Promise<string[]> {
  return page.evaluate(() => [
    ...(window as unknown as Dev).galatsaDev.editor()!.selection,
  ]);
}

/** The root point under a point of the canvas (CSS pixels). */
async function under(
  page: Page,
  x: number,
  y: number,
): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ([sx, sy]) =>
      (window as unknown as Dev).galatsaDev.editor()!.screenToWorld({ x: sx!, y: sy! }),
    [x, y],
  );
}

async function placement(page: Page, id: string): Promise<{ x: number; y: number }> {
  return page.evaluate((elementId) => {
    const p = (window as unknown as Dev).galatsaDev
      .editor()!
      .services.scene.placement(elementId)!;
    return { x: p.worldX, y: p.worldY };
  }, id);
}

/** A drag with the mouse between two points of the canvas. */
async function drag(
  page: Page,
  origin: { x: number; y: number },
  from: [number, number],
  to: [number, number],
): Promise<void> {
  await page.mouse.move(origin.x + from[0], origin.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(origin.x + to[0], origin.y + to[1], { steps: 6 });
  await page.mouse.up();
}

/** A pointer event as a touch screen sends it, dispatched on the canvas. */
async function touch(
  page: Page,
  type: "pointerdown" | "pointermove" | "pointerup",
  x: number,
  y: number,
): Promise<void> {
  await page.evaluate(
    ([kind, cx, cy]) => {
      const surface = document.querySelector<HTMLElement>(".galatsa-canvas")!;
      const rect = surface.getBoundingClientRect();
      surface.dispatchEvent(
        new PointerEvent(kind as string, {
          pointerId: 11,
          pointerType: "touch",
          isPrimary: true,
          clientX: rect.left + (cx as number),
          clientY: rect.top + (cy as number),
          button: kind === "pointermove" ? -1 : 0,
          buttons: kind === "pointerup" ? 0 : 1,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    [type, x, y] as const,
  );
}

/** Draws a rectangle (R) or a frame (F) between two points of the canvas; returns its id. */
async function draw(
  page: Page,
  origin: { x: number; y: number },
  key: "r" | "f",
  from: [number, number],
  to: [number, number],
): Promise<string> {
  await page.keyboard.press(key);
  await drag(page, origin, from, to);
  await expect.poll(() => selection(page)).toHaveLength(1);
  const [id] = await selection(page);
  await page.keyboard.press("Escape");
  await expect.poll(() => selection(page)).toEqual([]);
  return id!;
}

function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

test("the wheel zooms, a drag moves the canvas, and Shift or a finger held still selects", async ({
  page,
  browserName,
}) => {
  const errors = errorsOf(page);
  const o = await open(page);
  const rect = await draw(page, o, "r", [200, 200], [300, 280]);
  const frame = await draw(page, o, "f", [500, 150], [800, 420]);
  // The tool after drawing is the selection tool.
  await page.keyboard.press("v");

  // The wheel without Ctrl zooms about the pointer; the point under it stays
  // within a pixel, in and out.
  const local = { x: 410, y: 330 };
  await page.mouse.move(o.x + local.x, o.y + local.y);
  const target = await under(page, local.x, local.y);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(3);
  let now = await under(page, local.x, local.y);
  const zoomed = (await camera(page)).zoom;
  expect(Math.hypot(now.x - target.x, now.y - target.y) * zoomed).toBeLessThan(1);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await camera(page)).zoom).toBeCloseTo(1, 6);
  now = await under(page, local.x, local.y);
  expect(Math.hypot(now.x - target.x, now.y - target.y)).toBeLessThan(1);
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const { width, height } = editor.screen;
    editor.services.camera.set({ space: null, cx: width / 2, cy: height / 2, zoom: 1 });
  });

  // A drag on empty canvas moves the canvas; the selection stays.
  await page.mouse.click(o.x + 250, o.y + 240);
  expect(await selection(page)).toEqual([rect]);
  const held = await under(page, 100, 450);
  await drag(page, o, [100, 450], [160, 480]);
  now = await under(page, 160, 480);
  expect(Math.hypot(now.x - held.x, now.y - held.y)).toBeLessThan(0.5);
  expect(await selection(page)).toEqual([rect]);

  // So does a drag on the background of a frame that is not selected; the
  // frame stays where it is.
  const frameAt = await placement(page, frame);
  const onFrame = await under(page, 700, 380);
  await drag(page, o, [700, 380], [660, 360]);
  now = await under(page, 660, 360);
  expect(Math.hypot(now.x - onFrame.x, now.y - onFrame.y)).toBeLessThan(0.5);
  expect(await placement(page, frame)).toEqual(frameAt);
  expect(await selection(page)).toEqual([rect]);

  // A click on empty canvas clears the selection.
  await page.mouse.click(o.x + 60, o.y + 60);
  expect(await selection(page)).toEqual([]);

  // Shift and a drag draw a band that selects what it touches; the canvas stays.
  const rectOnScreen = await page.evaluate(
    (id) =>
      (
        window as unknown as {
          galatsaDev: {
            editor(): {
              renderer: { screenBounds(id: string): { x: number; y: number } | null };
            };
          };
        }
      ).galatsaDev
        .editor()!
        .renderer.screenBounds(id)!,
    rect,
  );
  const before = await camera(page);
  await page.keyboard.down("Shift");
  await drag(
    page,
    o,
    [rectOnScreen.x - 30, rectOnScreen.y - 30],
    [rectOnScreen.x + 20, rectOnScreen.y + 20],
  );
  await page.keyboard.up("Shift");
  expect(await selection(page)).toEqual([rect]);
  expect(await camera(page)).toEqual(before);

  // A finger held still for half a second, then dragged, draws a band too.
  await page.mouse.click(o.x + 60, o.y + 60);
  expect(await selection(page)).toEqual([]);
  const fx = rectOnScreen.x - 30;
  const fy = rectOnScreen.y - 30;
  await touch(page, "pointerdown", fx, fy);
  await page.waitForTimeout(800);
  for (let i = 1; i <= 5; i++) await touch(page, "pointermove", fx + 10 * i, fy + 10 * i);
  await touch(page, "pointerup", fx + 50, fy + 50);
  expect(await selection(page)).toEqual([rect]);
  expect(await camera(page)).toEqual(before);
  // A finger that moves at once moves the canvas, and selects nothing.
  await page.mouse.click(o.x + 60, o.y + 60);
  await touch(page, "pointerdown", fx, fy);
  for (let i = 1; i <= 5; i++) await touch(page, "pointermove", fx + 10 * i, fy + 10 * i);
  await touch(page, "pointerup", fx + 50, fy + 50);
  expect(await selection(page)).toEqual([]);
  expect((await camera(page)).cx).not.toBe(before.cx);

  expect(errors, browserName).toEqual([]);
});

test("the setting Navigation: Trackpad scrolls with the wheel, Mouse zooms; kept after a reload", async ({
  page,
  browserName,
}) => {
  const errors = errorsOf(page);
  const o = await open(page);
  const point = { x: o.x + 400, y: o.y + 300 };

  // The settings dialog, with the keyboard: the gear opens it, the arrow
  // keys choose, Escape closes it and gives the focus back.
  const gear = page.getByRole("button", { name: "Settings" });
  await gear.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  const mouse = dialog.getByRole("radio", { name: /^Mouse/ });
  const trackpad = dialog.getByRole("radio", { name: /^Trackpad/ });
  await expect(mouse).toBeChecked();
  await mouse.focus();
  await page.keyboard.press("ArrowDown");
  await expect(trackpad).toBeChecked();
  await dialog.getByRole("radio", { name: "Always without motion" }).check();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(gear).toBeFocused();
  // The switch at the corner shows the choice.
  const corner = page.getByRole("toolbar", { name: "Zoom" });
  await expect(corner.getByRole("button", { name: "Trackpad" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Trackpad: the wheel moves the canvas, Ctrl with the wheel zooms.
  const trackpadChecks = async (): Promise<void> => {
    await page.mouse.move(point.x, point.y);
    const start = await camera(page);
    await page.mouse.wheel(20, 80);
    await expect.poll(async () => (await camera(page)).cy).toBeCloseTo(start.cy + 80, 3);
    expect((await camera(page)).cx).toBeCloseTo(start.cx + 20, 3);
    expect((await camera(page)).zoom).toBe(start.zoom);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(start.zoom);
  };
  await trackpadChecks();

  // Kept when the page is loaded again.
  await page.reload();
  await waitForEditor(page);
  await expect(
    page.getByRole("toolbar", { name: "Zoom" }).getByRole("button", { name: "Trackpad" }),
  ).toHaveAttribute("aria-pressed", "true");
  await trackpadChecks();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(dialog.getByRole("radio", { name: /^Trackpad/ })).toBeChecked();
  await expect(
    dialog.getByRole("radio", { name: "Always without motion" }),
  ).toBeChecked();
  // The language is chosen here too.
  await dialog.getByRole("combobox", { name: "Language" }).selectOption("nb");
  await expect(page.getByRole("dialog", { name: "Innstillinger" })).toBeVisible();
  await page
    .getByRole("dialog", { name: "Innstillinger" })
    .getByRole("combobox", { name: "Språk" })
    .selectOption("en");
  // Back to Mouse, with the dialog's button "Close".
  await dialog.getByRole("radio", { name: /^Mouse/ }).check();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  // Mouse: the wheel zooms, with Ctrl and without.
  await page.mouse.move(point.x, point.y);
  let start = await camera(page);
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(start.zoom);
  start = await camera(page);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(start.zoom);

  // The zoom buttons at the corner.
  start = await camera(page);
  await corner.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(async () => (await camera(page)).zoom).toBeCloseTo(start.zoom * 2, 6);
  await corner.getByRole("button", { name: "Zoom out" }).click();
  await expect.poll(async () => (await camera(page)).zoom).toBeCloseTo(start.zoom, 6);
  // Show everything is offered once there is something to show.
  await expect(corner.getByRole("button", { name: "Show everything" })).toBeDisabled();

  // After a click the canvas has the keyboard again: Space and a tool's key
  // reach it, and Space does not press the button again.
  start = await camera(page);
  await corner.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(async () => (await camera(page)).zoom).toBeCloseTo(start.zoom * 2, 6);
  await expect(page.locator(".galatsa-canvas")).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("r");
  await expect.poll(() => tool(page)).toBe("galatsa.shape/rect");
  expect((await camera(page)).zoom).toBeCloseTo(start.zoom * 2, 6);
  await page.keyboard.press("v");
  // Pressed with the keyboard, a button keeps the focus and can be pressed again.
  const zoomOut = corner.getByRole("button", { name: "Zoom out" });
  await zoomOut.focus();
  await page.keyboard.press("Enter");
  await expect(zoomOut).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await camera(page)).zoom).toBeCloseTo(start.zoom / 2, 6);
  // The switch, clicked, gives the keyboard back too.
  await corner.getByRole("button", { name: "Trackpad" }).click();
  await expect(page.locator(".galatsa-canvas")).toBeFocused();
  await corner.getByRole("button", { name: "Mouse" }).click();

  // The wheel over the controls does what it does over the canvas, with
  // Ctrl too, and the page itself is never zoomed.
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  const over = (await corner.getByRole("button", { name: "Zoom in" }).boundingBox())!;
  await page.mouse.move(over.x + over.width / 2, over.y + over.height / 2);
  start = await camera(page);
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(start.zoom);
  start = await camera(page);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(start.zoom);
  expect(await page.evaluate(() => window.devicePixelRatio)).toBe(ratio);

  expect(errors, browserName).toEqual([]);
});

test("a presentation follows the setting Navigation", async ({ page, browserName }) => {
  const errors = errorsOf(page);
  await open(page);
  const presented = async (): Promise<View> =>
    page.evaluate(() => {
      const picture = (window as unknown as Dev).galatsaDev
        .editor()!
        .presenting!.presentation.picture();
      if (picture.kind !== "view") throw new Error("Not at rest");
      return { ...picture.view! };
    });
  const present = async (): Promise<void> => {
    await page.locator(".galatsa-canvas").focus();
    await page.keyboard.press("F5");
    await expect(page.locator(".galatsa-player")).toBeVisible();
    await page.mouse.move(500, 300);
  };
  const stop = async (): Promise<void> => {
    // Escape leaves full screen where there is one, then ends the presentation.
    const fullscreen = () => page.evaluate(() => document.fullscreenElement !== null);
    if (await fullscreen()) {
      await page.keyboard.press("Escape");
      await expect.poll(fullscreen).toBe(false);
    }
    await page.keyboard.press("Escape");
    await expect(page.locator(".galatsa-player")).toHaveCount(0);
  };

  // Mouse (the default): the wheel zooms about the pointer, whose point
  // stays within a pixel.
  await present();
  let start = await presented();
  const screen = await page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.presenting!.stage.screen,
  );
  const box = (await page.locator(".galatsa-player").boundingBox())!;
  const pointer = { x: 500 - box.x, y: 300 - box.y };
  const pointUnder = (v: View) => ({
    x: v.cx + (pointer.x - screen.width / 2) / v.zoom,
    y: v.cy + (pointer.y - screen.height / 2) / v.zoom,
  });
  const held = pointUnder(start);
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await presented()).zoom).toBeGreaterThan(start.zoom * 3);
  const zoomed = await presented();
  const now = pointUnder(zoomed);
  expect(zoomed.space).toBe(start.space);
  expect(Math.hypot(now.x - held.x, now.y - held.y) * zoomed.zoom).toBeLessThan(1);
  await stop();

  // Trackpad: the wheel moves the canvas, and Ctrl with the wheel zooms.
  await page
    .getByRole("toolbar", { name: "Zoom" })
    .getByRole("button", { name: "Trackpad" })
    .click();
  await present();
  start = await presented();
  await page.mouse.wheel(0, 80);
  await expect.poll(async () => (await presented()).cy).not.toBe(start.cy);
  expect((await presented()).zoom).toBe(start.zoom);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await presented()).zoom).toBeGreaterThan(start.zoom);
  await stop();

  expect(errors, browserName).toEqual([]);
});

test("on a narrow canvas the document's bar and the zoom controls do not overlap", async ({
  page,
}) => {
  await page.setViewportSize({ width: 560, height: 500 });
  await open(page);
  const bar = page.locator(".galatsa-save-status").locator("..");
  const zoom = page.getByRole("toolbar", { name: "Zoom" });
  await expect(zoom).toBeVisible();
  // A long status line, as a long message would make it.
  await page.evaluate(() => {
    document.querySelector(".galatsa-save-status")!.textContent =
      "A status line long enough to reach across the whole canvas and further";
  });
  await expect(bar).toBeVisible();
  const a = (await bar.boundingBox())!;
  const b = (await zoom.boundingBox())!;
  const apart =
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y;
  expect(apart, JSON.stringify({ a, b })).toBe(true);
});

test("two tabs share the settings: neither undoes the other's change", async ({
  page,
  context,
}) => {
  await open(page);
  const other = await context.newPage();
  await open(other);
  const corner = (p: Page) => p.getByRole("toolbar", { name: "Zoom" });
  await corner(page).getByRole("button", { name: "Trackpad" }).click();
  // The other tab shows the change at once.
  await expect(corner(other).getByRole("button", { name: "Trackpad" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // A change in the other tab keeps the first tab's.
  await other.getByRole("button", { name: "Settings" }).click();
  await other
    .getByRole("dialog", { name: "Settings" })
    .getByRole("radio", { name: "Allow motion" })
    .check();
  await other.keyboard.press("Escape");
  const stored: unknown = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("galatsa.settings") ?? "{}"),
  );
  expect(stored).toEqual({ navigation: "trackpad", motion: "allow" });
  await page.reload();
  await waitForEditor(page);
  await expect(corner(page).getByRole("button", { name: "Trackpad" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await other.close();
});
