// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  backgroundOf,
  BACKGROUND_SETTING,
  DEFAULT_PALETTE,
  fillColor,
  fillCss,
  fillUsesPalette,
  isColorValue,
  isFill,
  isFillColor,
  normalizeFill,
  paletteColor,
  paletteRef,
  PATTERN_SHARE,
  PATTERNS,
  patternCoverage,
  readFill,
  paletteSetting,
  readPalette,
  resolveColor,
  resolveFill,
  sameFill,
} from "./fill.ts";
import { dashStyle, isStrokeDash, STROKE_DASHES } from "./stroke-dash.ts";

describe("fills", () => {
  it("reads colours and the two gradients, and nothing else", () => {
    expect(readFill("#AABBCC")).toBe("#AABBCC");
    expect(readFill("#aabbcc80")).toBe("#aabbcc80");
    expect(
      readFill({ kind: "linear", from: "#000000", to: "#ffffff", angle: 450 }),
    ).toEqual({ kind: "linear", from: "#000000", to: "#ffffff", angle: 90 });
    expect(readFill({ kind: "radial", from: "#000000", to: "#ffffff" })).toEqual({
      kind: "radial",
      from: "#000000",
      to: "#ffffff",
    });
    for (const bad of [
      null,
      "red",
      "#abc",
      { kind: "linear", from: "#000000", to: "#ffffff" },
      { kind: "linear", from: "#000000", to: "#ffffff", angle: Infinity },
      { kind: "radial", from: "#000000", to: "red" },
      { kind: "radial", from: "#000000", to: "#ffffff", angle: 0 },
      { kind: "conic", from: "#000000", to: "#ffffff" },
      ["#000000"],
    ])
      expect(readFill(bad)).toBeUndefined();
  });

  it("lets commands write only fills with their angle in range", () => {
    expect(isFill({ kind: "linear", from: "#000000", to: "#ffffff", angle: 359 })).toBe(
      true,
    );
    expect(isFill({ kind: "linear", from: "#000000", to: "#ffffff", angle: 360 })).toBe(
      false,
    );
    expect(isFill({ kind: "linear", from: "#000000", to: "#ffffff", angle: -90 })).toBe(
      false,
    );
  });

  it("normalises and compares", () => {
    const a = { kind: "linear", from: "#FF0000", to: "#00FF00", angle: -45 } as const;
    expect(normalizeFill(a)).toEqual({
      kind: "linear",
      from: "#ff0000",
      to: "#00ff00",
      angle: 315,
    });
    expect(sameFill(a, { ...a, from: "#ff0000", angle: 315 })).toBe(true);
    expect(sameFill("#FFFFFF", "#ffffff")).toBe(true);
    expect(sameFill(null, "#ffffff")).toBe(false);
    expect(sameFill(null, null)).toBe(true);
  });

  it("is shown in the page as CSS shows it", () => {
    expect(fillCss("#123456")).toBe("#123456");
    expect(fillCss({ kind: "linear", from: "#000000", to: "#ffffff", angle: 90 })).toBe(
      "linear-gradient(90deg, #000000, #ffffff)",
    );
    expect(fillCss({ kind: "radial", from: "#000000", to: "#ffffff" })).toBe(
      "radial-gradient(#000000, #ffffff)",
    );
  });
});

describe("the document's colours", () => {
  it("reads the background, null where there is none or it is not a fill", () => {
    expect(backgroundOf({})).toBeNull();
    expect(backgroundOf({ [BACKGROUND_SETTING]: "blue" })).toBeNull();
    expect(backgroundOf({ [BACKGROUND_SETTING]: "#0000ff" })).toBe("#0000ff");
  });

  it("reads eight palette colours, the default's where the stored one is not a colour", () => {
    expect(readPalette(() => undefined)).toEqual(DEFAULT_PALETTE);
    expect(DEFAULT_PALETTE).toHaveLength(8);
    const stored: { [key: string]: unknown } = {
      [paletteSetting(0)]: "#ABCDEF",
      [paletteSetting(1)]: 3,
      [paletteSetting(2)]: "#000000",
    };
    expect(paletteSetting(7)).toBe("core.palette.7");
    const read = readPalette((key) => stored[key]);
    expect(read).toHaveLength(8);
    expect(read[0]).toBe("#abcdef");
    expect(read[1]).toBe(DEFAULT_PALETTE[1]);
    expect(read[2]).toBe("#000000");
    expect(read.slice(3)).toEqual(DEFAULT_PALETTE.slice(3));
  });
});

describe("colours of the palette (docs/adr/0059)", () => {
  it("are read where a colour is, and refused when they name no palette colour", () => {
    for (const ok of ["palette:0", "palette:7", "palette:3/80", "palette:3/AB"]) {
      expect(isColorValue(ok)).toBe(true);
      expect(readFill(ok)).toBe(ok);
      expect(isFill(ok)).toBe(true);
    }
    for (const bad of [
      "palette:8",
      "palette:-1",
      "palette:1/8",
      "palette:1/800",
      "palette:",
      "Palette:1",
      "palette:1 ",
    ]) {
      expect(isColorValue(bad)).toBe(false);
      expect(readFill(bad)).toBeUndefined();
    }
    expect(isFillColor("palette:1")).toBe(false);
    expect(readFill({ kind: "radial", from: "palette:2", to: "#ffffff" })).toEqual({
      kind: "radial",
      from: "palette:2",
      to: "#ffffff",
    });
  });

  it("say which palette colour they follow, with their own transparency", () => {
    expect(paletteRef("palette:4")).toEqual({ index: 4, alpha: 1 });
    expect(paletteRef("palette:4/00")).toEqual({ index: 4, alpha: 0 });
    expect(paletteRef("#123456")).toBeNull();
    expect(paletteColor(2)).toBe("palette:2");
    expect(paletteColor(2, 0.5)).toBe("palette:2/80");
    expect(paletteColor(2, 0.999)).toBe("palette:2");
  });

  it("are looked up in the palette, other colours left as they are", () => {
    const palette = ["#000000", "#ffffff", "#ff000080"];
    expect(resolveColor("palette:1", palette)).toBe("#ffffff");
    expect(resolveColor("palette:1/80", palette)).toBe("#ffffff80");
    // The palette colour's own transparency and the colour's are multiplied.
    expect(resolveColor("palette:2", palette)).toBe("#ff000080");
    expect(resolveColor("palette:2/80", palette)).toBe("#ff000040");
    // A palette too short: the default's colour.
    expect(resolveColor("palette:6", palette)).toBe(DEFAULT_PALETTE[6]);
    expect(resolveColor("#abcdef", palette)).toBe("#abcdef");
    expect(resolveColor("rgb(1 2 3)", palette)).toBe("rgb(1 2 3)");
    expect(
      resolveFill(
        { kind: "linear", from: "palette:0", to: "palette:1", angle: 90 },
        palette,
      ),
    ).toEqual({ kind: "linear", from: "#000000", to: "#ffffff", angle: 90 });
    expect(fillUsesPalette("palette:0")).toBe(true);
    expect(fillUsesPalette({ kind: "radial", from: "#000000", to: "palette:1" })).toBe(
      true,
    );
    expect(fillUsesPalette("#000000")).toBe(false);
    expect(fillUsesPalette(null)).toBe(false);
  });

  it("show in a swatch as the palette has them", () => {
    expect(fillCss("palette:2", ["#000000", "#111111", "#222222"])).toBe("#222222");
  });
});

describe("patterns (docs/adr/0059)", () => {
  const stripes = {
    kind: "pattern",
    pattern: "stripes",
    color: "#FF0000",
    background: "palette:1",
    scale: 12,
    angle: 405,
  } as const;

  it("are read with exactly their keys, the angle within [0, 360)", () => {
    expect(readFill(stripes)).toEqual({ ...stripes, angle: 45 });
    expect(readFill({ ...stripes, background: null })).toEqual({
      ...stripes,
      background: null,
      angle: 45,
    });
    for (const pattern of PATTERNS)
      expect(readFill({ ...stripes, pattern, angle: 0 })).toMatchObject({ pattern });
    for (const bad of [
      { ...stripes, pattern: "waves" },
      { ...stripes, color: null },
      { ...stripes, color: "red" },
      { ...stripes, background: "palette:9" },
      { ...stripes, scale: 0 },
      { ...stripes, scale: -2 },
      { ...stripes, scale: Infinity },
      { ...stripes, scale: "12" },
      { ...stripes, angle: NaN },
      { ...stripes, extra: 1 },
      { kind: "pattern", pattern: "dots", color: "#000000", scale: 4, angle: 0 },
    ])
      expect(readFill(bad)).toBeUndefined();
  });

  it("may be written with their angle in range, and are written in lower case", () => {
    expect(isFill(stripes)).toBe(false);
    expect(isFill({ ...stripes, angle: 45 })).toBe(true);
    expect(normalizeFill({ ...stripes, angle: 45 })).toEqual({
      ...stripes,
      color: "#ff0000",
      angle: 45,
    });
    expect(
      sameFill({ ...stripes, angle: 45 }, { ...stripes, color: "#ff0000", angle: 45 }),
    ).toBe(true);
    expect(fillColor({ ...stripes, angle: 45 })).toBe("#FF0000");
  });

  it("cover a share of the area with their colour: what they average to", () => {
    expect(patternCoverage("stripes")).toBe(PATTERN_SHARE.stripes);
    expect(patternCoverage("hatch")).toBe(PATTERN_SHARE.hatch);
    expect(patternCoverage("grid")).toBeCloseTo(1 - (1 - PATTERN_SHARE.grid) ** 2);
    expect(patternCoverage("dots")).toBeCloseTo(Math.PI * PATTERN_SHARE.dots ** 2);
    for (const p of PATTERNS) {
      expect(patternCoverage(p)).toBeGreaterThan(0);
      expect(patternCoverage(p)).toBeLessThan(1);
    }
  });

  it("show in a swatch as CSS backgrounds, the palette's colours looked up", () => {
    const css = fillCss({ ...stripes, angle: 45 }, ["#000000", "#00ff00"]);
    expect(css).toContain("repeating-linear-gradient(45deg");
    expect(css).toContain("#FF0000");
    expect(css).toMatch(/, #00ff00$/);
    expect(
      fillCss({ ...stripes, pattern: "dots", background: null, angle: 0 }),
    ).toContain("radial-gradient(circle");
  });

  it("are not the canvas's background, which is the screen's", () => {
    expect(backgroundOf({ [BACKGROUND_SETTING]: { ...stripes, angle: 45 } })).toBeNull();
    expect(backgroundOf({ [BACKGROUND_SETTING]: "palette:3" })).toBe("palette:3");
  });
});

describe("kinds of line (docs/adr/0059)", () => {
  it("are solid, dashed or dotted, and give dashes in widths of the line", () => {
    expect(STROKE_DASHES).toEqual(["solid", "dash", "dot"]);
    expect(isStrokeDash("dash")).toBe(true);
    expect(isStrokeDash("wavy")).toBe(false);
    expect(dashStyle("solid", 4)).toEqual({});
    expect(dashStyle("dash", 2)).toEqual({ dash: [8, 6] });
    expect(dashStyle("dot", 3)).toEqual({ dash: [3, 3] });
    // A line of no width has no dashes (they would be of no length).
    expect(dashStyle("dash", 0)).toEqual({});
  });
});
