// SPDX-License-Identifier: GPL-3.0-or-later

// The colour picker's workings (docs/adr/0021): colours to and from hue,
// saturation and value, typed colour codes, the square's keys, switching
// between one colour and the gradients, the colour edited at each end, and
// where the panel stands.

import { describe, expect, it } from "vitest";
import {
  colorAt,
  DEFAULT_ANGLE,
  hexToHsv,
  hsvFor,
  hsvToHex,
  modeOf,
  paletteKey,
  parseHex,
  alphaOf,
  withAlpha,
  placePopup,
  shadeAt,
  shadeKey,
  withAngle,
  withColor,
  withMode,
} from "./color-picker.ts";

describe("colours", () => {
  it("go to hue, saturation and value and back unchanged", () => {
    for (const hex of ["#000000", "#ffffff", "#ff0000", "#2563eb", "#16a34a", "#9333ea"])
      expect(hsvToHex(hexToHsv(hex))).toBe(hex);
    expect(hexToHsv("#ff0000")).toEqual({ h: 0, s: 1, v: 1 });
    expect(hexToHsv("#00ff00").h).toBeCloseTo(120);
    expect(hsvToHex({ h: 240, s: 1, v: 1 })).toBe("#0000ff");
    // An alpha part is not the picker's.
    expect(hexToHsv("#ff000080")).toEqual({ h: 0, s: 1, v: 1 });
  });

  it("keep the hue shown for greys and black, whose code has none", () => {
    const shown = { h: 200, s: 0.8, v: 0.5 };
    expect(hsvFor("#000000", shown)).toEqual({ h: 200, s: 0.8, v: 0 });
    expect(hsvFor("#808080", shown).h).toBe(200);
    expect(hsvFor("#ff0000", shown)).toEqual({ h: 0, s: 1, v: 1 });
  });

  it("are typed as codes of six or three digits, or eight or four with opacity, with or without #", () => {
    expect(parseHex("#ABCDEF")).toBe("#abcdef");
    expect(parseHex(" abcdef ")).toBe("#abcdef");
    expect(parseHex("#abc")).toBe("#aabbcc");
    expect(parseHex("f00")).toBe("#ff0000");
    expect(parseHex("#ABCDEF80")).toBe("#abcdef80");
    expect(parseHex("f008")).toBe("#ff000088");
    // Fully opaque: without the alpha part.
    expect(parseHex("#abcdefFF")).toBe("#abcdef");
    for (const bad of ["", "#ab", "red", "#ggg000", "#1234567", "#123456789"])
      expect(parseHex(bad)).toBeNull();
  });

  it("have an opacity that can be read and set, opaque colours keeping six digits", () => {
    expect(alphaOf("#123456")).toBe(1);
    expect(alphaOf("#12345680")).toBeCloseTo(128 / 255, 10);
    expect(alphaOf("#12345600")).toBe(0);
    expect(withAlpha("#123456", 0.5)).toBe("#12345680");
    expect(withAlpha("#12345680", 1)).toBe("#123456");
    expect(withAlpha("#123456", 0)).toBe("#12345600");
    expect(withAlpha("#123456", 2)).toBe("#123456");
    expect(withAlpha("#123456", Number.NaN)).toBe("#123456");
    expect(withAlpha("#ABCDEF", 0.999)).toBe("#abcdef");
  });

  it("follow the pointer in the square and the arrow keys", () => {
    const rect = { left: 10, top: 20, width: 100, height: 50 };
    expect(shadeAt(rect, 10, 20)).toEqual({ s: 0, v: 1 });
    expect(shadeAt(rect, 110, 70)).toEqual({ s: 1, v: 0 });
    expect(shadeAt(rect, 500, -100)).toEqual({ s: 1, v: 1 });
    const hsv = { h: 30, s: 0.5, v: 0.5 };
    expect(shadeKey("ArrowRight", false, hsv)).toEqual({ h: 30, s: 0.51, v: 0.5 });
    expect(shadeKey("ArrowDown", true, hsv)).toEqual({ h: 30, s: 0.5, v: 0.4 });
    expect(shadeKey("End", false, hsv)).toEqual({ h: 30, s: 1, v: 0.5 });
    expect(shadeKey("ArrowUp", true, { h: 0, s: 0, v: 0.95 })!.v).toBe(1);
    expect(shadeKey("a", false, hsv)).toBeNull();
  });
});

describe("fills in the picker", () => {
  it("become gradients and back, keeping their colours", () => {
    expect(modeOf(null)).toBe("solid");
    expect(modeOf("#123456")).toBe("solid");
    const linear = withMode("#2563eb", "linear");
    expect(linear).toEqual({
      kind: "linear",
      from: "#2563eb",
      to: "#ffffff",
      angle: DEFAULT_ANGLE,
    });
    // A light colour gets a dark other end.
    expect(withMode("#ffffff", "radial")).toEqual({
      kind: "radial",
      from: "#ffffff",
      to: "#1e293b",
    });
    const angled = withAngle(linear as never, 450);
    expect(angled).toMatchObject({ angle: 90 });
    const radial = withMode(angled, "radial");
    expect(radial).toEqual({ kind: "radial", from: "#2563eb", to: "#ffffff" });
    expect(withMode(radial, "linear")).toMatchObject({ angle: DEFAULT_ANGLE });
    expect(withMode(radial, "solid")).toBe("#2563eb");
    expect(withMode(null, "linear")).toMatchObject({ from: "#000000" });
  });

  it("edit one colour at a time: the fill's own, or one end", () => {
    const fill = { kind: "radial", from: "#000000", to: "#ffffff" } as const;
    expect(colorAt(fill, "to")).toBe("#ffffff");
    expect(withColor(fill, "to", "#ff0000")).toEqual({ ...fill, to: "#ff0000" });
    expect(withColor("#000000", "to", "#ff0000")).toBe("#ff0000");
    expect(withColor(null, "from", "#ff0000")).toBe("#ff0000");
    expect(colorAt(null, "from")).toBeNull();
  });
});

describe("the panel", () => {
  it("moves along the palette with the arrow keys, round", () => {
    expect(paletteKey("ArrowRight", 7, 8)).toBe(0);
    expect(paletteKey("ArrowLeft", 0, 8)).toBe(7);
    expect(paletteKey("End", 2, 8)).toBe(7);
    expect(paletteKey("x", 2, 8)).toBeNull();
  });

  it("stands below its swatch, else above, inside the window", () => {
    const size = { width: 248, height: 300 };
    const window = { width: 800, height: 600 };
    expect(placePopup({ left: 100, top: 50, bottom: 80 }, size, window)).toEqual({
      x: 100,
      y: 84,
    });
    expect(placePopup({ left: 700, top: 500, bottom: 530 }, size, window)).toEqual({
      x: 800 - 8 - 248,
      y: 500 - 4 - 300,
    });
    expect(
      placePopup({ left: 0, top: 200, bottom: 230 }, { width: 248, height: 590 }, window),
    ).toEqual({ x: 8, y: 8 });
  });
});
