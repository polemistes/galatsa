// SPDX-License-Identifier: GPL-3.0-or-later

// The dashed outline while editing (docs/adr/0022): drawn for every frame
// that draws nothing on the canvas, an invisible one and one in a visible
// style without fill and outline, and for no other.

import type { ElementId } from "@galatsa/core";
import { BASICS } from "@galatsa/extension-basics";
import { setupBasics } from "@galatsa/extension-basics/testing";
import { describe, expect, it } from "vitest";
import { isInvisibleFrame } from "./frames.ts";

describe("the dashed outline of a frame", () => {
  it("is drawn for a frame that draws nothing, and only for it", () => {
    const t = setupBasics();
    const f = t.must<ElementId>(BASICS.frame, { rect: { x: 0, y: 0, w: 100, h: 50 } });
    const set = (key: string, value: unknown) =>
      t.must(BASICS.setFrame, { ids: [f], key, value });
    expect(isInvisibleFrame(t.doc, f)).toBe(true);
    set("style", "rect");
    expect(isInvisibleFrame(t.doc, f)).toBe(false);
    // No outline and no fill: nothing is drawn.
    set("stroke", null);
    expect(isInvisibleFrame(t.doc, f)).toBe(true);
    set("fill", "#fef3c7");
    expect(isInvisibleFrame(t.doc, f)).toBe(false);
    set("fill", null);
    set("stroke", "#000000");
    expect(isInvisibleFrame(t.doc, f)).toBe(false);
    // An outline of width 0 draws nothing either.
    set("strokeWidth", 0);
    expect(isInvisibleFrame(t.doc, f)).toBe(true);
    set("strokeWidth", 3);
    set("style", "none");
    expect(isInvisibleFrame(t.doc, f)).toBe(true);
  });
});
