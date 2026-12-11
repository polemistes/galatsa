// SPDX-License-Identifier: GPL-3.0-or-later

// The size of selected characters (docs/adr/0070-character-sizes.md), in
// the development page in a real browser. A word of a heading selected and
// given a size in the toolbar over the text: only that word changes, in the
// editing element, in the drawn text after editing (the line as tall as the
// word, the box as tall as its lines), without the text moving when editing
// starts or ends, and after the presentation is saved and opened again,
// drawn by its stored lines. One undo step, undone and redone with the keys.
// With only a caret, the size is for what is typed next. A text selected as
// a whole has no size field. Runs in the "chromium", "editor-firefox" and
// "editor-webkit" projects.

import { expect, test, type Page } from "@playwright/test";
import {
  delta,
  difference,
  frames,
  openEmpty,
  type Dev,
  type DevEditor,
} from "./text-support.ts";

const editing = (page: Page) => page.locator(".galatsa-text-edit");
const toolbar = (page: Page) => page.locator(".galatsa-text-toolbar");

interface Drawn {
  readonly lines: readonly {
    readonly text: string;
    readonly top: number;
    readonly height: number;
    readonly baseline: number;
    readonly fontSize: number;
    readonly fragments: readonly {
      readonly text: string;
      readonly x: number;
      readonly fontSize: number;
    }[];
  }[];
  readonly height: number;
  readonly stored: boolean;
}

type PageEditor = DevEditor & {
  renderer: DevEditor["renderer"] & { drawnText(id: string): Drawn | null };
  services: DevEditor["services"] & {
    text: { select(index: number, length: number): void };
  };
};

async function withEditor<T, A>(
  page: Page,
  fn: (editor: PageEditor, arg: A) => T,
  arg: A,
): Promise<T> {
  return page.evaluate(
    ([source, a]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as PageEditor;
      return (new Function(`return (${source as string})`)() as typeof fn)(
        editor,
        a as A,
      );
    },
    [fn.toString(), arg] as const,
  );
}

async function drawn(page: Page, id: string): Promise<Drawn> {
  await frames(page);
  await page.evaluate(() => document.fonts.ready);
  await frames(page);
  const out = await withEditor(
    page,
    (editor, elementId) => editor.renderer.drawnText(elementId),
    id,
  );
  if (out === null) throw new Error("no text drawn");
  return out;
}

async function boxHeight(page: Page, id: string): Promise<number> {
  return withEditor(
    page,
    (editor, elementId) => editor.doc.getMap("elements").get(elementId).toJSON().size.h,
    id,
  );
}

async function steps(page: Page): Promise<number> {
  return withEditor(page, (editor) => editor.undo.undoStack.length, null);
}

/** A heading paragraph ("A big heading", 64) over body text (24), being edited. */
async function headingAndBody(page: Page): Promise<string> {
  const id = await withEditor(
    page,
    (editor) => {
      editor.services.camera.set({ space: null, cx: 350, cy: 150, zoom: 1 });
      const made = editor.run("galatsa.text/insert", {
        x: 0,
        y: 0,
        w: 700,
        scale: 1,
        text: "A big heading\nSome body text",
      });
      const elementId = made.value as string;
      editor.editText(elementId);
      // The first paragraph a heading.
      editor.services.text.select(0, 0);
      editor.run("galatsa.text/set-style", {
        ids: [elementId],
        key: "style",
        value: "title",
      });
      return elementId;
    },
    null,
  );
  await expect(editing(page)).toBeFocused();
  return id;
}

test("a word of a heading gets its own size: edited, drawn, saved and opened", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const errors = await openEmpty(page);
  const id = await headingAndBody(page);
  await withEditor(page, (editor) => editor.services.text.select(2, 3), null);
  const size = toolbar(page).locator('[data-field="fontSize"]');
  await expect(size).toHaveValue("64");
  const before = await steps(page);
  await size.fill("96");
  await size.press("Enter");
  await expect
    .poll(() => delta(page, id))
    .toEqual([
      { insert: "A " },
      { insert: "big", attributes: { size: 1.5 } },
      { insert: " heading" },
      { insert: "\n", attributes: { style: "title" } },
      { insert: "Some body text\n" },
    ]);
  expect(await steps(page)).toBe(before + 1);
  await expect(editing(page)).toBeFocused();
  await expect(size).toHaveValue("96");
  // The editing element shows only that word larger.
  const shown = await editing(page).evaluate((el) =>
    [...el.querySelectorAll("span")]
      .filter((s) => s.textContent !== "")
      .map((s) => [s.textContent, parseFloat(getComputedStyle(s).fontSize)] as const),
  );
  const px = new Map(shown);
  expect(px.get("big")! / px.get("A ")!).toBeCloseTo(1.5, 2);
  expect(px.get(" heading")).toBe(px.get("A "));
  // The box is as tall as a line of the word and a line of body text.
  await expect.poll(() => boxHeight(page, id)).toBeCloseTo((96 + 24) * 1.2, 0);

  // Ending the editing: the text does not move, and is drawn as it was shown.
  await page.addStyleTag({
    // The caret, the toolbar and the outlines are not part of the comparison.
    content:
      ".galatsa-text-edit { caret-color: transparent !important; }" +
      ".galatsa-text-toolbar { visibility: hidden !important; }",
  });
  const surface = page.locator(".galatsa-canvas");
  const box = (await surface.boundingBox())!;
  // Inside the box: the editing outline around it is drawn only while editing.
  const corners = await withEditor(
    page,
    (editor, elementId) =>
      (
        editor.renderer as unknown as {
          screenBounds(i: string): { corners: { x: number; y: number }[] } | null;
        }
      ).screenBounds(elementId)!.corners,
    id,
  );
  const clip = {
    x: box.x + corners[0]!.x + 3,
    y: box.y + corners[0]!.y + 3,
    width: corners[2]!.x - corners[0]!.x - 6,
    height: corners[2]!.y - corners[0]!.y - 6,
  };
  await withEditor(
    page,
    (editor) => {
      editor.services.text.select(0, 0);
      editor.renderer.setOverlay(null);
    },
    null,
  );
  await frames(page);
  const edited = await page.screenshot({ clip });
  await page.keyboard.press("Escape");
  await expect(editing(page)).toHaveCount(0);
  await withEditor(
    page,
    (editor) => {
      editor.services.selection.set([]);
      editor.renderer.setOverlay(null);
    },
    null,
  );
  await frames(page);
  const shownDrawn = await page.screenshot({ clip });
  await info.attach("edited", { body: edited, contentType: "image/png" });
  await info.attach("drawn", { body: shownDrawn, contentType: "image/png" });
  const d = await difference(page, shownDrawn, edited);
  expect(d.ink).toBeGreaterThan(300);
  expect(d.differing / d.ink, JSON.stringify(d)).toBeLessThan(0.05);
  expect(Math.abs(d.shift[0]), JSON.stringify(d)).toBeLessThan(1.5);
  expect(Math.abs(d.shift[1]), JSON.stringify(d)).toBeLessThan(1.5);

  const lines = await drawn(page, id);
  expect(lines.lines.map((l) => [l.text, l.fontSize])).toEqual([
    ["A big heading", 96],
    ["Some body text", 24],
  ]);
  expect(lines.lines[0]!.height).toBeCloseTo(96 * 1.2, 6);
  expect(lines.lines[1]!.top).toBeCloseTo(96 * 1.2, 1);
  expect(lines.lines[0]!.fragments.map((f) => [f.text, f.fontSize])).toEqual([
    ["A", 64],
    ["big", 96],
    ["heading", 64],
  ]);
  expect(lines.height).toBeCloseTo(await boxHeight(page, id), 6);

  // Saved and opened again: the same lines, drawn by the stored ones.
  const bytes = await page.evaluate(async () => {
    const app = await (
      window as unknown as {
        galatsaDev: {
          ready: Promise<{
            state: {
              document: { session: { slot: string; checkpoint(): Promise<void> } };
            };
            storage: { exportFile(slot: string): Promise<Uint8Array | null> };
          }>;
        };
      }
    ).galatsaDev.ready;
    const session = app.state.document.session;
    await session.checkpoint();
    const file = await app.storage.exportFile(session.slot);
    if (file === null) throw new Error("not saved");
    return [...file];
  });
  await page.evaluate(async (list) => {
    const dev = (
      window as unknown as {
        galatsaDev: {
          editor(): unknown;
          ready: Promise<{
            storage: {
              importFile(
                bytes: Uint8Array,
                info: { name: string },
              ): Promise<{
                ok: boolean;
                session: { slot: string; close(): Promise<void> };
              }>;
            };
            restore(slot: string): Promise<void>;
          }>;
        };
      }
    ).galatsaDev;
    const app = await dev.ready;
    const before = dev.editor();
    const opened = await app.storage.importFile(new Uint8Array(list), {
      name: "sizes.galatsa",
    });
    if (!opened.ok) throw new Error("not opened");
    await opened.session.close();
    await app.restore(opened.session.slot);
    if (dev.editor() === before) throw new Error("the file did not open");
  }, bytes);
  await withEditor(
    page,
    (editor) => editor.services.camera.set({ space: null, cx: 350, cy: 150, zoom: 1 }),
    null,
  );
  const again = await drawn(page, id);
  expect(again.stored).toBe(true);
  expect(again.lines.map((l) => [l.text, l.fontSize, Math.round(l.top * 100)])).toEqual(
    lines.lines.map((l) => [l.text, l.fontSize, Math.round(l.top * 100)]),
  );
  expect(await delta(page, id)).toEqual([
    { insert: "A " },
    { insert: "big", attributes: { size: 1.5 } },
    { insert: " heading" },
    { insert: "\n", attributes: { style: "title" } },
    { insert: "Some body text\n" },
  ]);

  expect(errors).toEqual([]);
});

test("undo takes a size back in one step; with a caret the size is for what is typed next", async ({
  page,
}) => {
  const errors = await openEmpty(page);
  const id = await headingAndBody(page);
  const size = toolbar(page).locator('[data-field="fontSize"]');
  // Across the heading and the body: a mixed size, made one.
  await withEditor(page, (editor) => editor.services.text.select(6, 13), null);
  await expect(size).toHaveValue("");
  await expect(size).toHaveAttribute("placeholder", /.+/);
  await size.fill("30");
  await size.press("Enter");
  await expect(size).toHaveValue("30");
  await expect.poll(async () => (await delta(page, id)).length).toBe(5);
  await expect(editing(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(() => delta(page, id))
    .toEqual([
      { insert: "A big heading" },
      { insert: "\n", attributes: { style: "title" } },
      { insert: "Some body text\n" },
    ]);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await delta(page, id)).length).toBe(5);

  // A caret at the end of the body text: the next characters typed.
  await withEditor(page, (editor) => editor.services.text.select(28, 0), null);
  await expect(size).toHaveValue("24");
  const before = await steps(page);
  await size.fill("48");
  await size.press("Enter");
  await expect(editing(page)).toBeFocused();
  expect(await steps(page)).toBe(before);
  await expect(size).toHaveValue("48");
  await page.keyboard.type("!!");
  await expect
    .poll(async () => (await delta(page, id)).at(-2))
    .toEqual({ insert: "!!", attributes: { size: 2 } });
  // Typed after it, the same size goes on, as bold would.
  await page.keyboard.type("?");
  await expect
    .poll(async () => (await delta(page, id)).at(-2))
    .toEqual({ insert: "!!?", attributes: { size: 2 } });

  // A text selected as a whole has no size field.
  await page.keyboard.press("Escape");
  await expect(editing(page)).toHaveCount(0);
  const properties = page.locator(".galatsa-properties");
  await expect(properties.locator('[data-key="fontFamily"]')).toHaveCount(1);
  await expect(properties.locator('[data-key="fontSize"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
