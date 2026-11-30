// SPDX-License-Identifier: GPL-3.0-or-later

// What the player reads of slides that follow any element and of the
// overview (docs/adr/0001, section 6.2; docs/adr/0020): their steps and
// names, and the camera that shows them, worked out from the document as it
// is when they are shown.

import { stopRegion } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import { readSteps, sourceFromSnapshot, viewOfRegion } from "./model.ts";
import { element, route, stop, type TestDocument } from "./test-support.ts";

const SCREEN = { width: 1600, height: 900 };

describe("slides that follow an element, and the overview", () => {
  it("plays them by the element's name and fits what they show to the screen", () => {
    const doc: TestDocument = {
      elements: {
        box: element({
          name: "Chart",
          pos: { x: 100, y: 100, space: null },
          size: { w: 200, h: 100 },
        }),
        far: element({ pos: { x: 1000, y: 500, space: null }, size: { w: 100, h: 100 } }),
        // A background (an image used as one) is not content: the overview leaves it out.
        back: element({
          pos: { x: -5000, y: -5000, space: null },
          size: { w: 20000, h: 20000 },
          ext: { "core.background": true },
        }),
      },
      stops: {
        follows: stop({ kind: "element", element: "box", padding: 0.1 }),
        all: stop({ kind: "overview", padding: 0.05 }),
        gone: stop({ kind: "element", element: "missing", padding: 0 }),
      },
      routes: { main: route(["follows", "all", "gone"]) },
    };
    const source = sourceFromSnapshot(doc);
    const steps = readSteps(source, doc, "main");
    // The slide whose element is missing entirely is skipped.
    expect(steps.map((s) => [s.stop, s.name])).toEqual([
      ["follows", "Chart"],
      ["all", ""],
    ]);
    // 10 % of the larger side around the box: 240 x 140, centred on (200, 150).
    const view = viewOfRegion(stopRegion(doc, source.resolver, "follows")!, SCREEN);
    expect(view).toEqual({
      space: null,
      cx: 200,
      cy: 150,
      zoom: Math.min(1600 / 240, 900 / 140),
    });
    // The overview: everything, from (100, 100) to (1100, 600), with 5 %.
    const all = viewOfRegion(stopRegion(doc, source.resolver, "all")!, SCREEN);
    expect(all.cx).toBe(600);
    expect(all.cy).toBe(350);
    expect(all.zoom).toBeCloseTo(Math.min(1600 / 1100, 900 / 600), 12);
  });
});
