// SPDX-License-Identifier: GPL-3.0-or-later

// Pictures of text as the canvas draws it (docs/adr/0011-text.md,
// docs/adr/0023-text-styles.md), compared with the stored pictures,
// drawn-text-visual.spec.ts-snapshots/<name>-<project>-<platform>.png:
//
// - the three styles (title, subtitle, body) and the three families (sans,
//   serif, mono); bold, italic and coloured words; bulleted and numbered
//   lists; the three alignments; Norwegian letters and ligatures; a turned
//   text; a text in a frame;
// - the same at zoom 4 and at zoom 0.25, where the renderer draws the
//   letters at other sizes.
//
// text-visual.spec.ts compares the canvas with the editing element in the
// same run; this test keeps what the canvas draws from changing unnoticed
// between versions: line breaks, spacing, weights, list marks, colours.
//
// The fonts are the program's own (Noto, from apps/web), so the pictures do
// not depend on the system's fonts. The pixels come from the canvas itself
// (toDataURL), as in shapes-visual.spec.ts. Rendering is deterministic in one
// browser build on one machine; the pictures are made per browser and
// platform, and only Chromium and Firefox on Linux are stored, so this file
// runs in those two projects and not in GitHub's runs (see README.md,
// "Pictures"). New pictures are made with --update-snapshots=missing, looked
// at and checked in.

import { expect, test, type Page } from "@playwright/test";
import { frames, openEmpty, type Dev, type DevEditor } from "./text-support.ts";

interface Editor extends DevEditor {
  screen: { width: number; height: number };
}

async function run(page: Page, command: string, args?: unknown): Promise<string> {
  return page.evaluate(
    ([id, a]) => {
      const outcome = ((window as unknown as Dev).galatsaDev.editor() as Editor).run(
        id,
        a,
      );
      if (!outcome.ok) throw new Error(`${id} refused`);
      return outcome.value as string;
    },
    [command, args] as const,
  );
}

/** Formats characters of a text: `[from, length, attributes]`, from the start of `find`. */
async function format(
  page: Page,
  id: string,
  marks: readonly (readonly [string, number, Record<string, unknown>])[],
): Promise<void> {
  await page.evaluate(
    ([elementId, list]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as Editor;
      const shared = editor.doc.getMap("elements").get(elementId).get("data").get("text");
      editor.doc.transact(() => {
        for (const [find, length, attributes] of list) {
          const at = shared.toString().indexOf(find);
          if (at < 0) throw new Error(`No "${find}"`);
          shared.format(at, length < 0 ? find.length : length, attributes);
        }
      }, "galatsa:local");
    },
    [id, marks] as const,
  );
}

/** The editor's canvas as a PNG, with nothing selected and no overlay. */
async function canvasPng(page: Page): Promise<Buffer> {
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as Editor;
    editor.services.selection.set([]);
    editor.renderer.setOverlay(null);
  });
  await page.evaluate(() => document.fonts.ready);
  await frames(page);
  const data = await page.evaluate(() =>
    document
      .querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!
      .toDataURL("image/png")
      .replace(/^data:image\/png;base64,/, ""),
  );
  return Buffer.from(data, "base64");
}

async function look(page: Page, cx: number, cy: number, zoom: number): Promise<void> {
  await page.evaluate(
    ([x, y, z]) =>
      ((window as unknown as Dev).galatsaDev.editor() as Editor).services.camera.set({
        space: null,
        cx: x,
        cy: y,
        zoom: z,
      }),
    [cx, cy, zoom] as const,
  );
}

/** As in the other pictures, with a little more room for the edges of letters. */
const SAME = { threshold: 0.01, maxDiffPixels: 16 };

test("pictures of text: styles, families, formatting, lists, alignment, turned, in a frame, zoomed", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = await openEmpty(page);

  // The three styles, one under the other.
  await run(page, "galatsa.text/insert", {
    x: 0,
    y: 0,
    w: 700,
    style: "title",
    scale: 1,
    text: "Galatsa: a title",
  });
  await run(page, "galatsa.text/insert", {
    x: 0,
    y: 100,
    w: 700,
    style: "subtitle",
    scale: 1,
    text: "A subtitle, with Æøå",
  });
  const body = await run(page, "galatsa.text/insert", {
    x: 0,
    y: 170,
    w: 380,
    style: "body",
    scale: 1,
    fontSize: 20,
    text:
      "Body text that wraps along the width of its box, with bold, italic and red words.\n" +
      "A bulleted item\n" +
      "Another bulleted item, long enough to wrap onto a second line\n" +
      "First numbered\n" +
      "Second numbered\n" +
      "Ligatures fi fl ffi, and ÆØÅ æøå.",
  });
  await format(page, body, [
    ["bold", -1, { bold: true }],
    ["italic", -1, { italic: true }],
    ["red words", -1, { color: "#b91c1c", bold: true, italic: true }],
    ["\nAnother", 1, { list: "bullet" }],
    ["\nFirst numbered", 1, { list: "bullet" }],
    ["\nSecond numbered", 1, { list: "ordered" }],
    ["\nLigatures", 1, { list: "ordered" }],
  ]);

  // The families and the alignments, at the right. (The canvas, between
  // the side panels, is about 730 pixels wide.)
  const families = [
    ["sans", "left"],
    ["serif", "center"],
    ["mono", "right"],
  ] as const;
  for (const [i, [fontFamily, align]] of families.entries())
    await run(page, "galatsa.text/insert", {
      x: 400,
      y: 170 + i * 70,
      w: 300,
      scale: 1,
      fontSize: 20,
      fontFamily,
      align,
      text: `${fontFamily}, ${align}: Hamburg 0123`,
    });

  // A turned text, and a text in a frame.
  const turned = await run(page, "galatsa.text/insert", {
    x: 420,
    y: 400,
    w: 260,
    scale: 1,
    fontSize: 22,
    color: "#1d4ed8",
    text: "Turned a twelfth",
  });
  await run(page, "galatsa.basics/rotate", { ids: [turned], rot: Math.PI / 6 });
  const frame = await run(page, "galatsa.basics/frame", {
    rect: { x: 400, y: 500, w: 300, h: 110 },
    style: "rect",
  });
  await run(page, "galatsa.text/insert", {
    x: 16,
    y: 16,
    w: 268,
    scale: 1,
    fontSize: 24,
    bold: true,
    parent: frame,
    text: "In a frame, bold",
  });

  const { width, height } = await page.evaluate(
    () => ((window as unknown as Dev).galatsaDev.editor() as Editor).screen,
  );
  // All of it at zoom 1, with the top left of the text a little in.
  await look(page, width / 2 - 20, height / 2 - 20, 1);
  expect(await canvasPng(page)).toMatchSnapshot("text-zoom-1.png", SAME);
  // The list's marks and the formatted words, close up.
  await look(page, 86, 255, 4);
  expect(await canvasPng(page)).toMatchSnapshot("text-zoom-4.png", SAME);
  // Far out: small letters.
  await look(page, 350, 300, 0.25);
  expect(await canvasPng(page)).toMatchSnapshot("text-zoom-0.25.png", SAME);
  expect(errors).toEqual([]);
});
