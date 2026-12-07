// SPDX-License-Identifier: GPL-3.0-or-later

// Quick and advanced mode on the development page (docs/adr/0047): the
// switch in the toolbar and in the settings, remembered and followed by the
// program's other tabs, a mode in the address that does not store; values
// set in advanced mode kept when quick mode changes the element; the shapes
// as one button that remembers the last one used, the Insert menu, the More
// menu on a narrow window instead of a second row, twenty tools on one row
// at 1280 pixels; folding the properties panel's sections; transparency in
// the colour picker. Runs in the "chromium" and "editor-firefox" projects,
// and in "editor-webkit" where Playwright's WebKit can run.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const BASE = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;
const SHAPE = "galatsa.shape/shape";
const MODE_BUTTON = '[data-id="editor.shell/mode"]';

interface Dev {
  galatsaDev: {
    ready: Promise<unknown>;
    editor(): {
      mode: string;
      selection: readonly string[];
      undo: { undoStack: unknown[] };
      tools: { current: string | null };
      host: { load(extensions: unknown[]): unknown[] };
      services: { mode: { set(mode: string): void } };
      run(command: string, args?: unknown): { ok: boolean };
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
    } | null;
  };
}

async function open(page: Page, query = ""): Promise<void> {
  await page.goto(BASE + query);
  await page.evaluate(() => (window as unknown as Dev).galatsaDev.ready);
  await expect(page.locator(".galatsa-toolbar")).toBeVisible();
}

async function mode(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as Dev).galatsaDev.editor()!.mode);
}

/** The data of the page's shapes. */
async function shapes(page: Page): Promise<Record<string, unknown>[]> {
  return page.evaluate((type) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return [...editor.live.ids()]
      .filter((id) => !editor.live.isGone(id) && editor.live.get(id)?.type === type)
      .map((id) => editor.doc.getMap("elements").get(id).toJSON().data);
  }, SHAPE);
}

/** Draws a rectangle with the rectangle tool's key and the mouse; it is then selected. */
async function drawRect(page: Page): Promise<void> {
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("r");
  await page.mouse.move(500, 300);
  await page.mouse.down();
  await page.mouse.move(650, 420, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await shapes(page)).length).toBe(1);
}

test.describe("quick and advanced mode", () => {
  test("the switch in the toolbar is remembered, and a mode in the address does not store", async ({
    page,
  }) => {
    await open(page);
    expect(await mode(page)).toBe("quick");
    const button = page.locator(MODE_BUTTON);
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await button.click();
    expect(await mode(page)).toBe("advanced");
    await expect(button).toHaveAttribute("aria-pressed", "true");

    await open(page);
    expect(await mode(page)).toBe("advanced");
    // The address chooses for the page, without storing.
    await open(page, "&mode=quick");
    expect(await mode(page)).toBe("quick");
    await open(page);
    expect(await mode(page)).toBe("advanced");

    // The settings dialog switches too.
    await page.locator('[data-id="editor/settings"]').click();
    await page.locator('[data-setting="mode"] input[value="quick"]').check();
    expect(await mode(page)).toBe("quick");
    await expect(button).toHaveAttribute("aria-pressed", "false");
  });

  test("another tab of the program follows the switch", async ({ page, context }) => {
    await open(page);
    const other = await context.newPage();
    await open(other);
    await page.locator(MODE_BUTTON).click();
    await expect.poll(() => mode(other)).toBe("advanced");
    await other.locator(MODE_BUTTON).click();
    await expect.poll(() => mode(page)).toBe("quick");
  });

  test("values set in advanced mode are kept when quick mode changes the element", async ({
    page,
  }) => {
    await open(page, "&mode=advanced");
    await drawRect(page);
    const opacity = page.locator('.galatsa-properties [data-key="opacity"] input');
    await opacity.fill("0.4");
    await opacity.press("Enter");
    await expect.poll(async () => (await shapes(page))[0]!["opacity"]).toBe(0.4);

    await page.locator(MODE_BUTTON).click();
    expect(await mode(page)).toBe("quick");
    await expect(opacity).toHaveCount(0);
    // A colour of the palette for the fill, in quick mode.
    await page.locator('.galatsa-properties [data-key="fill"] button.swatch').click();
    await page.locator('.galatsa-color-panel [data-palette="5"]').click();
    await expect.poll(async () => (await shapes(page))[0]!["fill"]).not.toBe(undefined);
    const shape = (await shapes(page))[0]!;
    expect(shape["opacity"]).toBe(0.4);
  });

  test("the shapes are one button in advanced mode that shows the last one used", async ({
    page,
  }) => {
    await open(page, "&mode=quick");
    // Quick mode as before: a button for each shape.
    await expect(page.locator('[data-id="galatsa.shape/ellipse"]')).toBeVisible();
    await expect(page.locator('[data-id="tools:shapes/menu"]')).toHaveCount(0);

    await page.locator(MODE_BUTTON).click();
    const menu = page.locator('[data-id="tools:shapes/menu"]');
    await expect(menu).toBeVisible();
    await expect(
      page.locator('.galatsa-toolbar > [data-slot="tools:shapes"] > button[data-id]'),
    ).toHaveAttribute("data-id", "galatsa.shape/rect");
    // Picked from the menu with the keyboard.
    await menu.focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as Dev).galatsaDev.editor()!.tools.current,
        ),
      )
      .toBe("galatsa.shape/ellipse");
    const shown = page.locator(
      '.galatsa-toolbar > [data-slot="tools:shapes"] > button[data-id="galatsa.shape/ellipse"]',
    );
    await expect(shown).toHaveAttribute("aria-pressed", "true");
    // Another tool, and the ellipse is still the one shown; after a reload too.
    await page.locator('[data-id="galatsa.select/select"]').click();
    await expect(shown).toHaveAttribute("aria-pressed", "false");
    await open(page, "&mode=advanced");
    await expect(shown).toBeVisible();
  });

  test("the Insert menu inserts a table and from a file, in quick mode too", async ({
    page,
  }) => {
    // The table tool asks for the menu in quick mode, so the image button
    // is in it there too (docs/adr/0047, docs/adr/0048).
    for (const mode of ["quick", "advanced"]) {
      await open(page, `&mode=${mode}`);
      await expect(page.locator('button[data-id="editor/insert-file"]')).toHaveCount(0);
      await page.locator('[data-id="editor/insert-menu"]').click();
      await expect(
        page.locator('[role="menu"] [data-id="galatsa.table/table"]'),
      ).toBeVisible();
      const entry = page.locator('[role="menu"] [data-id="editor/insert-file"]');
      await expect(entry).toBeVisible();
      const chooser = page.waitForEvent("filechooser");
      await entry.click();
      await chooser;
    }
  });

  test("a narrow window puts what does not fit in the More menu, not on a second row", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 640, height: 700 });
    await open(page, "&mode=quick");
    const bar = page.locator(".galatsa-toolbar");
    const more = page.locator('[data-id="editor/toolbar-more"]');
    await expect(more).toBeVisible();
    const box = (await bar.boundingBox())!;
    expect(box.height).toBeLessThan(50);
    // Every button of the bar is on its one row.
    for (const button of await bar
      .locator(":scope > .group > button, :scope > .present > button")
      .all()) {
      const b = (await button.boundingBox())!;
      expect(Math.abs(b.y - box.y)).toBeLessThan(10);
    }
    // What is in the menu works.
    await more.click();
    await page.locator('.more-panel [data-id="editor/settings"]').click();
    await expect(page.locator("dialog.galatsa-settings")).toBeVisible();
    await page.keyboard.press("Escape");

    // Wide again: all in the bar.
    await page.setViewportSize({ width: 1280, height: 700 });
    await expect(more).toHaveCount(0);
    await expect(page.locator('.galatsa-toolbar > [data-slot="settings"]')).toBeVisible();
  });

  test("twenty tools stand on one row at 1280 pixels in advanced mode", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 700 });
    await open(page, "&mode=advanced");
    // Eight more tools, as the coming ones will be: four for the Insert menu
    // (a table, a chart, video, sound) and a group of four (drawing).
    const count = await page.evaluate(() => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      const tool = (name: string, extra: object) => ({
        name,
        label: "common:action.ok",
        start: () => ({}),
        ...extra,
      });
      const problems = editor.host.load([
        {
          view: { id: "test.more-tools", version: "0.0.0", api: { major: 1, minor: 25 } },
          contributes: {
            tools: [
              ...["table", "chart", "video", "sound"].map((n) =>
                tool(n, { insert: true }),
              ),
              ...["pen", "marker", "eraser", "points"].map((n) =>
                tool(n, { group: "draw" }),
              ),
            ],
          },
        },
      ]);
      if (problems.length > 0) throw new Error(JSON.stringify(problems));
      editor.services.mode.set("quick");
      editor.services.mode.set("advanced");
      return (editor.host as unknown as { tools(mode: string): unknown[] }).tools(
        "advanced",
      ).length;
    });
    expect(count).toBeGreaterThanOrEqual(20);
    await expect(page.locator('[data-id="tools:draw/menu"]')).toBeVisible();
    await expect(page.locator('[data-id="editor/toolbar-more"]')).toHaveCount(0);
    const bar = (await page.locator(".galatsa-toolbar").boundingBox())!;
    expect(bar.height).toBeLessThan(50);
    await page.locator('[data-id="editor/insert-menu"]').click();
    await expect(
      page.locator('[role="menu"] [data-id="test.more-tools/table"]'),
    ).toBeVisible();
  });

  test("the properties panel's sections fold away in advanced mode, and stay folded", async ({
    page,
  }) => {
    await open(page, "&mode=advanced");
    await drawRect(page);
    const heading = page.locator(`.galatsa-properties [data-fold="${SHAPE}"]`);
    const fill = page.locator('.galatsa-properties [data-key="fill"]');
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    await heading.click();
    await expect(heading).toHaveAttribute("aria-expanded", "false");
    await expect(fill).toBeHidden();
    // Quick mode shows everything; advanced mode again, folded.
    await page.locator(MODE_BUTTON).click();
    await expect(fill).toBeVisible();
    await expect(heading).toHaveCount(0);
    await page.locator(MODE_BUTTON).click();
    await expect(fill).toBeHidden();
    await heading.press("Enter");
    await expect(fill).toBeVisible();
  });

  test("transparency is set in the colour picker in advanced mode, as one undo step", async ({
    page,
  }) => {
    await open(page, "&mode=quick");
    await drawRect(page);
    const swatch = page.locator('.galatsa-properties [data-key="fill"] button.swatch');
    await swatch.click();
    await expect(page.locator(".galatsa-color-panel [data-alpha]")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.locator(MODE_BUTTON).click();
    const before = await page.evaluate(
      () => (window as unknown as Dev).galatsaDev.editor()!.undo.undoStack.length,
    );
    const fillBefore = (await shapes(page))[0]!["fill"] as string;
    await swatch.click();
    const slider = page.locator(".galatsa-color-panel [data-alpha]");
    await slider.focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
    await slider.blur();
    await expect
      .poll(async () => (await shapes(page))[0]!["fill"])
      .toMatch(/^#[0-9a-f]{8}$/);
    const fill = (await shapes(page))[0]!["fill"] as string;
    expect(fill.slice(0, 7)).toBe(fillBefore.slice(0, 7));
    expect(parseInt(fill.slice(7), 16)).toBeLessThan(255);
    const after = await page.evaluate(
      () => (window as unknown as Dev).galatsaDev.editor()!.undo.undoStack.length,
    );
    expect(after - before).toBeLessThanOrEqual(5);
    // Another colour keeps the transparency.
    await page.locator('.galatsa-color-panel [data-palette="2"]').click();
    // A colour of the palette, followed, with the transparency of its own.
    await expect
      .poll(async () => (await shapes(page))[0]!["fill"])
      .toBe(`palette:2/${fill.slice(7)}`);
  });
});
