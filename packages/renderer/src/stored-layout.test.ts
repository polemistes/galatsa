// SPDX-License-Identifier: GPL-3.0-or-later

// Line breaking stored with the text (docs/adr/0032-same-text-everywhere.md):
// stored and read back it gives the same lines; it is for one text, style
// and width, and anything else is not used; a colour, or a text scaled as a
// whole, keeps it.

import type { TextContent, TextStyle } from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import {
  layoutKey,
  LAYOUT_VERSION,
  readStoredLayout,
  storeLayout,
  StoredLayouts,
} from "./stored-layout.ts";
import { parseRichText } from "./rich-text.ts";
import { DEFAULT_FAMILIES, estimateMeasurer, layoutText } from "./text.ts";

const STYLE: TextStyle = {
  fontFamily: "sans",
  fontSize: 20,
  color: "#000000",
  align: "left",
  lineHeight: 1.2,
};

const TEXT: TextContent = {
  $y: "text",
  delta: [
    { insert: "Noe er " },
    { insert: "fet", attributes: { bold: true } },
    { insert: " og noe er " },
    { insert: "farget", attributes: { color: "#ff0000" } },
    { insert: " i en lang setning som må brytes.\n" },
    { insert: "Et punkt i en liste" },
    { insert: "\n", attributes: { list: "bullet" } },
    { insert: "\n" },
    { insert: "  Mellomrom   rundt  " },
    { insert: "\n" },
  ],
};

function laid(content = TEXT, style = STYLE, width = 160) {
  return layoutText(estimateMeasurer, DEFAULT_FAMILIES, content, style, width);
}

function stored(content = TEXT, style = STYLE, width = 160) {
  return storeLayout(
    laid(content, style, width),
    content,
    style,
    width,
    DEFAULT_FAMILIES,
  );
}

/** What a layout draws: lines, fragments and markers, rounded. */
function drawn(layout: ReturnType<typeof laid>) {
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return {
    height: r(layout.height),
    lines: layout.lines.map((line) => ({
      start: line.start,
      text: line.text,
      top: r(line.top),
      baseline: r(line.baseline),
      x: r(line.x),
      width: r(line.width),
      marker: line.marker && [line.marker.text, r(line.marker.x), r(line.marker.width)],
      fragments: line.fragments.map((f) => [
        f.text,
        r(f.x),
        r(f.width),
        f.prefix,
        f.color,
      ]),
    })),
  };
}

describe("stored line breaking", () => {
  it("gives the lines it was stored from", () => {
    const layout = laid();
    expect(layout.lines.length).toBeGreaterThan(4);
    const back = readStoredLayout(stored(), TEXT, STYLE, 160, DEFAULT_FAMILIES);
    expect(back).not.toBeNull();
    expect(drawn(back!)).toEqual(drawn(layout));
  });

  it("is plain JSON in reference pixels, the same at any font size", () => {
    const value = stored();
    expect(JSON.parse(JSON.stringify(value))).toEqual(value);
    const big = stored(TEXT, { ...STYLE, fontSize: 40 }, 320);
    expect(big).toEqual(value);
    for (const line of value.lines)
      for (const n of line) expect(Math.round(n * 100) / 100).toBe(n);
  });

  it("is for one text, family, look, line height, alignment and width", () => {
    const value = stored();
    const other: TextContent = { $y: "text", delta: [{ insert: "Noe annet\n" }] };
    expect(readStoredLayout(value, other, STYLE, 160, DEFAULT_FAMILIES)).toBeNull();
    for (const style of [
      { ...STYLE, fontFamily: "serif" },
      { ...STYLE, bold: true },
      { ...STYLE, italic: true },
      { ...STYLE, lineHeight: 1.5 },
      { ...STYLE, align: "center" as const },
      { ...STYLE, fontSize: 21 },
    ])
      expect(readStoredLayout(value, TEXT, style, 160, DEFAULT_FAMILIES)).toBeNull();
    expect(readStoredLayout(value, TEXT, STYLE, 161, DEFAULT_FAMILIES)).toBeNull();
    // A character made bold, or a paragraph made a list, is another text.
    const bolder: TextContent = {
      $y: "text",
      delta: [{ insert: "N", attributes: { bold: true } }, ...TEXT.delta.slice(0)],
    };
    const plain = stored({ $y: "text", delta: [{ insert: "Noe\n" }] });
    expect(readStoredLayout(plain, bolder, STYLE, 160, DEFAULT_FAMILIES)).toBeNull();
    const listed: TextContent = {
      $y: "text",
      delta: [{ insert: "Noe" }, { insert: "\n", attributes: { list: "ordered" } }],
    };
    expect(readStoredLayout(plain, listed, STYLE, 160, DEFAULT_FAMILIES)).toBeNull();
  });

  it("is kept for another colour of the box, and for a text scaled as a whole", () => {
    const value = stored();
    const red = readStoredLayout(
      value,
      TEXT,
      { ...STYLE, color: "#ff0000" },
      160,
      DEFAULT_FAMILIES,
    );
    expect(red?.color).toBe("#ff0000");
    const twice = readStoredLayout(
      value,
      TEXT,
      { ...STYLE, fontSize: 40 },
      320,
      DEFAULT_FAMILIES,
    );
    expect(twice).not.toBeNull();
    expect(twice!.height).toBeCloseTo(laid().height * 2, 6);
  });

  it("has a key of the layout version and what the lines depend on", () => {
    const rich = parseRichText(TEXT);
    const key = layoutKey(rich, STYLE, 160, DEFAULT_FAMILIES);
    expect(key).toMatch(/^[0-9a-f]{28}$/);
    expect(layoutKey(rich, STYLE, 160, DEFAULT_FAMILIES)).toBe(key);
    expect(layoutKey(rich, { ...STYLE, color: "#123456" }, 160, DEFAULT_FAMILIES)).toBe(
      key,
    );
    expect(LAYOUT_VERSION).toBe(1);
  });

  it("is not used where it is malformed, whatever JSON it is", () => {
    const value = stored();
    const bad: unknown[] = [
      null,
      7,
      "x",
      [],
      {},
      { ...value, for: 3 },
      { ...value, h: -1 },
      { ...value, h: "1" },
      { ...value, lines: [] },
      { ...value, lines: "x" },
      { ...value, lines: value.lines.slice(1) },
      { ...value, lines: value.lines.slice(0, 2) },
      { ...value, lines: [...value.lines, value.lines[value.lines.length - 1]] },
      { ...value, lines: value.lines.map((l, i) => (i === 1 ? [...l, 5, 5] : l)) },
      { ...value, lines: value.lines.map((l, i) => (i === 1 ? l.slice(0, -2) : l)) },
      {
        ...value,
        lines: value.lines.map((l, i) => (i === 1 ? [0, ...l.slice(1)] : l)),
      },
      {
        ...value,
        lines: value.lines.map((l, i) => (i === 1 ? [...l.slice(0, -1), "x"] : l)),
      },
      {
        ...value,
        lines: value.lines.map((l, i) => (i === 1 ? [...l.slice(0, -1), null] : l)),
      },
      { ...value, lines: value.lines.map((l, i) => (i === 1 ? 4 : l)) },
    ];
    bad.forEach((b, i) =>
      expect(
        readStoredLayout(b, TEXT, STYLE, 160, DEFAULT_FAMILIES),
        String(i),
      ).toBeNull(),
    );
  });

  it("is read once per stored object, text, style and width", () => {
    const value = stored();
    const reader = new StoredLayouts(DEFAULT_FAMILIES);
    const a = reader.get(value, TEXT, STYLE, 160);
    expect(a).not.toBeNull();
    expect(reader.get(value, TEXT, STYLE, 160)).toBe(a);
    expect(reader.get(value, TEXT, { ...STYLE, color: "#00ff00" }, 160)?.color).toBe(
      "#00ff00",
    );
    expect(reader.get(value, TEXT, STYLE, 170)).toBeNull();
    expect(reader.get(undefined, TEXT, STYLE, 160)).toBeNull();
  });

  it("gives empty text and empty paragraphs a line each", () => {
    const empty: TextContent = { $y: "text", delta: [] };
    const back = readStoredLayout(stored(empty), empty, STYLE, 160, DEFAULT_FAMILIES);
    expect(back?.lines).toHaveLength(1);
    const blank: TextContent = { $y: "text", delta: [{ insert: "\n\n\n" }] };
    expect(
      readStoredLayout(stored(blank), blank, STYLE, 160, DEFAULT_FAMILIES)?.lines,
    ).toHaveLength(3);
  });
});
