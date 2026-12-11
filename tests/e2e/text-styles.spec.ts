// SPDX-License-Identifier: GPL-3.0-or-later

// The presentation's text styles (docs/adr/0023), in the editor's page:
//
// - the style is the first field of a text's properties; "Change the style…"
//   opens the style's panel, where a change of the size changes every text of
//   the style, with new line breaks and heights, as one undo step;
// - what a text sets itself wins over its style, the style can be updated
//   from it, and it is reset to the style, all with the keyboard;
// - after a change of a style, a text looks the same drawn, edited and
//   presented.

import { expect, test, type Locator, type Page } from "@playwright/test";
import { frames, openEmpty, type Dev, type DevEditor } from "./text-support.ts";

const LONG = "A title long enough to wrap over lines";

interface Shown {
  readonly h: number;
  readonly fontSize: number;
  readonly fontFamily: string;
  readonly own: Record<string, unknown>;
}

/** Runs a command in the page's editor. */
async function run(page: Page, command: string, args?: unknown): Promise<unknown> {
  return page.evaluate(
    ([c, a]) => {
      const outcome = ((window as unknown as Dev).galatsaDev.editor() as DevEditor).run(
        c as string,
        a,
      );
      if (!outcome.ok) throw new Error(`${String(c)} was refused`);
      return outcome.value ?? null;
    },
    [command, args] as const,
  );
}

/** A text's height, its font size as drawn and what it sets itself. */
async function shown(page: Page, id: string): Promise<Shown> {
  return page.evaluate((elementId) => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as DevEditor & {
      host: {
        elementType(type: string): {
          view: { read(d: unknown, v: number, r: () => void, s: unknown): unknown };
        };
      };
    };
    const record = editor.doc.getMap("elements").get(elementId) as unknown as {
      get(key: string): unknown;
      toJSON(): { size: { h: number }; data: Record<string, unknown> };
    };
    const json = record.toJSON();
    const settings = editor.doc.getMap("settings") as unknown as {
      get(key: string): unknown;
    };
    const model = editor.host.elementType("galatsa.text/text").view.read(
      json.data,
      1,
      () => {},
      (key: string) => settings.get(key),
    ) as {
      fontSize: number;
      fontFamily: string;
      own: Record<string, unknown>;
    };
    return {
      h: json.size.h,
      fontSize: model.fontSize,
      fontFamily: model.fontFamily,
      own: model.own,
    };
  }, id);
}

async function steps(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      ((window as unknown as Dev).galatsaDev.editor() as DevEditor).undo.undoStack.length,
  );
}

async function select(page: Page, ids: string[]): Promise<void> {
  await page.evaluate(
    (list) =>
      (
        (window as unknown as Dev).galatsaDev.editor() as DevEditor
      ).services.selection.set(list),
    ids,
  );
}

/** A title text at scale 1, its top-left corner at (x, y), `w` wide. */
async function title(page: Page, x: number, y: number, w: number, text: string) {
  return (await run(page, "galatsa.text/insert", {
    x,
    y,
    w,
    text,
    style: "title",
    scale: 1,
  })) as string;
}

/** Presses Tab until `target` has the keyboard focus (at most `max` times). */
async function tabTo(page: Page, target: Locator, max = 30): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

/**
 * Where the red text is in a picture: the box around its pixels, and how
 * many lines (bands of rows with red in them) there are.
 */
async function redInk(
  page: Page,
  png: Buffer,
): Promise<{ count: number; w: number; h: number; lines: number }> {
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const rows: boolean[] = [];
    for (let y = 0; y < canvas.height; y++) {
      rows[y] = false;
      for (let x = 0; x < canvas.width; x++) {
        const i = (y * canvas.width + x) * 4;
        if (d[i]! > 140 && d[i + 1]! < 90 && d[i + 2]! < 90) {
          count++;
          rows[y] = true;
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
      }
    }
    // Lines: bands of red rows, a gap of a few rows between them.
    let lines = 0;
    let gap = Infinity;
    for (const row of rows) {
      if (row) {
        if (gap > 3) lines++;
        gap = 0;
      } else gap++;
    }
    return { count, w: maxX - minX + 1, h: maxY - minY + 1, lines };
  }, png.toString("base64"));
}

test("changing a style changes every text of it, with new line breaks, as one undo step", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  await page.evaluate(() =>
    ((window as unknown as Dev).galatsaDev.editor() as DevEditor).services.camera.set({
      space: null,
      cx: 300,
      cy: 200,
      zoom: 1,
    }),
  );
  const a = await title(page, 0, 0, 600, LONG);
  const b = await title(page, 0, 300, 600, "Short");
  const body = (await run(page, "galatsa.text/insert", {
    x: 0,
    y: 450,
    text: "Body text",
    scale: 1,
  })) as string;
  const before = { a: await shown(page, a), b: await shown(page, b) };
  const bodyBefore = await shown(page, body);
  expect(before.a.fontSize).toBe(64);
  const linesBefore = Math.round(before.a.h / (64 * 1.2));
  expect(linesBefore).toBeGreaterThanOrEqual(2);

  // The style is the first field of the text's properties.
  await select(page, [a]);
  const properties = page.locator(".galatsa-properties");
  await expect(
    properties.locator('section[data-type="galatsa.text/text"] .field').first(),
  ).toHaveAttribute("data-key", "style");
  const styleField = properties.locator('[data-key="style"] select');
  await expect(styleField.locator("option:checked")).toHaveText("Title");

  // "Change the style…" opens the styles' panel on the text's style.
  await properties.getByRole("button", { name: "Change the style…" }).click();
  const panel = page.locator('[data-panel="galatsa.text/styles"]');
  await expect(panel.getByRole("heading", { name: "Text styles" })).toBeVisible();
  await expect(panel.locator('[data-key="style"] select option:checked')).toHaveText(
    "Title",
  );
  const size = panel.locator('[data-key="fontSize"] input');
  await expect(size).toHaveValue("64");

  const stepsBefore = await steps(page);
  await size.fill("96");
  await size.press("Enter");
  await expect.poll(async () => (await shown(page, b)).fontSize).toBe(96);
  expect(await steps(page)).toBe(stepsBefore + 1);
  const after = { a: await shown(page, a), b: await shown(page, b) };
  expect(after.a.fontSize).toBe(96);
  // New line breaks, and heights that follow them.
  const linesAfter = Math.round(after.a.h / (96 * 1.2));
  expect(linesAfter).toBeGreaterThan(linesBefore);
  expect(after.a.h).toBeCloseTo(linesAfter * 96 * 1.2, 0);
  expect(after.b.h).toBeCloseTo(96 * 1.2, 0);
  expect(await shown(page, body)).toEqual(bodyBefore);

  // One undo step takes all of it back.
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await shown(page, a)).fontSize).toBe(64);
  expect(await shown(page, a)).toEqual(before.a);
  expect(await shown(page, b)).toEqual(before.b);
  await expect(size).toHaveValue("64");

  // A font of a later version is shown as another value, as in the properties.
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as DevEditor;
    const settings = editor.doc.getMap("settings") as unknown as {
      set(key: string, value: unknown): void;
    };
    editor.doc.transact(
      () => settings.set("galatsa.text.style.title.fontFamily", "handwriting"),
      "galatsa:local",
    );
  });
  await expect(panel.locator('[data-key="fontFamily"] select option:checked')).toHaveText(
    "Another value",
  );
  await expect(
    properties.locator('[data-key="fontFamily"] select option:checked'),
  ).toHaveText("Another value");

  // The panel closes with its button.
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("what a text sets itself wins, updates its style and is reset, with the keyboard", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  const a = await title(page, 0, 0, 600, "First");
  const b = await title(page, 0, 200, 600, "Second");
  await select(page, [a]);
  const properties = page.locator(".galatsa-properties");
  const styleField = properties.locator('[data-key="style"] select');
  await styleField.focus();

  // No size for a text selected as a whole: the users decided that a size
  // is set only in the text (docs/adr/0070-character-sizes.md).
  await expect(properties.locator('[data-key="fontSize"]')).toHaveCount(0);
  // The font set on the text: it wins over the style.
  const family = properties.locator('[data-key="fontFamily"] select');
  await tabTo(page, family);
  await family.selectOption({ label: "Serif (Noto Serif)" });
  await expect
    .poll(async () => (await shown(page, a)).own)
    .toEqual({ fontFamily: "serif" });
  expect((await shown(page, b)).fontFamily).toBe("sans");
  // A change of the style does not reach what the text set itself.
  await run(page, "galatsa.text/change-style", {
    ids: [],
    key: "title.fontFamily",
    value: "mono",
  });
  expect((await shown(page, a)).fontFamily).toBe("serif");
  expect((await shown(page, b)).fontFamily).toBe("mono");

  // "Update the style from this text": every text of the style takes it.
  const update = properties.getByRole("button", {
    name: "Update the style from this text",
  });
  await tabTo(page, update);
  const before = await steps(page);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await shown(page, b)).fontFamily).toBe("serif");
  expect(await steps(page)).toBe(before + 1);
  expect(await shown(page, a)).toMatchObject({ fontFamily: "serif", own: {} });
  await expect(update).toBeDisabled();

  // A colour and italic set on the text, then "Reset to the style".
  await run(page, "galatsa.text/set-style", { ids: [a], key: "color", value: "#ff0000" });
  await run(page, "galatsa.text/set-style", { ids: [a], key: "italic", value: true });
  const reset = properties.getByRole("button", { name: "Reset to the style" });
  await expect(reset).toBeEnabled();
  await styleField.focus();
  await tabTo(page, reset);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await shown(page, a)).own).toEqual({});
  await expect(reset).toBeDisabled();

  // The style chosen with the keyboard: body text.
  await styleField.focus();
  await styleField.selectOption({ label: "Body text" });
  await expect.poll(async () => (await shown(page, a)).fontSize).toBe(24);
  expect(errors).toEqual([]);
});

test("a change of the style while the text is edited shows in the editing element, with the box's height", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  await page.evaluate(() =>
    ((window as unknown as Dev).galatsaDev.editor() as DevEditor).services.camera.set({
      space: null,
      cx: 300,
      cy: 200,
      zoom: 1,
    }),
  );
  const id = await title(page, 0, 0, 600, LONG);
  await page.evaluate(
    (elementId) =>
      ((window as unknown as Dev).galatsaDev.editor() as DevEditor).editText(elementId),
    id,
  );
  const editing = page.locator(".galatsa-text-edit");
  await expect(editing).toBeFocused();
  const before = await shown(page, id);
  const stepsBefore = await steps(page);
  // As the style's panel does, while the text keeps the keyboard.
  await run(page, "galatsa.text/change-style", {
    ids: [],
    key: "title.fontSize",
    value: 96,
  });
  await frames(page);
  await expect(editing).toBeFocused();
  const after = await shown(page, id);
  expect(after.fontSize).toBe(96);
  expect(after.h).toBeGreaterThan(before.h);
  expect(await steps(page)).toBe(stepsBefore + 1);
  // At zoom 1 a world unit is a CSS pixel: the editing element is as tall as the box.
  const edited = await editing.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.abs(edited - after.h)).toBeLessThanOrEqual(2);
  const font = await editing.evaluate((el) => {
    const span = el.querySelector("span");
    return span === null ? "" : getComputedStyle(span).fontWeight;
  });
  expect(font).toBe("700");
  // Typing goes on in the new style, and leaves the height as it is.
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("s");
  await expect.poll(async () => (await shown(page, id)).h).toBeCloseTo(after.h, 0);
  await page.keyboard.press("Escape");
  await expect(editing).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("after a change of a style, a text looks the same drawn, edited and presented", async ({
  page,
}, info) => {
  const errors = await openEmpty(page);
  await page.addStyleTag({
    // The caret and the toolbar over the text are not part of the comparison.
    content:
      ".galatsa-text-edit { caret-color: transparent !important; }" +
      ".galatsa-text-toolbar { visibility: hidden !important; }",
  });
  await page.evaluate(() =>
    ((window as unknown as Dev).galatsaDev.editor() as DevEditor).services.camera.set({
      space: null,
      cx: 300,
      cy: 120,
      zoom: 1,
    }),
  );
  const id = await title(page, 0, 0, 600, `${LONG}, and further still`);
  // The style changes: red, italic, larger, serif, centred.
  for (const [key, value] of [
    ["color", "#d00000"],
    ["italic", true],
    ["fontSize", 56],
    ["fontFamily", "serif"],
    ["align", "center"],
  ] as const)
    await run(page, "galatsa.text/change-style", { ids: [], key: `title.${key}`, value });
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as DevEditor;
    editor.services.selection.set([]);
    editor.renderer.setOverlay(null);
  });
  await frames(page);
  const canvas = page.locator(".galatsa-canvas canvas").first();
  const drawn = await canvas.screenshot();
  const drawnInk = await redInk(page, drawn);
  expect(drawnInk.count).toBeGreaterThan(500);
  expect(drawnInk.lines).toBeGreaterThanOrEqual(2);

  // Edited: the browser's editing element shows the text in the new style.
  await page.evaluate(
    (elementId) =>
      ((window as unknown as Dev).galatsaDev.editor() as DevEditor).editText(elementId),
    id,
  );
  await expect(page.locator(".galatsa-text-edit")).toBeFocused();
  await frames(page);
  const edited = await page.screenshot({ clip: (await canvas.boundingBox())! });
  const editedInk = await redInk(page, edited);
  await info.attach("drawn", { body: drawn, contentType: "image/png" });
  await info.attach("edited", { body: edited, contentType: "image/png" });
  expect(editedInk.lines).toBe(drawnInk.lines);
  expect(Math.abs(editedInk.w - drawnInk.w)).toBeLessThanOrEqual(3);
  expect(Math.abs(editedInk.h - drawnInk.h)).toBeLessThanOrEqual(3);
  expect(Math.abs(editedInk.count - drawnInk.count) / drawnInk.count).toBeLessThan(0.08);
  await page.keyboard.press("Escape");
  await expect(page.locator(".galatsa-text-edit")).toHaveCount(0);

  // Presented: a slide of what is seen, drawn by the player.
  await run(page, "galatsa.routes/add-stop-from-view");
  await page.locator(".galatsa-canvas").focus();
  await page.keyboard.press("F5");
  await expect(page.locator(".galatsa-player")).toBeVisible();
  const stage = page.locator(".galatsa-player .gp-stage canvas").first();
  await expect
    .poll(async () => (await redInk(page, await stage.screenshot())).count)
    .toBeGreaterThan(500);
  await frames(page);
  const presented = await stage.screenshot();
  await info.attach("presented", { body: presented, contentType: "image/png" });
  const presentedInk = await redInk(page, presented);
  // The same lines, the same shape (the presentation may show it at another
  // size: the slide is fitted into the screen).
  expect(presentedInk.lines).toBe(drawnInk.lines);
  expect(
    Math.abs(presentedInk.w / presentedInk.h - drawnInk.w / drawnInk.h) /
      (drawnInk.w / drawnInk.h),
  ).toBeLessThan(0.05);
  const fullscreen = () =>
    page.evaluate(
      () => document.fullscreenElement?.classList.contains("galatsa-player") ?? false,
    );
  if (await fullscreen()) {
    await page.keyboard.press("Escape");
    await expect.poll(fullscreen).toBe(false);
  }
  await page.keyboard.press("Escape");
  await expect(page.locator(".galatsa-player")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("styles the user adds: made, named and given to a text in the styles' panel, and removed", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  await page.evaluate(() =>
    (
      (window as unknown as Dev).galatsaDev.editor() as DevEditor & {
        services: { mode: { set(mode: string): void } };
      }
    ).services.mode.set("advanced"),
  );
  const a = await title(page, 0, 0, 600, "Quoted");
  await select(page, [a]);
  const properties = page.locator(".galatsa-properties");
  await properties.getByRole("button", { name: "Change the style…" }).click();
  const panel = page.locator('[data-panel="galatsa.text/styles"]');
  await expect(panel.locator('[data-key="name"] input')).toHaveValue("Title");

  // A new style, named and changed in the panel: one step each.
  const before = await steps(page);
  await panel.getByRole("button", { name: "New style" }).click();
  await expect.poll(() => steps(page)).toBe(before + 1);
  await expect(panel.locator('[data-key="style"] select option:checked')).toHaveText(
    "New style",
  );
  const name = panel.locator('[data-key="name"] input');
  await name.fill("Quote");
  await name.press("Enter");
  await expect(panel.locator('[data-key="style"] select option:checked')).toHaveText(
    "Quote",
  );
  const size = panel.locator('[data-key="fontSize"] input');
  await size.fill("30");
  await size.press("Enter");

  // Given to the text from its properties, where it is listed by its name.
  const styleField = properties.locator('[data-key="style"] select');
  await styleField.selectOption({ label: "Quote" });
  await expect.poll(async () => (await shown(page, a)).fontSize).toBe(30);
  await size.fill("36");
  await size.press("Enter");
  await expect.poll(async () => (await shown(page, a)).fontSize).toBe(36);

  // Removed: the text keeps its look; the style is offered no more, but
  // still named where it is the text's.
  await panel.getByRole("button", { name: "Remove the style" }).click();
  await expect(panel.locator('[data-key="style"] select option:checked')).toHaveText(
    "Body text",
  );
  await expect(panel.locator('[data-key="style"] select option')).toHaveText([
    "Title",
    "Subtitle",
    "Body text",
  ]);
  expect((await shown(page, a)).fontSize).toBe(36);
  await expect(styleField.locator("option:checked")).toHaveText("Quote");
  expect(errors).toEqual([]);
});
