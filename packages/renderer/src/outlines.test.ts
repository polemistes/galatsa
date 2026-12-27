// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasState } from "./canvas.ts";
import { CanvasDrawContext } from "./draw-context.ts";
import { OutlinePictures, pictureStep, type Outlined } from "./outlines.ts";
import { StoredLayouts } from "./stored-layout.ts";
import { RecordingContext } from "./test-support.ts";
import { DEFAULT_FAMILIES, LayoutCache, estimateMeasurer } from "./text.ts";

let closed = 0;

/** A canvas apart from the document, where each letter is half as wide as the font is large. */
class Canvas {
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  getContext(): object {
    const ctx = new RecordingContext();
    return Object.assign(ctx, {
      measureText: (text: string) => ({
        width: (text.length * Number(/([\d.]+)px/.exec(ctx.font)![1])) / 2,
      }),
    });
  }
  transferToImageBitmap(): object {
    return { width: this.width, height: this.height, close: () => closed++ };
  }
}

beforeEach(() => {
  closed = 0;
  vi.stubGlobal("OffscreenCanvas", Canvas);
});
afterEach(() => vi.unstubAllGlobals());

const OSLO: Outlined = {
  text: "Oslo",
  prefix: "normal 400 ",
  family: "sans-serif",
  px: 16,
  color: "#ffffff",
  line: 0.24,
};

describe("the lines round letters as pictures", () => {
  it("are as large as the text up to twice as large, each text in steps of its own", () => {
    const names = ["Oslo", "København", "Tallinn", "Riga", "Vilnius", "Минск"];
    for (const name of names)
      for (const px of [5, 16, 16.3, 31.9, 64]) {
        const step = pictureStep(name, px);
        expect(step).toBeGreaterThanOrEqual(px * (1 - 1e-9));
        expect(step).toBeLessThan(px * 2 * (1 + 1e-9));
      }
    expect(new Set(names.map((name) => pictureStep(name, 16))).size).toBeGreaterThan(3);
  });

  it("are made once for the sizes of a step, and again for another colour or line", () => {
    const pictures = new OutlinePictures(() => true);
    const step = pictureStep("Oslo", 16);
    const first = pictures.get({ ...OSLO, px: step })!;
    expect(first.advance).toBeCloseTo(2 * step, 9);
    // Room for the letters and their accents, and for the line round them.
    expect(first.left).toBeGreaterThan(0.12 * step);
    expect(first.top).toBeGreaterThan(1.07 * step + 0.12 * step);
    expect(pictures.get({ ...OSLO, px: 0.51 * step })).toBe(first);
    expect(pictures.get({ ...OSLO, px: 0.49 * step })).not.toBe(first);
    expect(pictures.get({ ...OSLO, color: "#000000" })).not.toBe(first);
    expect(pictures.get({ ...OSLO, line: 0.1 })).not.toBe(first);
    expect(pictures.size.pictures).toBe(4);
    pictures.clear();
    expect(pictures.size).toEqual({ pictures: 0, bytes: 0 });
    expect(closed).toBe(4);
  });

  it("are not made of large letters, before the font has come, or where a page cannot", () => {
    const pictures = new OutlinePictures(() => true);
    expect(pictures.get({ ...OSLO, px: 65 })).toBeNull();
    expect(pictures.get({ ...OSLO, px: NaN })).toBeNull();
    expect(new OutlinePictures(() => false).get(OSLO)).toBeNull();
    vi.unstubAllGlobals();
    expect(pictures.get(OSLO)).toBeNull();
  });

  it("take no more than their share: those drawn the longest ago go", () => {
    const pictures = new OutlinePictures(() => true);
    const name = (i: number): Outlined => ({ ...OSLO, text: `Town ${i}`, px: 64 });
    const kept = pictures.get(name(0));
    for (let i = 1; i < 1000; i++) {
      pictures.get(name(i));
      // Drawn all the time, so it stays.
      expect(pictures.get(name(0))).toBe(kept);
    }
    const { pictures: count, bytes } = pictures.size;
    expect(bytes).toBeLessThanOrEqual(48 * 2 ** 20);
    expect(closed).toBe(1000 - count);
    expect(closed).toBeGreaterThan(0);
  });
});

describe("a text drawn with one", () => {
  /** Draws "Oslo" at 32 device pixels with its line, at (10, 20) on a canvas turned by `turn`. */
  function draw(outlines: OutlinePictures | undefined, turn = 0) {
    const ctx = new RecordingContext();
    const context = new CanvasDrawContext(
      {
        state: new CanvasState(ctx),
        view: [-4000, -4000, 4000, 4000],
        images: null,
        imageSize: () => undefined,
        measurer: estimateMeasurer,
        families: DEFAULT_FAMILIES,
        layouts: new LayoutCache(),
        ...(outlines !== undefined && { outlines }),
        stored: new StoredLayouts(DEFAULT_FAMILIES),
        t: (label) => label,
      },
      { fillText: 0, textBars: 0, images: 0, imagesIncomplete: false },
    );
    const [cos, sin] = [2 * Math.cos(turn), 2 * Math.sin(turn)];
    context.begin({ a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 }, 2, "full");
    const layout = context.layoutText(
      "Oslo",
      { fontFamily: "sans", fontSize: 100, color: "#112233", align: "left" },
      5000,
    );
    context.drawText(layout, 10, 20, {
      scale: 0.16,
      outline: { color: "#ffffff", width: 4 },
    });
    let matrix: number[] = [];
    const drawn = [];
    for (const { name, args } of ctx.calls)
      if (name === "setTransform") matrix = args as number[];
      else if (["drawImage", "strokeText", "fillText"].includes(name))
        drawn.push({ name, args, matrix });
    return drawn;
  }

  it("has the picture under its letters, as wide as they are and from the same place", () => {
    for (const turn of [0, 0.7]) {
      const drawn = draw(new OutlinePictures(() => true), turn);
      expect(drawn.map(({ name }) => name)).toEqual(["drawImage", "fillText"]);
      const [under, letters] = drawn as [(typeof drawn)[0], (typeof drawn)[0]];
      expect(under.matrix.slice(4)).toEqual(letters.matrix.slice(4));
      const step = pictureStep("Oslo", 32);
      const [a, b, c, d] = under.matrix as [number, number, number, number];
      // From the size of the picture to that of the letters, turned with them.
      expect(Math.hypot(c, d)).toBeCloseTo(32 / step, 9);
      expect(Math.atan2(b, a)).toBeCloseTo(turn, 9);
      // Laid out as four letters of 0.55 each; in the picture they are of 0.5.
      expect(Math.hypot(a, b) * 4 * 0.5 * step).toBeCloseTo(4 * 0.55 * 32, 6);
    }
  });

  it("has the line as it is where there is no picture of it", () => {
    for (const outlines of [undefined, new OutlinePictures(() => false)])
      expect(draw(outlines).map(({ name }) => name)).toEqual(["strokeText", "fillText"]);
  });
});
