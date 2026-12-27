// SPDX-License-Identifier: GPL-3.0-or-later

// The example that comes with the program
// (docs/adr/0091-an-example-with-maps.md): opened from the quick guide in Norwegian,
// beside the user's own presentation, which is stored and found on the start page;
// presented from start to end, each step of its maps; opened from the start page in
// English, the same one again as long as it is not changed, and a new one after
// that; and an example that cannot be fetched, which closes nothing. Nobody but the
// page's own server is asked for anything. A panel over the canvas that stands at the
// bottom, where a map has the room at the top, opens its lists upwards.
//
// Runs in the "chromium", "editor-firefox" and "editor-webkit" projects.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

interface Editor {
  run(command: string, args?: unknown): { ok: boolean };
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    get(id: string): { type: string } | undefined;
  };
  readonly derived: { readonly running: number };
  readonly undo: { readonly undoStack: unknown[] };
  readonly services: { readonly camera: { set(view: object): void } };
}
interface App {
  readonly state: { readonly phase: string; readonly editor: Editor | null };
  readonly library: {
    list(): Promise<{ slot: string; title: string; open: boolean }[]>;
  };
}
interface Dev {
  galatsaDev?: { editor(): Editor | null; app(): App | null };
}

const SITE = `http://localhost:${WEB_PORT}/`;

/** What went wrong in the page, and who else than its server was asked for something. */
function watch(page: Page): string[] {
  const seen: string[] = [];
  page.on("pageerror", (error) => seen.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") seen.push(message.text());
  });
  page.on("request", (request) => {
    const url = request.url();
    if (/^https?:/.test(url) && !url.startsWith(SITE)) seen.push(`asked for ${url}`);
  });
  return seen;
}

/** A new presentation with a text in it. */
async function open(page: Page, language: string): Promise<void> {
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto(`${SITE}?scene=empty&lang=${language}`);
  await page.waitForFunction(
    () => Boolean((window as unknown as Dev).galatsaDev?.editor()),
    null,
    { timeout: 90_000 },
  );
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev!.editor()!;
    if (!editor.run("galatsa.text/insert", { x: 0, y: 0, text: "My own work" }).ok)
      throw new Error("no text");
  });
}

/** The presentations that are stored, by their names. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const all = await (window as unknown as Dev).galatsaDev!.app()!.library.list();
    return all.map(({ slot, title, open }) => ({ slot, title, open }));
  });
const openedNow = async (page: Page): Promise<string | undefined> =>
  (await stored(page)).find(({ open }) => open)?.slot;

/** The example is open, whole, with nothing left to make. */
async function shown(page: Page, title: string): Promise<void> {
  await expect
    .poll(async () => (await stored(page)).find(({ open }) => open)?.title, {
      timeout: 60_000,
    })
    .toBe(title);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const editor = (window as unknown as Dev).galatsaDev!.editor();
        if (editor === null) return null;
        const { live, derived } = editor;
        const maps = [...live.ids()].filter(
          (id) => live.get(id)?.type === "galatsa.map/map" && !live.isGone(id),
        );
        return [maps.length, derived.running];
      }),
    )
    .toEqual([3, 0]);
}

test("the example is opened from the guide, and presented from start to end", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const seen = watch(page);
  await open(page, "nb");
  const mine = await openedNow(page);
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F1");
  const guide = page.locator("dialog.galatsa-guide");
  await guide
    .getByRole("button", { name: "Et felttog på kartet, steg for steg" })
    .click();
  await guide.getByRole("button", { name: "Åpne eksempelet" }).click();
  await expect(guide).toBeHidden();
  await shown(page, "Eksempel: England 1066");
  // The user's own is stored as it was, and closed.
  expect((await stored(page)).find(({ slot }) => slot === mine)).toMatchObject({
    open: false,
  });
  // Nothing is made anew when it is opened, and nothing is said of it.
  await expect(page.locator(".galatsa-editor-notice")).toHaveCount(0);
  expect(
    await page.evaluate(
      () => (window as unknown as Dev).galatsaDev!.editor()!.undo.undoStack.length,
    ),
  ).toBe(0);

  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  const player = page.locator(".galatsa-player");
  await expect(player).toHaveAttribute("data-phase", "stop", { timeout: 30_000 });
  // Four slides, and how many steps each of them has.
  for (const [slide, steps] of [3, 5, 5, 0].entries()) {
    await expect(player.getByText(`${slide + 1} av 4`, { exact: true })).toBeAttached();
    for (let step = 0; step <= steps; step++) {
      await expect(player).toHaveAttribute("data-built", String(step));
      await expect(player).toHaveAttribute("data-phase", "stop", { timeout: 30_000 });
      if (slide < 3 || step < steps) await page.keyboard.press("ArrowRight");
    }
  }
  await page.keyboard.press("Escape");
  if (await player.isVisible()) await page.keyboard.press("Escape");
  await expect(player).toBeHidden();

  // The user's own work is on the start page, to be opened again.
  await page.getByRole("button", { name: "Mine presentasjoner" }).click();
  await page.locator(`li[data-slot="${mine!}"] button.open`).click();
  await expect.poll(() => openedNow(page)).toBe(mine);
  expect(seen).toEqual([]);
});

test("the start page has the example: the same one until it is changed", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const seen = watch(page);
  await open(page, "en");
  const start = async (): Promise<string> => {
    await page.getByRole("button", { name: "My presentations" }).click();
    const card = page.locator('li[data-example="england-1066"]');
    await expect(card.getByRole("heading")).toHaveText("Example: England 1066");
    await expect
      .poll(() =>
        card.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBeGreaterThan(100);
    await card.getByRole("button", { name: "Open “Example: England 1066”" }).click();
    await shown(page, "Example: England 1066");
    return (await openedNow(page))!;
  };
  const first = await start();
  expect(await start()).toBe(first);
  // Changed: it is the user's own now, and the example is another.
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev!.editor()!;
    if (!editor.run("galatsa.text/insert", { x: 0, y: -200, text: "Mine now" }).ok)
      throw new Error("no text");
  });
  const second = await start();
  expect(second).not.toBe(first);
  expect((await stored(page)).map(({ slot }) => slot)).toContain(first);
  expect(seen).toEqual([]);
});

test("an example that cannot be fetched closes nothing", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, "en");
  const mine = await openedNow(page);
  await page.route("**/*.galatsa*", (route) => route.abort());
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F1");
  await page
    .locator("dialog.galatsa-guide")
    .getByRole("button", { name: "Open the example" })
    .click();
  await expect(page.locator(".galatsa-editor-notice")).toContainText(
    "The example could not be fetched.",
  );
  expect(await openedNow(page)).toBe(mine);
});

test("a panel at the bottom of the canvas opens its lists upwards", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, "en");
  // A map at the top of the canvas, so that the panel has more room under it.
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev!.editor()!;
    const made = editor.run("galatsa.map/new", {
      view: {
        ...{ id: "world", projection: "equal-area", auto: true, turn: 0 },
        ...{ parallels: null, offset: [0, 0], center: [0, 55], width: 0.3 },
      },
      rect: { x: 0, y: 0, w: 1600, h: 900 },
    });
    if (!made.ok) throw new Error("no map");
    editor.services.camera.set({ space: null, cx: 800, cy: 780, zoom: 0.55 });
  });
  await page
    .getByRole("region", { name: "Map", exact: true })
    .getByRole("button", { name: "Add a place …" })
    .click();
  const panel = page.getByRole("region", { name: "New place" });
  await expect
    .poll(async () => (await panel.boundingBox())?.y ?? 0, { timeout: 30_000 })
    .toBeGreaterThan(450);
  await panel.getByRole("button", { name: /^Symbol: / }).click();
  for (const symbol of ["Dot", "X"])
    await expect(panel.getByRole("button", { name: symbol, exact: true })).toBeInViewport(
      { ratio: 1 },
    );
  await page.keyboard.press("Escape");
  await panel.getByRole("combobox").fill("York");
  await expect(panel.getByRole("option").first()).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole("option").last()).toBeInViewport({ ratio: 1 });
});
