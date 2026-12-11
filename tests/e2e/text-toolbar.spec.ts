// SPDX-License-Identifier: GPL-3.0-or-later

// The toolbar over a text while it is edited, and text boxes drawn with a
// drag (docs/adr/0052-text-toolbar-and-drawn-boxes.md), on the development
// page in a real browser. A drag with the text tool draws the box; its height
// stays, the box grows downwards when the text needs more, and a press in
// its empty part is a press in the text. The toolbar stands over the text
// with the style, the font, the size, the colour and the alignment, and
// buttons for bold, italic and lists; a choice gives the keyboard back to
// the text. Runs in the "chromium", "editor-firefox" and "editor-webkit"
// projects.

import { expect, test, type Page } from "@playwright/test";
import { delta, frames, openEmpty, textState, type Dev } from "./text-support.ts";

const editing = (page: Page) => page.locator(".galatsa-text-edit");
const toolbar = (page: Page) => page.locator(".galatsa-text-toolbar");

/** A text box's size and the plain keys of its data. */
async function boxOf(
  page: Page,
  id: string,
): Promise<{ w: number; h: number; data: Record<string, unknown> }> {
  return page.evaluate((elementId) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as {
      doc: {
        getMap(name: string): {
          get(id: string): {
            get(key: string): unknown;
          };
        };
      };
    };
    const record = editor.doc.getMap("elements").get(elementId);
    const size = record.get("size") as { w: number; h: number };
    const data = record.get("data") as { toJSON(): Record<string, unknown> };
    const plain: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data.toJSON()))
      if (key !== "text" && key !== "layout") plain[key] = value;
    return { w: size.w, h: size.h, data: plain };
  }, id);
}

/** How many steps there are to undo. */
async function undoSteps(page: Page): Promise<number> {
  return page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as unknown as {
      undo: { undoStack: unknown[] };
    };
    return editor.undo.undoStack.length;
  });
}

/** Makes a text box with a click of the text tool, and waits for its editing. */
async function clickBox(page: Page, x: number, y: number): Promise<string> {
  const surface = page.locator(".galatsa-canvas");
  const box = (await surface.boundingBox())!;
  await surface.focus();
  const before = (await textState(page)).texts.length;
  await page.keyboard.press("t");
  await page.mouse.click(box.x + x, box.y + y);
  await expect.poll(async () => (await textState(page)).texts.length).toBe(before + 1);
  await expect(editing(page)).toBeFocused();
  return (await textState(page)).editing!;
}

test("a text box drawn with a drag keeps its height and grows downwards", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  const surface = page.locator(".galatsa-canvas");
  const canvas = (await surface.boundingBox())!;
  const zoom = (await textState(page)).zoom;
  await surface.focus();
  await page.keyboard.press("t");
  await page.mouse.move(canvas.x + 200, canvas.y + 200);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 350, canvas.y + 300, { steps: 4 });
  // Nothing is made before the button is let go.
  expect((await textState(page)).texts).toHaveLength(0);
  await page.mouse.move(canvas.x + 500, canvas.y + 400, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await textState(page)).texts.length).toBe(1);
  await expect(editing(page)).toBeFocused();
  const id = (await textState(page)).editing!;
  const drawn = await boxOf(page, id);
  expect(drawn.w).toBeCloseTo(300 / zoom, 6);
  expect(drawn.h).toBeCloseTo(200 / zoom, 6);
  expect(drawn.data["minHeight"]).toBeCloseTo(200 / zoom, 6);
  // One undo step made it.
  expect((await textState(page)).undoSteps).toBe(1);

  // A press in the empty part of the box is in the text: the editing goes on.
  await page.mouse.click(canvas.x + 350, canvas.y + 380);
  await frames(page);
  expect((await textState(page)).editing).toBe(id);
  await expect(editing(page)).toBeFocused();

  // A little text: the box is as tall as it was drawn.
  await page.keyboard.type("one");
  expect((await boxOf(page, id)).h).toBeCloseTo(drawn.h, 6);
  // More than fits: it grows downwards, and its top stays.
  const top = (await editing(page).boundingBox())!.y;
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(`line ${i}`);
  }
  await expect.poll(async () => (await boxOf(page, id)).h).toBeGreaterThan(drawn.h * 1.2);
  expect((await editing(page).boundingBox())!.y).toBeCloseTo(top, 0);
  expect((await boxOf(page, id)).data["minHeight"]).toBeCloseTo(drawn.h, 6);
  // Shorter again: back to the height drawn.
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("short");
  await expect.poll(async () => (await boxOf(page, id)).h).toBeCloseTo(drawn.h, 6);

  // Escape ends the editing; the box stays as it was drawn.
  await page.keyboard.press("Escape");
  await expect(editing(page)).toHaveCount(0);
  const state = await textState(page);
  expect(state.selection).toEqual([id]);
  expect(state.texts[0]!.text).toBe("short\n");
  expect(state.texts[0]!.h).toBeCloseTo(drawn.h, 6);
  expect(errors).toEqual([]);
});

test("a drawn text box left empty is taken back, and a click makes one that follows its text", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  const surface = page.locator(".galatsa-canvas");
  const canvas = (await surface.boundingBox())!;
  await surface.focus();
  await page.keyboard.press("t");
  await page.mouse.move(canvas.x + 200, canvas.y + 200);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 450, canvas.y + 350, { steps: 4 });
  await page.mouse.up();
  await expect(editing(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(editing(page)).toHaveCount(0);
  const empty = await textState(page);
  expect(empty.texts).toEqual([]);
  expect(empty.undoSteps).toBe(0);

  const id = await clickBox(page, 200, 200);
  const made = await boxOf(page, id);
  expect(made.data["minHeight"]).toBeUndefined();
  await page.keyboard.type("one");
  const one = (await boxOf(page, id)).h;
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await expect.poll(async () => (await boxOf(page, id)).h).toBeGreaterThan(one * 1.9);
  expect(errors).toEqual([]);
});

test("the toolbar over the text changes the style, the font, the size, the colour and the alignment", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  await expect(toolbar(page)).toHaveCount(0);
  const id = await clickBox(page, 300, 300);
  const bar = toolbar(page);
  await expect(bar).toBeVisible();
  // It stands over the text, and does not cover it.
  await frames(page);
  const barBox = (await bar.boundingBox())!;
  const textBox = (await editing(page).boundingBox())!;
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(textBox.y);

  // The style: a choice, and the keyboard is the text's again.
  await bar.locator('[data-field="style"]').selectOption({ label: "Title" });
  await expect.poll(async () => (await boxOf(page, id)).data["style"]).toBe("title");
  await expect(editing(page)).toBeFocused();
  await page.keyboard.type("Hello world");
  expect((await textState(page)).texts[0]!.text).toBe("Hello world\n");
  await expect(bar.locator('[data-field="style"]')).toHaveValue("0");
  // The toolbar is still over the text, which is taller now.
  await frames(page);
  const after = (await bar.boundingBox())!;
  expect(after.y + after.height).toBeLessThanOrEqual(
    (await editing(page).boundingBox())!.y,
  );

  // The font and the alignment.
  await bar.locator('[data-field="fontFamily"]').selectOption({ index: 1 });
  await expect.poll(async () => (await boxOf(page, id)).data["fontFamily"]).toBe("serif");
  await expect(editing(page)).toBeFocused();
  await bar.locator('[data-field="align"]').selectOption({ label: "Centre" });
  await expect.poll(async () => (await boxOf(page, id)).data["align"]).toBe("center");
  await expect(editing(page)).toHaveCSS("text-align", "center");

  // The size with only a caret: typed, set with Enter, the keyboard is the
  // text's again, and what is typed next has it, in the typing's step
  // (docs/adr/0070-character-sizes.md).
  const size = bar.locator('[data-field="fontSize"]');
  const stepsBefore = await undoSteps(page);
  await size.fill("48");
  await size.press("Enter");
  await expect(editing(page)).toBeFocused();
  // Nothing written yet (the field losing the keyboard sets nothing either).
  expect(await undoSteps(page)).toBe(stepsBefore);
  expect((await boxOf(page, id)).data["fontSize"]).toBeUndefined();
  await page.keyboard.type("!");
  expect((await textState(page)).texts[0]!.text).toBe("Hello world!\n");
  const sized = (await delta(page, id)) as { insert: string; attributes?: object }[];
  expect(sized[1]!.insert).toBe("!");
  // A factor of the title's size, 64.
  expect(sized[1]!.attributes).toEqual({ size: 48 / 64 });
  await expect(size).toHaveValue("48");

  // A colour with nothing selected is the whole box's.
  await bar.locator('[data-id="field-color"]').click();
  await page.locator('.galatsa-color-panel [data-palette="3"]').click();
  await expect(page.locator(".galatsa-color-panel")).toHaveCount(0);
  const boxColor = (await boxOf(page, id)).data["color"];
  expect(typeof boxColor).toBe("string");
  expect(await delta(page, id)).toEqual(sized);
  await expect(editing(page)).toBeFocused();

  // With characters selected, it is theirs alone.
  // (The text wraps at this size, so the selection is set, not made with keys.)
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as {
      services: { text: { select(index: number, length: number): void } };
    };
    editor.services.text.select(0, 5);
  });
  await bar.locator('[data-id="field-color"]').click();
  await page.locator('.galatsa-color-panel [data-palette="5"]').click();
  await expect.poll(async () => (await delta(page, id)).length).toBe(4);
  const colored = (await delta(page, id)) as {
    insert: string;
    attributes?: { color?: string };
  }[];
  expect(colored[0]!.insert).toBe("Hello");
  expect(colored[0]!.attributes?.color).toBe("palette:5");
  expect(colored[0]!.attributes?.color).not.toBe(boxColor);
  expect(colored[1]).toEqual({ insert: " world" });
  expect((await boxOf(page, id)).data["color"]).toBe(boxColor);
  await expect(editing(page)).toBeFocused();

  // Escape from a control of the toolbar gives the keyboard back to the text.
  await bar.locator('[data-field="fontSize"]').focus();
  await page.keyboard.press("Escape");
  await expect(editing(page)).toBeFocused();
  expect((await textState(page)).editing).toBe(id);

  // Escape in the text ends the editing, and the toolbar goes.
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await expect(page.locator(".galatsa-selection-toolbar")).toBeVisible();
  expect(errors).toEqual([]);
});

test("the toolbar's buttons make the selection bold and italic and the paragraph a list", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  const id = await clickBox(page, 300, 300);
  const bar = toolbar(page);
  const bold = bar.locator('[data-id="galatsa.text/bold"]');
  const italic = bar.locator('[data-id="galatsa.text/italic"]');
  const bullets = bar.locator('[data-id="galatsa.text/bullets"]');
  const numbers = bar.locator('[data-id="galatsa.text/numbers"]');

  // In a box with no text yet, bold is the whole box's: what is typed is bold.
  await expect(bold).toBeEnabled();
  await expect(bold).toHaveAttribute("aria-pressed", "false");
  await bold.click();
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await expect(editing(page)).toBeFocused();
  await page.keyboard.type("Bold words");
  expect((await boxOf(page, id)).data["bold"]).toBe(true);
  expect(await delta(page, id)).toEqual([{ insert: "Bold words\n" }]);
  await expect(editing(page)).toHaveCSS("font-weight", "700");

  // A selection: the button takes bold off it, and shows what the caret is in.
  await page.keyboard.press("Shift+Home");
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await bold.click();
  await expect
    .poll(() => delta(page, id))
    .toEqual([{ insert: "Bold words", attributes: { bold: false } }, { insert: "\n" }]);
  await expect(bold).toHaveAttribute("aria-pressed", "false");
  // The selection is still there: italic goes on the same characters.
  await expect(editing(page)).toBeFocused();
  await italic.click();
  await expect
    .poll(() => delta(page, id))
    .toEqual([
      { insert: "Bold words", attributes: { bold: false, italic: true } },
      { insert: "\n" },
    ]);
  await expect(italic).toHaveAttribute("aria-pressed", "true");

  // Lists, for the paragraph the caret is in; one takes the other's place.
  await page.keyboard.press("End");
  await bullets.click();
  await expect
    .poll(async () => (await delta(page, id)).at(-1))
    .toEqual({ insert: "\n", attributes: { list: "bullet" } });
  await expect(bullets).toHaveAttribute("aria-pressed", "true");
  await numbers.click();
  await expect
    .poll(async () => (await delta(page, id)).at(-1))
    .toEqual({ insert: "\n", attributes: { list: "ordered" } });
  await expect(bullets).toHaveAttribute("aria-pressed", "false");
  await expect(numbers).toHaveAttribute("aria-pressed", "true");
  // Typing goes on in the text, and each press was one undo step.
  await expect(editing(page)).toBeFocused();
  await page.keyboard.type("!");
  expect((await textState(page)).texts[0]!.text).toBe("Bold words!\n");
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(async () => (await delta(page, id)).at(-1))
    .toEqual({ insert: "\n", attributes: { list: "bullet" } });
  expect(errors).toEqual([]);
});

test("the style in the toolbar is the caret's paragraph's: several styles in one text box", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  const id = await clickBox(page, 300, 300);
  await page.keyboard.type("Heading");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Some body text");
  await page.keyboard.press("Enter");
  await page.keyboard.type("More");
  const bar = toolbar(page);
  const style = bar.locator('[data-field="style"]');
  const select = (index: number) =>
    page.evaluate((at) => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as {
        services: { text: { select(index: number, length: number): void } };
      };
      editor.services.text.select(at, 0);
    }, index);
  const lines = (await boxOf(page, id)).h;

  // The caret in the first paragraph: Title is that paragraph's alone.
  await select(2);
  const steps = await undoSteps(page);
  await style.selectOption({ label: "Title" });
  await expect
    .poll(async () => JSON.stringify(await delta(page, id)))
    .toContain('"style":"title"');
  expect(await undoSteps(page)).toBe(steps + 1);
  expect((await boxOf(page, id)).data["style"]).toBe("body");
  await expect(editing(page)).toBeFocused();
  // Taller: one line of the title's size instead of the body's.
  await expect
    .poll(async () => (await boxOf(page, id)).h)
    .toBeCloseTo(lines + ((64 - 24) * 1.2 * lines) / (3 * 24 * 1.2), 0);
  // The editing element shows the paragraph in its size.
  const sizes = await editing(page).evaluate((el) =>
    [...el.children].map((child) => parseFloat(getComputedStyle(child).fontSize)),
  );
  expect(sizes[0]! / sizes[1]!).toBeCloseTo(64 / 24, 2);
  expect(sizes[1]).toBe(sizes[2]);
  // The field shows the caret's paragraph's style.
  await expect(style.locator("option:checked")).toHaveText("Title");
  await select(12);
  await expect(style.locator("option:checked")).toHaveText("Body text");

  // The text drawn after the editing: its lines are stored for the
  // paragraphs' styles, and the box is as tall as they are.
  await page.keyboard.press("Escape");
  await frames(page);
  const drawn = await page.evaluate((elementId) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as {
      doc: { getMap(name: string): { get(id: string): { get(key: string): unknown } } };
    };
    const data = editor.doc.getMap("elements").get(elementId).get("data") as {
      toJSON(): { layout?: { h: number; lines: number[][] } };
    };
    return data.toJSON().layout ?? null;
  }, id);
  expect(drawn).not.toBeNull();
  expect(drawn!.lines.length).toBe(3);
  // Stored in reference pixels of the body's size: the title's line is taller.
  const tops = drawn!.lines.map((line) => line[1]!);
  expect(tops[1]! - tops[0]!).toBeCloseTo((64 * 1.2 * 1000) / 24, -1);
  expect(errors).toEqual([]);
});

test("a right click in the text being edited gives its menu: the clipboard, the styles and the buttons", async ({
  page,
  browserName,
}) => {
  const errors = await openEmpty(page);
  const id = await clickBox(page, 300, 300);
  await page.keyboard.type("Hello world");
  const menu = page.locator(".galatsa-context-menu");
  const item = (key: string) => menu.locator(`[data-key='${key}']`);
  const openMenu = async () => {
    const box = (await editing(page).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {
      button: "right",
    });
    await expect(menu).toBeVisible();
  };

  // Nothing selected: nothing to cut or copy; Body text is checked.
  await openMenu();
  await expect(item("cut")).toBeDisabled();
  await expect(item('style:"body"')).toHaveAttribute("aria-checked", "true");
  await expect(item('style:"title"')).toHaveAttribute("aria-checked", "false");
  await expect(item("galatsa.text/bold")).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  // The text has the keys back, and is still edited.
  await expect(editing(page)).toBeFocused();

  // All of it selected: bold goes on the characters.
  await page.keyboard.press("ControlOrMeta+a");
  await openMenu();
  await expect(item("cut")).toBeEnabled();
  await item("galatsa.text/bold").click();
  await expect(menu).toHaveCount(0);
  await expect
    .poll(() => delta(page, id))
    .toEqual([{ insert: "Hello world", attributes: { bold: true } }, { insert: "\n" }]);
  await expect(editing(page)).toBeFocused();

  // A style: the one paragraph is the whole box, so it is the box's.
  await openMenu();
  await expect(item("galatsa.text/bold")).toHaveAttribute("aria-checked", "true");
  await item('style:"title"').click();
  await expect.poll(async () => (await boxOf(page, id)).data["style"]).toBe("title");
  await expect(editing(page)).toBeFocused();

  // Cut takes the selection away, and paste brings it back where the
  // browser lets the page read the clipboard.
  if (browserName === "chromium")
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.keyboard.press("ControlOrMeta+a");
  await openMenu();
  await item("cut").click();
  await expect.poll(async () => (await textState(page)).texts[0]!.text).toBe("\n");
  await expect(editing(page)).toBeFocused();
  if (browserName === "chromium") {
    await openMenu();
    await item("paste").click();
    await expect
      .poll(async () => (await textState(page)).texts[0]!.text)
      .toBe("Hello world\n");
  }
  // Shift and a right click give the browser's own menu: not the program's.
  const box = (await editing(page).boundingBox())!;
  await page.keyboard.down("Shift");
  await page.mouse.click(box.x + 5, box.y + 5, { button: "right" });
  await page.keyboard.up("Shift");
  await expect(menu).toHaveCount(0);
  expect(errors).toEqual([]);
});
