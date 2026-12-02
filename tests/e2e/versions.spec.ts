// SPDX-License-Identifier: GPL-3.0-or-later

// The version history (docs/adr/0043-version-history.md): keep a named
// version, change the presentation, restore the version (asked first; the
// presentation as it was is kept first and is listed), one undo takes the
// restore back, "Show" plays a version in the player, and "Open as a copy"
// makes a new presentation of it. Runs in the "chromium", "editor-firefox"
// and "editor-webkit" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty&lang=en`;

interface Dev {
  galatsaDev: {
    editor(): {
      run(command: string, args?: unknown): { ok: boolean };
      live: { ids(): Iterable<string>; isGone(id: string): boolean };
      scene: { element(id: string): { type: string; pos?: { x: number } } | undefined };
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

/** The types of the elements shown, sorted. */
function shown(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return [...editor.live.ids()]
      .filter((id) => !editor.live.isGone(id))
      .map((id) => editor.scene.element(id)?.type ?? "")
      .sort();
  });
}

function run(page: Page, command: string, args?: unknown): Promise<boolean> {
  return page.evaluate(
    ([command, args]) =>
      (window as unknown as Dev).galatsaDev.editor()!.run(command as string, args).ok,
    [command, args] as const,
  );
}

test("keep a version, restore it, undo, show it and open it as a copy", async ({
  page,
}) => {
  test.setTimeout(180_000);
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
  expect(await run(page, "galatsa.routes/add-stop-from-view")).toBe(true);
  const first = await shown(page);
  expect(first).toHaveLength(1);

  // Keep it under a name.
  const dialog = page.locator("dialog.versions");
  await page.locator('[data-id="editor/versions"]').click();
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-id="version-name"]').fill("First draft");
  await dialog.locator('[data-action="keep"]').click();
  await expect(dialog.locator('[data-id="versions-status"]')).toContainText(
    "First draft",
  );
  const named = dialog.locator('li[data-kind="named"]');
  await expect(named).toHaveCount(1);
  await expect(named).toContainText("First draft");
  await dialog.locator('[data-action="close"]').click();
  await expect(dialog).toBeHidden();

  // Change it.
  expect(await run(page, "galatsa.text/insert", { x: 40, y: 40, text: "Later" })).toBe(
    true,
  );
  const changed = await shown(page);
  expect(changed).toHaveLength(2);

  // Restore: asked first; afterwards the presentation is as it was, and the
  // version from just before is listed first.
  await page.locator('[data-id="editor/versions"]').click();
  await dialog.locator('li[data-kind="named"] [data-action="restore"]').click();
  await expect(dialog.locator(".ask")).toBeVisible();
  await dialog.locator('[data-action="restore-confirm"]').click();
  await expect(dialog.locator('[data-id="versions-status"]')).toContainText(
    "The presentation is what it was",
  );
  expect(await shown(page)).toEqual(first);
  await expect(dialog.locator("li").first()).toHaveAttribute("data-kind", "restore");
  await expect(dialog.locator('li[data-kind="named"]')).toHaveCount(1);
  await dialog.locator('[data-action="close"]').click();

  // One undo takes the restore back.
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => shown(page)).toEqual(changed);

  // Show: the version in the player, read only.
  await page.locator('[data-id="editor/versions"]').click();
  await dialog.locator('li[data-kind="named"] [data-action="show"]').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".galatsa-player")).toBeVisible();
  // Escape ends it (in full screen, the first one only leaves full screen).
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(page.locator(".galatsa-player")).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  expect(await shown(page)).toEqual(changed);

  // Open as a copy: a new presentation with the version's content.
  await page.locator('[data-id="editor/versions"]').click();
  await dialog.locator('li[data-kind="named"] [data-action="copy"]').click();
  await expect.poll(() => shown(page), { timeout: 30_000 }).toEqual(first);
  const title = await page.evaluate(async () => {
    const app = await (
      window as unknown as {
        galatsaDev: {
          ready: Promise<{ state: { document: { title(): string } | null } }>;
        };
      }
    ).galatsaDev.ready;
    return app.state.document?.title() ?? "";
  });
  expect(title).toMatch(/\(version of .+\)$/);
});
