// SPDX-License-Identifier: GPL-3.0-or-later

// The rest of the editor shell (docs/adr/0026), in a real browser: the
// command search, with the keyboard alone and from its toolbar button, in
// English and Norwegian; the fields for position, size and rotation in the
// properties panel, each change one undo step, in a frame's own space, and
// greyed out for a locked element; the context menu from the keyboard; paste
// at the point of the canvas's menu; Enter with a tool; and unlocking from
// the keyboard. Runs in the "chromium" project.

import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const URL = `http://localhost:${WEB_PORT}/?scene=empty`;

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  selection: readonly string[];
  undo: { undoStack: readonly unknown[] };
  tools: { current: string | null };
  services: {
    camera: {
      set(view: { space: null; cx: number; cy: number; zoom: number }): void;
    };
    selection: { set(ids: readonly string[]): void };
  };
  live: {
    ids(): Iterable<string>;
    get(id: string): { type: string; locked?: boolean; rot?: number } | undefined;
    isGone(id: string): boolean;
    logicalParentOf(id: string): string | null;
    positionIn(id: string, space: string | null): { x: number; y: number };
  };
  screen: { width: number; height: number };
}

interface Dev {
  galatsaDev: { editor(): DevEditor | null };
}

/** Opens an empty document with root space one to one on the canvas. */
async function open(page: Page, lang = "en"): Promise<{ x: number; y: number }> {
  await page.goto(`${URL}&lang=${lang}`);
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

async function run(page: Page, command: string, args?: unknown): Promise<string> {
  return page.evaluate(
    ([id, a]) => {
      const outcome = (window as unknown as Dev).galatsaDev.editor()!.run(id, a);
      if (!outcome.ok) throw new Error(`${id} refused`);
      return outcome.value as string;
    },
    [command, args] as const,
  );
}

async function rect(
  page: Page,
  x: number,
  y: number,
  w: number,
  h: number,
  parent: string | null = null,
): Promise<string> {
  return run(page, "galatsa.shape/insert", { kind: "rect", x, y, w, h, parent });
}

async function select(page: Page, ids: string[]): Promise<void> {
  await page.evaluate((list) => {
    (window as unknown as Dev).galatsaDev.editor()!.services.selection.set(list);
  }, ids);
}

async function steps(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as Dev).galatsaDev.editor()!.undo.undoStack.length,
  );
}

async function ofType(page: Page, type: string): Promise<string[]> {
  return page.evaluate((only) => {
    const editor = (window as unknown as Dev).galatsaDev.editor()!;
    return [...editor.live.ids()].filter(
      (id) => !editor.live.isGone(id) && editor.live.get(id)?.type === only,
    );
  }, type);
}

/** Where an element's corner is, in the space of its container. */
async function place(page: Page, id: string): Promise<{ x: number; y: number }> {
  return page.evaluate((element) => {
    const live = (window as unknown as Dev).galatsaDev.editor()!.live;
    const at = live.positionIn(element, live.logicalParentOf(element));
    return { x: Math.round(at.x * 1000) / 1000, y: Math.round(at.y * 1000) / 1000 };
  }, id);
}

const search = (page: Page) => page.locator("dialog.galatsa-command-search");
const field = (page: Page, key: string) =>
  page.locator(`.galatsa-properties .field[data-key="${key}"] input`);

test("the command search finds and runs a command with the keyboard alone", async ({
  page,
}) => {
  await open(page);
  const a = await rect(page, 100, 100, 80, 60);
  const b = await rect(page, 300, 100, 80, 60);
  await select(page, [a, b]);
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Control+k");
  await expect(search(page)).toBeVisible();
  await expect(search(page).locator("input")).toBeFocused();
  await page.keyboard.type("grou");
  const first = search(page).locator('[role="option"]').first();
  await expect(first).toContainText("Group");
  // Each command with the shortcut that reaches it.
  await expect(first.locator("kbd")).toHaveText("Ctrl+G");
  const before = await steps(page);
  await page.keyboard.press("Enter");
  await expect(search(page)).toBeHidden();
  expect(await ofType(page, "core/group")).toHaveLength(1);
  expect(await steps(page)).toBe(before + 1);
  // The canvas has the keyboard again: undo takes the group back.
  await page.keyboard.press("Control+z");
  await expect.poll(() => ofType(page, "core/group")).toHaveLength(0);
});

test("the command search moves with the arrow keys, says when nothing matches, and closes with Escape", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("zoom");
  const options = search(page).locator('[role="option"]');
  expect(await options.count()).toBeGreaterThan(1);
  await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.type("qqqq");
  await expect(search(page)).toContainText("No command has a name like that.");
  await page.keyboard.press("Escape");
  await expect(search(page)).toBeHidden();
  await expect(page.locator(".galatsa-canvas")).toBeFocused();
});

test("the command search is in the user's language, picks a tool, and opens from its button", async ({
  page,
}) => {
  await open(page, "nb");
  // The toolbar's button, with its shortcut in the tooltip.
  const button = page.locator('.galatsa-toolbar button[data-id="editor.shell/search"]');
  await expect(button).toHaveAttribute("title", /Ctrl\+K/);
  await button.click();
  await expect(search(page)).toBeVisible();
  await page.keyboard.type("angre");
  await expect(search(page).locator('[role="option"]').first()).toContainText("Angre");
  await search(page).locator("input").fill("rektangel");
  await page.keyboard.press("Enter");
  await expect(search(page)).toBeHidden();
  expect(
    await page.evaluate(
      () => (window as unknown as Dev).galatsaDev.editor()!.tools.current,
    ),
  ).toBe("galatsa.shape/rect");
  // Enter with the tool does what a click in the middle of the view does.
  const before = (await ofType(page, "galatsa.shape/shape")).length;
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await ofType(page, "galatsa.shape/shape")).length)
    .toBe(before + 1);
});

test("position, size and rotation are set in the properties panel, one undo step each", async ({
  page,
}) => {
  await open(page);
  const a = await rect(page, 100, 120, 80, 60);
  await select(page, [a]);
  await expect(page.locator(".galatsa-properties")).toContainText("Position and size");
  await expect(field(page, "x")).toHaveValue("100");
  await expect(field(page, "w")).toHaveValue("80");
  let before = await steps(page);
  await field(page, "x").fill("250");
  await field(page, "x").press("Enter");
  await expect.poll(() => place(page, a)).toEqual({ x: 250, y: 120 });
  expect(await steps(page)).toBe(before + 1);
  before = await steps(page);
  await field(page, "w").fill("160");
  await field(page, "w").press("Tab");
  await expect(field(page, "w")).toHaveValue("160");
  expect(await steps(page)).toBe(before + 1);
  await field(page, "rotation").fill("90");
  await field(page, "rotation").press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        (id) => (window as unknown as Dev).galatsaDev.editor()!.live.get(id)?.rot ?? 0,
        a,
      ),
    )
    .toBeCloseTo(Math.PI / 2, 6);
  // Undo takes back one change at a time.
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Control+z");
  await expect(field(page, "rotation")).toHaveValue("0");
  await page.keyboard.press("Control+z");
  await expect(field(page, "w")).toHaveValue("80");
  await page.keyboard.press("Control+z");
  await expect.poll(() => place(page, a)).toEqual({ x: 100, y: 120 });
});

test("the fields show a frame's own space, mixed values, and a locked element greyed out", async ({
  page,
}) => {
  await open(page);
  const frame = await run(page, "galatsa.basics/frame", {
    rect: { x: 400, y: 300, w: 300, h: 200 },
    parent: null,
  });
  const inner = await rect(page, 20, 30, 50, 40, frame);
  await select(page, [inner]);
  // In the frame's space, not on the canvas's.
  await expect(field(page, "x")).toHaveValue("20");
  await expect(field(page, "y")).toHaveValue("30");
  await field(page, "x").fill("60");
  await field(page, "x").press("Enter");
  await expect.poll(() => place(page, inner)).toEqual({ x: 60, y: 30 });
  // Several elements: a mixed value, and one value for all.
  const other = await rect(page, 100, 30, 50, 40, frame);
  await select(page, [inner, other]);
  await expect(field(page, "x")).toHaveValue("");
  await expect(field(page, "x")).toHaveAttribute("placeholder", "Mixed");
  await expect(field(page, "y")).toHaveValue("30");
  const before = await steps(page);
  await field(page, "x").fill("10");
  await field(page, "x").press("Enter");
  await expect.poll(() => place(page, other)).toEqual({ x: 10, y: 30 });
  expect(await place(page, inner)).toEqual({ x: 10, y: 30 });
  expect(await steps(page)).toBe(before + 1);
  // Locked: shown, but not to be changed.
  await run(page, "galatsa.basics/lock", { ids: [inner] });
  await select(page, [inner]);
  await expect(field(page, "x")).toBeDisabled();
  await expect(page.locator(".galatsa-properties")).toContainText("Locked");
});

test("the keyboard opens the context menu, and unlocks what is locked", async ({
  page,
}) => {
  await open(page);
  const a = await rect(page, 100, 100, 80, 60);
  await select(page, [a]);
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.locator(".galatsa-context-menu");
  await expect(menu).toBeVisible();
  await expect(menu.locator("button").first()).toBeFocused();
  await expect(menu).toContainText("Lock");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  // Lock it; a click passes over it now, and the keyboard unlocks it.
  await run(page, "galatsa.basics/lock", { ids: [a] });
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("unlock every");
  await page.keyboard.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        (id) => (window as unknown as Dev).galatsaDev.editor()!.live.get(id)?.locked,
        a,
      ),
    )
    .toBe(false);
});

test("Ctrl+S saves the presentation as a file, not the web page", async ({ page }) => {
  await open(page);
  await rect(page, 100, 100, 80, 60);
  // The save picker is asked for, and the user cancels it.
  await page.evaluate(() => {
    const w = window as unknown as {
      showSaveFilePicker: () => Promise<never>;
      saveAsked?: boolean;
    };
    w.showSaveFilePicker = () => {
      w.saveAsked = true;
      return Promise.reject(new DOMException("Cancelled", "AbortError"));
    };
  });
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Control+s");
  await expect
    .poll(() => page.evaluate(() => (window as { saveAsked?: boolean }).saveAsked))
    .toBe(true);
});

/** Saving is asked for, and the user cancels the picker; whether it was asked. */
async function stubSavePicker(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const w = window as unknown as {
      showSaveFilePicker: () => Promise<never>;
      saveAsked?: number;
    };
    w.saveAsked = 0;
    w.showSaveFilePicker = () => {
      w.saveAsked = (w.saveAsked ?? 0) + 1;
      return Promise.reject(new DOMException("Cancelled", "AbortError"));
    };
  });
  return () => page.evaluate(() => (window as { saveAsked?: number }).saveAsked ?? 0);
}

test("Ctrl+S and Ctrl+K work from a field of the panel; in a text being edited, Ctrl+K makes a link", async ({
  page,
}) => {
  await open(page);
  const a = await rect(page, 100, 100, 80, 60);
  await select(page, [a]);
  const asked = await stubSavePicker(page);
  // From a field of the properties panel.
  await field(page, "x").focus();
  await page.keyboard.press("Control+s");
  await expect.poll(asked).toBe(1);
  await field(page, "x").focus();
  await page.keyboard.press("Control+k");
  await expect(search(page)).toBeVisible();
  // From the search box itself.
  await page.keyboard.press("Control+s");
  await expect.poll(asked).toBe(2);
  await page.keyboard.press("Escape");
  await expect(search(page)).toBeHidden();

  // From a text being edited.
  const text = await run(page, "galatsa.text/insert", {
    x: 300,
    y: 300,
    w: 400,
    fontSize: 32,
    text: "hello",
  });
  await page.evaluate((id) => {
    (
      (window as unknown as Dev).galatsaDev.editor() as unknown as {
        editText(id: string): boolean;
      }
    ).editText(id);
  }, text);
  const editing = page.locator(".galatsa-text-edit");
  await expect(editing).toBeFocused();
  await page.keyboard.press("Control+s");
  await expect.poll(asked).toBe(3);
  // Ctrl+K there makes a link (docs/adr/0057); the toolbar's button still
  // opens the command search.
  await page.keyboard.press("Control+k");
  await expect(page.locator('[data-panel="galatsa.text/link"]')).toBeVisible();
  await expect(search(page)).toBeHidden();
  await editing.focus();
  await page.locator('.galatsa-toolbar button[data-id="editor.shell/search"]').click();
  await expect(search(page)).toBeVisible();
  // Only what runs while the text is edited: no tools, no Group.
  await page.keyboard.type("rectangle");
  await expect(search(page)).toContainText("No command has a name like that.");
  await search(page).locator("input").fill("bold");
  await page.keyboard.press("Enter");
  await expect(search(page)).toBeHidden();
  // The text has the keyboard back: typing goes into it.
  await expect(editing).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect(editing).toContainText("hello!");

  // Shift+F10 in the text: its element's menu.
  await page.keyboard.press("Shift+F10");
  const menu = page.locator(".galatsa-context-menu");
  await expect(menu).toBeVisible();
  await expect(menu).toContainText("Delete");
  await expect(editing).toHaveCount(0);
});

test("the colour in the toolbar over the selection can be set to none", async ({
  page,
}) => {
  await open(page);
  const a = await rect(page, 300, 300, 120, 80);
  await select(page, [a]);
  const bar = page.locator(".galatsa-selection-toolbar");
  await expect(bar).toBeVisible();
  const before = await steps(page);
  await bar.locator('[data-id="color"]').click();
  await page.locator(".galatsa-color-panel [data-none]").click();
  await expect.poll(() => steps(page)).toBe(before + 1);
  const fill = await page.evaluate((id) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as unknown as {
      doc: {
        getMap(name: string): {
          get(id: string): { get(key: string): { toJSON(): Record<string, unknown> } };
        };
      };
    };
    return editor.doc.getMap("elements").get(id).get("data").toJSON()["fill"];
  }, a);
  expect(fill).toBeNull();
});

test("Paste in the canvas's menu pastes at the point clicked", async ({ page }) => {
  const origin = await open(page);
  const a = await rect(page, 100, 100, 80, 60);
  await select(page, [a]);
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("Control+c");
  await select(page, []);
  await page.mouse.click(origin.x + 500, origin.y + 300, { button: "right" });
  const menu = page.locator(".galatsa-context-menu");
  await menu.getByRole("menuitem", { name: "Paste" }).click();
  await expect
    .poll(async () => (await ofType(page, "galatsa.shape/shape")).length)
    .toBe(2);
  const copy = (await ofType(page, "galatsa.shape/shape")).find((id) => id !== a)!;
  expect(await place(page, copy)).toEqual({ x: 500, y: 300 });
});
