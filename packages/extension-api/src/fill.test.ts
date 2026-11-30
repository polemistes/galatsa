// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  backgroundOf,
  BACKGROUND_SETTING,
  DEFAULT_PALETTE,
  fillCss,
  isFill,
  normalizeFill,
  readFill,
  paletteSetting,
  readPalette,
  sameFill,
} from "./fill.ts";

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
