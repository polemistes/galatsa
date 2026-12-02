// SPDX-License-Identifier: GPL-3.0-or-later

// The library, part 2 (docs/adr/0044-library-part-2.md): a reusable kept
// from the selection and inserted (and dragged onto the canvas, in
// Chromium); frames and elements taken from another presentation without
// opening it; on the start page a template made of a presentation and a new
// presentation made from it, and a folder and tags given and filtered by.
// Runs in the "chromium", "editor-firefox" and "editor-webkit" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;

interface Dev {
  galatsaDev: {
    editor(): {
      run(command: string, args?: unknown): { ok: boolean };
      live: { ids(): Iterable<string>; isGone(id: string): boolean };
      services: { selection: { set(ids: string[]): void } };
    } | null;
  };
}

async function open(page: Page): Promise<void> {
  await page.goto(URL);
  await page.waitForFunction(
    () => Boolean((window as unknown as Dev).galatsaDev?.editor()),
    null,
    {
      timeout: 90_000,
    },
  );
}

function count(page: Page): Promise<number> {
  return page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor();
    if (editor === null) return -1;
    return [...editor.live.ids()].filter((id) => !editor.live.isGone(id)).length;
  });
}

function run(page: Page, command: string, args?: unknown): Promise<boolean> {
  return page.evaluate(
    ([command, args]) =>
      (window as unknown as Dev).galatsaDev.editor()!.run(command as string, args).ok,
    [command, args] as const,
  );
}

async function selectAll(page: Page): Promise<void> {
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    editor.services.selection.set(
      [...editor.live.ids()].filter((id) => !editor.live.isGone(id)),
    );
  });
}

/** On the start page: gives the untitled presentation a name. */
async function nameUntitled(page: Page, name: string): Promise<void> {
  const slot = await page
    .locator(".galatsa-library .grid .card", { hasText: "Untitled presentation" })
    .first()
    .getAttribute("data-slot");
  const card = page.locator(`.galatsa-library .card[data-slot="${slot}"]`);
  await card.getByRole("button", { name: "Rename" }).click();
  await card.locator(".rename input").fill(name);
  await card.locator(".rename input").press("Enter");
  await expect(card.locator(".name")).toHaveText(name);
}

async function waitSaved(page: Page): Promise<void> {
  await expect(page.locator(".galatsa-save-status")).toHaveText(/Saved/, {
    timeout: 30_000,
  });
}

test("reusables, taking from another presentation, templates, folders and tags", async ({
  page,
  browserName,
}) => {
  test.setTimeout(240_000);
  await open(page);
  expect(
    await run(page, "galatsa.shape/insert", {
      kind: "ellipse",
      x: 300,
      y: 200,
      w: 200,
      h: 120,
    }),
  ).toBe(true);
  expect(await run(page, "galatsa.text/insert", { x: 40, y: 40, text: "Kept" })).toBe(
    true,
  );
  expect(await count(page)).toBe(2);

  // Keep the selection as a reusable, then insert it.
  await selectAll(page);
  const panel = page.locator("aside.reusables");
  await page.locator('[data-id="editor/reusables"]').click();
  await expect(panel).toBeVisible();
  await panel.locator('[data-id="reusable-name"]').fill("Pair");
  await panel.locator('[data-action="keep"]').click();
  await expect(panel.locator('[data-id="reusables-status"]')).toContainText("Pair");
  const item = panel.locator("li[data-reusable]");
  await expect(item).toHaveCount(1);
  await item.locator('[data-action="insert"]').click();
  await expect.poll(() => count(page)).toBe(4);

  // Dragged onto the canvas (Chromium's drag and drop of HTML is what Playwright drives best).
  if (browserName === "chromium") {
    await item.locator(".picture").dragTo(page.locator(".galatsa-canvas"), {
      targetPosition: { x: 200, y: 300 },
    });
    await expect.poll(() => count(page)).toBe(6);
  }
  const here = await count(page);
  await panel.locator('[data-action="close"]').click();
  await expect(panel).toBeHidden();
  await waitSaved(page);

  // A second presentation takes from the first without opening it.
  await page.locator('[data-id="editor/library"]').click();
  await expect(page.locator(".galatsa-library")).toBeVisible();
  await nameUntitled(page, "Source");
  await page.locator(".galatsa-library header .primary").click();
  await page.waitForFunction(() =>
    Boolean((window as unknown as Dev).galatsaDev?.editor()),
  );
  expect(await count(page)).toBe(0);
  await page.locator('[data-id="editor/reusables"]').click();
  await panel.locator('[data-action="take-from"]').click();
  const take = page.locator("dialog.take-from");
  await expect(take).toBeVisible();
  await take.getByRole("button", { name: "Source" }).click();
  const boxes = take.locator("input[type=checkbox]");
  await expect(boxes).toHaveCount(here);
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await take.locator('[data-action="insert"]').click();
  await expect(take).toBeHidden();
  await expect.poll(() => count(page)).toBe(2);
  await panel.locator('[data-action="close"]').click();
  await waitSaved(page);

  // The start page: a template of "Source", a new presentation from it.
  await page.locator('[data-id="editor/library"]').click();
  const library = page.locator(".galatsa-library");
  await expect(library).toBeVisible();
  await nameUntitled(page, "Second");
  const source = library.locator(".grid .card", { hasText: "Source" }).first();
  await source.locator('[data-action="save-template"]').click();
  await expect(library.locator(".message, [role=alert]").first()).toContainText(
    "template",
  );
  const template = library.locator('.card[data-template="true"]');
  await expect(template).toHaveCount(1);
  await template.locator('[data-action="from-template"]').click();
  await page.waitForFunction(() =>
    Boolean((window as unknown as Dev).galatsaDev?.editor()),
  );
  await expect.poll(() => count(page)).toBe(here);

  // A folder and tags, and the filters.
  await page.locator('[data-id="editor/library"]').click();
  await expect(library).toBeVisible();
  const second = library.locator(".grid .card", { hasText: "Second" }).first();
  await second.locator('[data-action="filing"]').click();
  await second.locator('[data-id="filing-folder"]').fill("Teaching");
  await second.locator('[data-id="filing-tags"]').fill("greek, week 3");
  await second.locator('.filing button[type="submit"]').click();
  await expect(second.locator(".filed")).toContainText("Teaching");
  await expect(second.locator(".filed")).toContainText("week 3");
  await library.locator('[data-id="library-folder"]').selectOption({ label: "Teaching" });
  await expect(library.locator("ul.grid[aria-label] > .card")).toHaveCount(1);
  await library.locator('[data-id="library-folder"]').selectOption({ label: "All" });
  await library.locator('button.tag[data-tag="greek"]').click();
  await expect(library.locator("ul.grid[aria-label] > .card")).toHaveCount(1);
  await library.locator('button.tag[data-tag="greek"]').click();
  await expect(library.locator("ul.grid[aria-label] > .card").first()).toBeVisible();
  expect(await library.locator("ul.grid[aria-label] > .card").count()).toBeGreaterThan(1);
});
