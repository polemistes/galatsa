// SPDX-License-Identifier: GPL-3.0-or-later

// Text sizes on the screen in a real browser (docs/adr/0061): a path of
// three slides with a title each, one of them in a frame twice as large, so
// its title is half as large on the screen. In advanced mode the path
// panel's "More path options" opens "Text sizes", which marks that title; a
// click on its row selects it, and its size on the screen is shown under
// its properties; "Make equal" mends it as one undo step. Runs in the
// "chromium", "editor-firefox" and, where Playwright's WebKit can run,
// "editor-webkit" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const PAGE = `http://localhost:${WEB_PORT}/?lang=en&scene=empty&mode=advanced`;

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  services: {
    selection: { get(): readonly string[]; set(ids: readonly string[]): void };
  };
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

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(PAGE);
  await page.waitForFunction(
    () => Boolean((window as unknown as Partial<Dev>).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
}

async function run(page: Page, command: string, args?: unknown): Promise<unknown> {
  const outcome = await page.evaluate(
    ([id, a]) => (window as unknown as Dev).galatsaDev.editor()!.run(id as string, a),
    [command, args] as const,
  );
  if (!outcome.ok) throw new Error(`${command} was refused`);
  return outcome.value;
}

/** A frame with a title in it, and a slide that shows the frame. */
async function slideWithTitle(
  page: Page,
  rect: { x: number; y: number; w: number; h: number },
  text: string,
): Promise<string> {
  const frame = (await run(page, "galatsa.basics/frame", {
    rect,
    style: "rect",
  })) as string;
  const title = (await run(page, "galatsa.text/insert", {
    x: 100,
    y: 100,
    style: "title",
    scale: 1,
    text,
    parent: frame,
  })) as string;
  await run(page, "galatsa.routes/add-stops-from-elements", { ids: [frame] });
  return title;
}

test("Text sizes marks a title of another size, shows it, and Make equal mends it", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collect(page);
  await open(page);
  await slideWithTitle(page, { x: 0, y: 0, w: 1600, h: 900 }, "First");
  const small = await slideWithTitle(page, { x: 2000, y: 0, w: 3200, h: 1800 }, "Second");
  await slideWithTitle(page, { x: 6000, y: 0, w: 1600, h: 900 }, "Third");
  await page.evaluate(() =>
    (window as unknown as Dev).galatsaDev.editor()!.services.selection.set([]),
  );

  await page.getByRole("button", { name: "More path options" }).click();
  await page.getByRole("button", { name: "Text sizes", exact: true }).click();
  const panel = page.locator("section", {
    has: page.getByRole("heading", { name: "Text sizes" }),
  });
  await expect(panel).toBeVisible();
  // 64 world units on a screen 900 high: 64 / 900 × 540 = 38.4 points.
  await expect(panel.getByText("Usual size 38.4 pt")).toBeVisible();
  await expect(panel.getByText("1 text has another size")).toBeVisible();
  const row = panel.getByRole("button", { name: /Second.*19\.2 pt/ });
  await expect(row).toBeVisible();

  // The row selects the text, whose size on the screen is under its properties.
  await row.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as Dev).galatsaDev.editor()!.services.selection.get(),
      ),
    )
    .toEqual([small]);
  const screen = page.locator("section", {
    has: page.getByRole("heading", { name: "On the screen" }),
  });
  await expect(screen.getByText("Slide 2")).toBeVisible();
  await expect(screen.getByText("19.2 pt")).toBeVisible();
  await expect(screen.getByText("Other texts of the style Title: 38.4 pt")).toBeVisible();

  await panel.getByRole("button", { name: "Make equal" }).click();
  await expect(panel.getByText("All the same")).toBeVisible();
  await expect(screen.getByText("38.4 pt")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Make equal" })).toBeDisabled();

  // One undo step takes it back.
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(panel.getByText("1 text has another size")).toBeVisible();
  expect(errors).toEqual([]);
});
