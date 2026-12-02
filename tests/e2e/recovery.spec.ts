// SPDX-License-Identifier: GPL-3.0-or-later

// Recovery after a tab that stopped without closing its presentation
// (docs/adr/0006, sections 5 and 7.1), on the development page as a user
// meets it: work made and kept in the browser, the tab gone without the
// program closing anything; at the next start the work is offered. "Not
// now" starts a new presentation and offers it again at the start after;
// "Restore" brings it back with everything in it, the text, the shape and
// the path.
//
// storage.spec.ts checks the storage layer's side of this on its own page;
// offline.spec.ts meets the offer in the built web edition. This test runs
// on the development page in the "chromium", "editor-firefox" and
// "editor-webkit" projects; tests/e2e/webkitgtk/storage_check.py kills a
// real WebKitGTK web process.

import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";
import { presentationReady, startPageShown } from "./start-page";

const URL = `http://localhost:${WEB_PORT}/?lang=en`;

interface DevEditor {
  readonly doc: { getMap(name: string): { toJSON(): Record<string, unknown> } };
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    worldOrigin(id: string): { x: number; y: number };
  };
  readonly scene: {
    element(id: string): { type: string; data: Record<string, unknown> } | undefined;
  };
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
}

interface Dev {
  galatsaDev: {
    ready: Promise<{ state: { document: { session: { slot: string } } | null } }>;
    editor(): DevEditor | null;
  };
}

function collect(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

/** Waits for a presentation; from the start page, a new one. */
async function editorReady(page: Page): Promise<void> {
  await presentationReady(page);
}

/** The live elements, by type, place and data, and the number of live stops. */
async function contents(page: Page): Promise<{ elements: string[]; stops: number }> {
  return page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const elements = [...editor.live.ids()]
      .filter((id) => !editor.live.isGone(id))
      .map((id) => {
        const element = editor.scene.element(id)!;
        const at = editor.live.worldOrigin(id);
        return `${element.type} ${Math.round(at.x)},${Math.round(at.y)} ${JSON.stringify(element.data)}`;
      })
      .sort();
    const stops = Object.values(editor.doc.getMap("stops").toJSON()).filter(
      (s) => Object.keys((s as { deleted?: object }).deleted ?? {}).length === 0,
    ).length;
    return { elements, stops };
  });
}

async function slot(page: Page): Promise<string> {
  return page.evaluate(
    async () =>
      (await (window as unknown as Dev).galatsaDev.ready).state.document!.session.slot,
  );
}

/** A new tab of the same browser profile, at the page. */
async function start(context: BrowserContext): Promise<{ page: Page; errors: string[] }> {
  const page = await context.newPage();
  const errors = collect(page);
  await page.goto(URL);
  return { page, errors };
}

test("a tab that stopped leaves its work, offered at the next start: Not now, then Restore", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();

  // Work in a first tab: a text, a shape and a slide, kept in the browser.
  const first = await start(context);
  await editorReady(first.page);
  await first.page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    const ok = (outcome: { ok: boolean }) => {
      if (!outcome.ok) throw new Error("refused");
    };
    ok(editor.run("galatsa.text/insert", { x: 40, y: 40, text: "Kept in the browser" }));
    ok(
      editor.run("galatsa.shape/insert", {
        kind: "ellipse",
        x: 300,
        y: 200,
        w: 200,
        h: 120,
      }),
    );
    ok(editor.run("galatsa.routes/add-stop-from-view"));
  });
  await expect(first.page.locator(".galatsa-save-status")).toHaveText(/Saved/, {
    timeout: 30_000,
  });
  const made = await contents(first.page);
  expect(made.elements).toHaveLength(2);
  expect(made.stops).toBe(1);
  const kept = await slot(first.page);
  expect(first.errors).toEqual([]);
  // The tab goes without the program closing the presentation.
  await first.page.close({ runBeforeUnload: false });

  // The next start offers it. "Not now": the start page, where it is listed;
  // from there, a new, empty presentation.
  const second = await start(context);
  const offer = second.page.getByRole("dialog", { name: "Unsaved work" });
  await expect(offer).toBeVisible({ timeout: 90_000 });
  await expect(offer).toContainText("“Untitled presentation” was not closed properly.");
  await expect(offer.getByRole("button", { name: "Restore" })).toBeVisible();
  await offer.getByRole("button", { name: "Not now" }).click();
  await startPageShown(second.page);
  await expect(offer).toHaveCount(0);
  expect(await presentationReady(second.page)).toBe("library");
  expect((await contents(second.page)).elements).toEqual([]);
  expect(await slot(second.page)).not.toBe(kept);
  expect(second.errors).toEqual([]);
  await second.page.close();

  // Offered again at the start after; "Restore" brings everything back.
  const third = await start(context);
  const again = third.page.getByRole("dialog", { name: "Unsaved work" });
  await expect(again).toBeVisible({ timeout: 90_000 });
  await again.getByRole("button", { name: "Restore" }).click();
  await editorReady(third.page);
  await expect(again).toHaveCount(0);
  expect(await slot(third.page)).toBe(kept);
  expect(await contents(third.page)).toEqual(made);
  await expect(
    third.page
      .getByRole("region", { name: "Paths" })
      .getByRole("list", { name: "Slides in the path" })
      .getByRole("listitem"),
  ).toHaveCount(1);
  expect(third.errors).toEqual([]);
  await context.close();
});
