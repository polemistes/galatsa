// SPDX-License-Identifier: GPL-3.0-or-later

// Paragraphs of their own style (docs/adr/0057): a paragraph that names a
// style the text's style lists in `paragraphs` is laid out, stored, read
// back and drawn in it, with its own size, line height, family, weight,
// alignment and colour; one that names none, or one not listed, is laid out
// as before, and so keeps a line breaking stored before paragraph styles.

import type { TextContent, TextStyle } from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import { CanvasState } from "./canvas.ts";
import { CanvasDrawContext } from "./draw-context.ts";
import { paragraphStyle, parseRichText } from "./rich-text.ts";
import {
  layoutKey,
  readStoredLayout,
  storeLayout,
  StoredLayouts,
} from "./stored-layout.ts";
import { RecordingContext } from "./test-support.ts";
import { DEFAULT_FAMILIES, estimateMeasurer, LayoutCache, layoutText } from "./text.ts";

const BODY: TextStyle = {
  fontFamily: "sans",
  fontSize: 20,
  color: "#111111",
  align: "left",
  lineHeight: 1.2,
};

const TITLE: TextStyle = {
  fontFamily: "serif",
  fontSize: 40,
  color: "#aa0000",
  align: "center",
  lineHeight: 1.2,
  bold: true,
};

const STYLE: TextStyle = { ...BODY, paragraphs: { title: TITLE, body: BODY } };

const TEXT: TextContent = {
  $y: "text",
  delta: [
    { insert: "A title" },
    { insert: "\n", attributes: { style: "title" } },
    { insert: "Some body text" },
    { insert: "\n" },
    { insert: "A point" },
    { insert: "\n", attributes: { list: "bullet", style: "title" } },
    { insert: "Unknown" },
    { insert: "\n", attributes: { style: "nowhere" } },
  ],
};

function laid(content = TEXT, style = STYLE, width = 400) {
  return layoutText(estimateMeasurer, DEFAULT_FAMILIES, content, style, width);
}

describe("paragraphs of their own style", () => {
  it("are read from the paragraph's line break, and found in the text's style", () => {
    const rich = parseRichText(TEXT);
    expect(rich.paragraphs.map((p) => p.style)).toEqual([
      "title",
      null,
      "title",
      "nowhere",
    ]);
    expect(rich.paragraphs.map((p) => paragraphStyle(STYLE, p))).toEqual([
      TITLE,
      STYLE,
      TITLE,
      STYLE,
    ]);
    // A name that is not text is none.
    const odd = parseRichText({
      $y: "text",
      delta: [{ insert: "a" }, { insert: "\n", attributes: { style: 7 } }],
    });
    expect(odd.paragraphs[0]!.style).toBeNull();
  });

  it("are laid out in their style: size, line height, font, alignment and colour", () => {
    const layout = laid();
    expect(layout.lines.map((l) => [l.text, l.fontSize, l.color])).toEqual([
      ["A title", 40, "#aa0000"],
      ["Some body text", 20, null],
      ["A point", 40, "#aa0000"],
      ["Unknown", 20, null],
    ]);
    // Lines stand one under the other, each as tall as its paragraph's.
    expect(layout.lines.map((l) => l.top)).toEqual([0, 48, 72, 120]);
    expect(layout.height).toBe(144);
    const [title, body, point] = layout.lines;
    expect(title!.fragments[0]!.prefix).toBe("700 ");
    expect(title!.fragments[0]!.family).not.toBe(body!.fragments[0]!.family);
    // Centred in the box.
    const w = title!.fragments[0]!.width;
    expect(title!.fragments[0]!.x).toBeCloseTo((400 - w) / 2, 6);
    // The list's indent and marker are in the paragraph's size.
    expect(point!.marker!.prefix).toBe("700 ");
    expect(point!.marker!.x + point!.marker!.width).toBeCloseTo(1.5 * 40 - 0.4 * 40, 6);
  });

  it("are stored and read back the same; without them, the key is as before", () => {
    const layout = laid();
    const stored = storeLayout(layout, TEXT, STYLE, 400, DEFAULT_FAMILIES);
    const read = readStoredLayout(stored, TEXT, STYLE, 400, DEFAULT_FAMILIES)!;
    expect(read).not.toBeNull();
    const shape = (l: typeof layout) =>
      l.lines.map((line) => ({
        top: Math.round(line.top * 100) / 100,
        fontSize: line.fontSize,
        color: line.color,
        fragments: line.fragments.map((f) => [f.text, f.prefix, f.family]),
        marker: line.marker?.prefix ?? null,
      }));
    expect(shape(read)).toEqual(shape(layout));
    // Another size of the paragraph's style: not for it.
    const larger = { ...STYLE, paragraphs: { title: { ...TITLE, fontSize: 50 } } };
    expect(readStoredLayout(stored, TEXT, larger, 400, DEFAULT_FAMILIES)).toBeNull();
    // Another colour of it: still for it, and drawn in that colour.
    const red = { ...STYLE, paragraphs: { title: { ...TITLE, color: "#ff0000" } } };
    const again = readStoredLayout(stored, TEXT, red, 400, DEFAULT_FAMILIES)!;
    expect(again.lines[0]!.color).toBe("#ff0000");
    // A text with no paragraph of its own style has the key it had before:
    // the paragraphs' styles of the text's style change nothing.
    const plain: TextContent = { $y: "text", delta: [{ insert: "Plain\n" }] };
    const rich = parseRichText(plain);
    expect(layoutKey(rich, STYLE, 400, DEFAULT_FAMILIES)).toBe(
      layoutKey(rich, BODY, 400, DEFAULT_FAMILIES),
    );
  });

  it("are kept apart in the caches of layouts", () => {
    const cache = new LayoutCache();
    const make = (style: TextStyle) => () => laid(TEXT, style);
    const a = cache.get(TEXT, STYLE, 400, make(STYLE));
    const larger = { ...STYLE, paragraphs: { title: { ...TITLE, fontSize: 50 } } };
    const b = cache.get(TEXT, larger, 400, make(larger));
    expect(b.lines[0]!.fontSize).toBe(50);
    expect(cache.get(TEXT, STYLE, 400, make(STYLE)).lines[0]!.fontSize).toBe(40);
    expect(a).not.toBe(b);
    const stored = new StoredLayouts(DEFAULT_FAMILIES);
    const form = storeLayout(a, TEXT, STYLE, 400, DEFAULT_FAMILIES);
    expect(stored.get(form, TEXT, STYLE, 400)).not.toBeNull();
    expect(stored.get(form, TEXT, larger, 400)).toBeNull();
  });

  it("are drawn in their own size and colour", () => {
    const ctx = new RecordingContext();
    const dc = new CanvasDrawContext(
      {
        state: new CanvasState(ctx),
        view: [0, 0, 1000, 1000],
        images: null,
        imageSize: () => undefined,
        measurer: estimateMeasurer,
        families: DEFAULT_FAMILIES,
        layouts: new LayoutCache(),
        stored: new StoredLayouts(DEFAULT_FAMILIES),
        t: (label) => label,
      },
      { fillText: 0, textBars: 0, images: 0, imagesIncomplete: false },
    );
    dc.begin({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, 1, "full");
    dc.drawText(dc.layoutText(TEXT, STYLE, 400), 0, 0);
    const fonts: string[] = [];
    const fills: string[] = [];
    let font = "";
    let fill = "";
    for (const call of ctx.calls) {
      if (call.name === "set font") font = String(call.args[0]);
      if (call.name === "set fillStyle") fill = String(call.args[0]);
      if (call.name === "fillText") {
        fonts.push(font);
        fills.push(fill);
      }
    }
    expect(fonts.length).toBe(5);
    // Sizes from the ladder of font sizes: about twice as large.
    const px = (font: string) => Number(/ ([\d.]+)px /.exec(font)![1]);
    expect(fonts[0]).toMatch(/^700 [\d.]+px "Noto Serif"/);
    expect(fonts[1]).toMatch(/^400 [\d.]+px "Noto Sans"/);
    expect(px(fonts[0]!) / px(fonts[1]!)).toBeCloseTo(2, 0);
    expect(fills[0]).toBe("#aa0000");
    expect(fills[1]).toBe("#111111");
  });
});
