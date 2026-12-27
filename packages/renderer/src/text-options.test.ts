// SPDX-License-Identifier: GPL-3.0-or-later

// Text drawn in another size than it was laid out in, and with a line round its
// letters (`TextDrawOptions`, docs/adr/0080-names-on-a-map.md): what the names on
// a map are drawn with.

import type { TextDrawOptions, TextStyle } from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import { CanvasState } from "./canvas.ts";
import { CanvasDrawContext } from "./draw-context.ts";
import { StoredLayouts } from "./stored-layout.ts";
import { SvgCanvas } from "./svg-canvas.ts";
import { RecordingContext } from "./test-support.ts";
import { DEFAULT_FAMILIES, LayoutCache, estimateMeasurer } from "./text.ts";

const STYLE: TextStyle = {
  fontFamily: "sans",
  fontSize: 100,
  color: "#112233",
  align: "left",
};

/** Draws a text at (10, 20), twice as large as its units; what the canvas was told. */
function draw(text: string, options?: TextDrawOptions, width = 5000) {
  const ctx = new RecordingContext();
  const context = new CanvasDrawContext(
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
  context.begin({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }, 2, "full");
  context.drawText(context.layoutText(text, STYLE, width), 10, 20, options);
  let [font, line, colour, matrix] = ["", 1, "", [] as number[]];
  const drawn: object[] = [];
  for (const { name, args } of ctx.calls) {
    if (name === "set font") font = String(args[0]);
    else if (name === "set lineWidth") line = Number(args[0]);
    else if (name === "setTransform") matrix = args as number[];
    else if (name === "set fillStyle" || name === "set strokeStyle")
      colour = String(args[0]);
    else if (name === "fillText" || name === "strokeText") {
      const size = Number(/ ([\d.]+)px /.exec(font)![1]) * matrix[3]!;
      const [x, y] = [matrix[4]!, matrix[5]!];
      drawn.push({
        name,
        text: args[0],
        colour,
        size: Math.round(size * 100) / 100,
        x,
        y: Math.round(y * 100) / 100,
        ...(name === "strokeText" ? { line: line * matrix[3]! } : {}),
      });
    }
  }
  return { drawn, joins: ctx.named("set lineJoin").map(({ args }) => args[0]) };
}

describe("text drawn with options", () => {
  it("is as large as it is told, from its corner", () => {
    // The baseline is nine tenths of the size below the top, without a document.
    expect(draw("Oslo").drawn).toEqual([
      { name: "fillText", text: "Oslo", colour: "#112233", size: 200, x: 20, y: 220 },
    ]);
    expect(draw("Oslo", { scale: 0.16 }).drawn).toMatchObject([
      { text: "Oslo", size: 32, x: 20, y: 40 + 0.9 * 32 },
    ]);
    // Too small to read, or no size at all: no letters.
    for (const scale of [0.01, 0, -1, NaN, Infinity])
      expect(draw("Oslo", { scale }).drawn).toEqual([]);
  });

  it("has the line round all its letters under all of them, as wide as it is told", () => {
    const outline = { color: "#ffffff", width: 3 };
    // Two lines: the second's line does not cover the first's letters.
    const { drawn, joins } = draw("Bosnia Hercegovina", { outline, scale: 0.5 }, 700);
    expect(drawn).toMatchObject([
      { name: "strokeText", text: "Bosnia", colour: "#ffffff" },
      { name: "strokeText", text: "Hercegovina", colour: "#ffffff" },
      { name: "fillText", text: "Bosnia", colour: "#112233" },
      { name: "fillText", text: "Hercegovina", colour: "#112233" },
    ]);
    // In the units that are drawn in, whatever the text is scaled by: two pixels each here.
    for (const { line } of drawn.slice(0, 2) as { line: number }[])
      expect(line).toBeCloseTo(6, 9);
    expect(joins).toContain("round");
    expect(draw("Oslo", { outline: { ...outline, width: 0 } }).drawn).toHaveLength(1);
  });

  it("is in an SVG as a text that is only seen, under the one that is read", async () => {
    const svg = new SvgCanvas(200, 100);
    svg.font = '16px "Noto Sans"';
    svg.strokeStyle = "#ffffff";
    svg.lineWidth = 3;
    svg.lineJoin = "round";
    svg.strokeText("Oslo", 5, 20);
    svg.fillStyle = "#112233";
    svg.fillText("Oslo", 5, 20);
    const [under, over] = [...(await svg.finish()).matchAll(/<text [^>]*>/g)].map(
      ([tag]) => tag,
    );
    expect(under).toContain('aria-hidden="true" fill="none" stroke="#ffffff"');
    expect(under).toContain('stroke-width="3" stroke-linejoin="round"');
    expect(over).toContain('fill="#112233"');
    expect(over).not.toMatch(/stroke|aria-hidden/);
  });
});
