// SPDX-License-Identifier: GPL-3.0-or-later

// Characters with a size of their own (docs/adr/next-character-sizes.md): the
// attribute `size` on characters is a factor of their paragraph's size. It is
// read leniently (anything but a number in range is no size), laid out by the
// simple engine with each run at its size and each line as tall as its
// largest characters, stored with the text (the key holds the factors) and
// read back the same, and drawn with each fragment in its own size. A text
// without it is laid out, keyed and drawn as before.

import type { TextContent, TextStyle } from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import { CanvasState } from "./canvas.ts";
import { CanvasDrawContext } from "./draw-context.ts";
import {
  lineSize,
  MAX_SIZE_FACTOR,
  MIN_SIZE_FACTOR,
  parseRichText,
} from "./rich-text.ts";
import {
  layoutKey,
  readStoredLayout,
  storeLayout,
  StoredLayouts,
} from "./stored-layout.ts";
import { domScale } from "./text-dom.ts";
import { RecordingContext } from "./test-support.ts";
import {
  DEFAULT_FAMILIES,
  estimateMeasurer,
  LayoutCache,
  layoutText,
  REFERENCE_SIZE,
} from "./text.ts";

const BODY: TextStyle = {
  fontFamily: "sans",
  fontSize: 20,
  color: "#111111",
  align: "left",
  lineHeight: 1.2,
};

const TITLE: TextStyle = { ...BODY, fontSize: 40, bold: true };
const STYLE: TextStyle = { ...BODY, paragraphs: { title: TITLE } };

/** A heading with one word twice as large, and body text with one word half as large. */
const TEXT: TextContent = {
  $y: "text",
  delta: [
    { insert: "A " },
    { insert: "big", attributes: { size: 2 } },
    { insert: " title" },
    { insert: "\n", attributes: { style: "title" } },
    { insert: "Some " },
    { insert: "small", attributes: { size: 0.5 } },
    { insert: " words\n" },
  ],
};

function laid(content = TEXT, style = STYLE, width = 2000) {
  return layoutText(estimateMeasurer, DEFAULT_FAMILIES, content, style, width);
}

describe("characters with a size of their own", () => {
  it("are read as a factor in range; anything else is no size", () => {
    const sizeOf = (value: unknown) =>
      parseRichText({
        $y: "text",
        delta: [{ insert: "a", attributes: { size: value } as never }],
      }).paragraphs[0]!.runs[0]!.size;
    expect(sizeOf(1.5)).toBe(1.5);
    expect(sizeOf(MIN_SIZE_FACTOR)).toBe(MIN_SIZE_FACTOR);
    expect(sizeOf(MAX_SIZE_FACTOR)).toBe(MAX_SIZE_FACTOR);
    for (const bad of [
      0,
      -1,
      MAX_SIZE_FACTOR * 2,
      NaN,
      Infinity,
      "2",
      null,
      {},
      [2],
      true,
    ])
      expect(sizeOf(bad)).toBeNull();
    // Neighbours of one size are one run; of another, two.
    const rich = parseRichText({
      $y: "text",
      delta: [
        { insert: "a", attributes: { size: 2 } },
        { insert: "b", attributes: { size: 2 } },
        { insert: "c", attributes: { size: 3 } },
      ],
    });
    expect(rich.paragraphs[0]!.runs.map((r) => [r.text, r.size])).toEqual([
      ["ab", 2],
      ["c", 3],
    ]);
  });

  it("are laid out at their size, each line as tall as its largest characters", () => {
    const layout = laid();
    const [title, body] = layout.lines;
    expect(layout.lines.length).toBe(2);
    // The title's paragraph is 40, "big" twice that; the line follows it.
    expect(title!.fontSize).toBe(80);
    expect(title!.height).toBeCloseTo(80 * 1.2, 9);
    expect(title!.fragments.map((f) => [f.text, f.fontSize])).toEqual([
      ["A", 40],
      ["big", 80],
      ["title", 40],
    ]);
    // "big" is twice as wide as at the paragraph's size.
    const big = title!.fragments[1]!;
    expect(big.width).toBeCloseTo(3 * 0.55 * 80, 6);
    // Body text with smaller words keeps the body's line height.
    expect(body!.fontSize).toBe(20);
    expect(body!.height).toBeCloseTo(24, 9);
    expect(body!.top).toBeCloseTo(96, 9);
    expect(layout.height).toBeCloseTo(96 + 24, 9);
    // A line of small characters only is as small as they are.
    const small = laid({
      $y: "text",
      delta: [{ insert: "tiny", attributes: { size: 0.5 } }, { insert: "\n" }],
    });
    expect(small.lines[0]!.height).toBeCloseTo(12, 9);
    expect(small.height).toBeCloseTo(12, 9);
  });

  it("break lines at their widths", () => {
    // Ten characters at 20 are 110 wide; at twice the size they need two lines.
    const word = (size?: number): TextContent => ({
      $y: "text",
      delta: [
        { insert: "aaaa bbbb", ...(size ? { attributes: { size } } : {}) },
        { insert: "\n" },
      ],
    });
    expect(laid(word(), BODY, 120).lines.length).toBe(1);
    const two = laid(word(2), BODY, 120);
    expect(two.lines.length).toBe(2);
    expect(two.lines.map((l) => l.height)).toEqual([48, 48]);
    expect(two.lines[1]!.top).toBeCloseTo(48, 9);
  });

  it("give a line the largest size of its characters, spaces too", () => {
    const rich = parseRichText(TEXT);
    const p = rich.paragraphs[1]!;
    expect(lineSize(p, 20, p.start, p.start + p.length)).toBe(20);
    expect(lineSize(p, 20, p.start + 5, p.start + 10)).toBe(10);
    // An empty line: the paragraph's size.
    expect(lineSize(p, 20, p.start, p.start)).toBe(20);
  });

  it("are stored and read back the same; the factors are in the key", () => {
    const layout = laid();
    const stored = storeLayout(layout, TEXT, STYLE, 2000, DEFAULT_FAMILIES);
    const read = readStoredLayout(stored, TEXT, STYLE, 2000, DEFAULT_FAMILIES)!;
    expect(read).not.toBeNull();
    const shape = (l: typeof layout) =>
      l.lines.map((line) => ({
        top: Math.round(line.top * 100) / 100,
        height: Math.round(line.height * 100) / 100,
        baseline: Math.round(line.baseline * 100) / 100,
        fontSize: line.fontSize,
        fragments: line.fragments.map((f) => [f.text, f.fontSize]),
      }));
    expect(shape(read)).toEqual(shape(layout));
    // Another factor: not for it.
    const other: TextContent = JSON.parse(
      JSON.stringify(TEXT).replace('"size":2', '"size":3'),
    ) as TextContent;
    expect(readStoredLayout(stored, other, STYLE, 2000, DEFAULT_FAMILIES)).toBeNull();
    // Without sizes the key is as it was before there were any.
    const plain: TextContent = { $y: "text", delta: [{ insert: "Plain\n" }] };
    const unknown: TextContent = {
      $y: "text",
      delta: [
        { insert: "Plain", attributes: { size: "big" } as never },
        { insert: "\n" },
      ],
    };
    expect(layoutKey(parseRichText(unknown), BODY, 400, DEFAULT_FAMILIES)).toBe(
      layoutKey(parseRichText(plain), BODY, 400, DEFAULT_FAMILIES),
    );
    // A text scaled as a whole keeps its lines: the factors are relative.
    const twice = {
      ...STYLE,
      fontSize: 40,
      paragraphs: { title: { ...TITLE, fontSize: 80 } },
    };
    const scaled = readStoredLayout(stored, TEXT, twice, 4000, DEFAULT_FAMILIES);
    expect(scaled).not.toBeNull();
    expect(scaled!.lines[0]!.fragments[1]!.fontSize).toBe(160);
  });

  it("are drawn each in its own size", () => {
    const ctx = new RecordingContext();
    const dc = new CanvasDrawContext(
      {
        state: new CanvasState(ctx),
        view: [0, 0, 4000, 4000],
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
    dc.drawText(dc.layoutText(TEXT, STYLE, 2000), 0, 0);
    const drawn: [string, string][] = [];
    let font = "";
    for (const call of ctx.calls) {
      if (call.name === "set font") font = String(call.args[0]);
      if (call.name === "fillText") drawn.push([String(call.args[0]), font]);
    }
    const px = (font: string) => Number(/ ([\d.]+)px /.exec(font)![1]);
    const size = (text: string) => px(drawn.find(([t]) => t === text)![1]);
    expect(drawn.map(([t]) => t)).toEqual([
      "A",
      "big",
      "title",
      "Some",
      "small",
      "words",
    ]);
    expect(size("big") / size("title")).toBeCloseTo(2, 0);
    expect(size("small") / size("Some")).toBeCloseTo(0.5, 0);
  });

  it("keep the browser's elements under the size Firefox draws at", () => {
    // Firefox draws no text larger than 2000 CSS pixels; up to twice the
    // text's size the scale is the reference one, as before.
    const plain = parseRichText({ $y: "text", delta: [{ insert: "Body\n" }] });
    expect(domScale(plain, STYLE)).toBe(REFERENCE_SIZE / 20);
    // A title twice the size: still the reference scale.
    expect(domScale(parseRichText(TEXT), BODY)).toBe(REFERENCE_SIZE / 20);
    // A word twice as large in a title twice as large: 80 is 2000 pixels.
    expect(domScale(parseRichText(TEXT), STYLE)).toBe(2000 / 80);
  });
});
