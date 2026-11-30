// SPDX-License-Identifier: GPL-3.0-or-later

// Frame styles (docs/adr/0022): an invisible frame draws nothing of its own
// whatever its data says; a rectangle, an ellipse and corner brackets draw
// their fill under the contents and their outline over them, inside the
// box; a clipping ellipse clips to the ellipse, and what it clips away is
// not hit.

import { FRAME_TYPE, type Element, type FrameData } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import { CanvasRenderer } from "./renderer.ts";
import { sceneFromSnapshot } from "./scene.ts";
import { box, RECT, RecordingContext, record, testHost } from "./test-support.ts";

const VIEW = { width: 400, height: 300, devicePixelRatio: 1 };

function setup(data: FrameData, inside = true) {
  const { host, drawn } = testHost();
  const renderer = new CanvasRenderer({ host });
  const ctx = new RecordingContext();
  renderer.attach(ctx, VIEW);
  renderer.setScene(
    sceneFromSnapshot({
      elements: record([
        ["F", box(FRAME_TYPE, 100, 50, 200, 100, { data: data as never })],
        ...(inside
          ? [["a", box(RECT, 0, 0, 20, 20, { parent: "F" })] as [string, Element]]
          : []),
      ]),
    }),
  );
  // World (0, 0) at the top-left corner of the view, zoom 1.
  renderer.setCamera({ space: null, cx: 200, cy: 150, zoom: 1 });
  renderer.render();
  return { renderer, ctx, drawn };
}

const LOOK: FrameData = { fill: "#ffeeaa", stroke: "#112233", strokeWidth: 4 };

/** The names of the calls that paint or clip, in order. */
function painting(ctx: RecordingContext): string[] {
  return ctx.calls
    .map((c) => c.name)
    .filter((n) => n === "fill" || n === "stroke" || n === "clip" || n === "fillRect");
}

describe("frame styles", () => {
  it("draws nothing of an invisible frame's own, whatever its fill and outline", () => {
    const { ctx, drawn } = setup({ ...LOOK, style: "none" }, false);
    // The canvas's background only.
    expect(painting(ctx)).toEqual(["fillRect"]);
    expect(drawn).toEqual([]);
  });

  it("draws a rectangle's fill under its contents and its outline over them, inside the box", () => {
    const { ctx } = setup({ ...LOOK, style: "rect" });
    const names = ctx.calls.map((c) => c.name);
    const fill = names.indexOf("fill");
    const stroke = names.lastIndexOf("stroke");
    expect(fill).toBeGreaterThan(0);
    expect(stroke).toBeGreaterThan(fill);
    expect(ctx.named("set fillStyle").map((c) => c.args[0])).toContain("#ffeeaa");
    expect(ctx.named("set strokeStyle").map((c) => c.args[0])).toContain("#112233");
    expect(ctx.named("set lineWidth").map((c) => c.args[0])).toContain(4);
    // The outline's centre runs 2 units in from the edge: its outer edge is the box's.
    const points = [...ctx.named("moveTo"), ...ctx.named("lineTo")].map((c) => c.args);
    expect(points).toContainEqual([102, 52]);
    expect(points).toContainEqual([298, 148]);
    expect(points).toContainEqual([300, 150]);
  });

  it("draws an ellipse inside the box, and brackets as four corners", () => {
    const ellipse = setup({ ...LOOK, style: "ellipse" }).ctx;
    const ovals = ellipse.named("ellipse").map((c) => c.args.slice(0, 4));
    // The fill on the box's ellipse, the outline 2 units in.
    expect(ovals).toContainEqual([200, 100, 100, 50]);
    expect(ovals).toContainEqual([200, 100, 98, 48]);

    const brackets = setup({ ...LOOK, style: "brackets" }).ctx;
    expect(brackets.named("ellipse")).toHaveLength(0);
    expect(brackets.named("moveTo").length).toBeGreaterThanOrEqual(4);
    const corner = brackets.named("lineTo").map((c) => c.args);
    // The four corners, 2 units in.
    for (const at of [
      [102, 52],
      [298, 52],
      [298, 148],
      [102, 148],
    ])
      expect(corner).toContainEqual(at);
  });

  it("clips the contents to the ellipse, and to the box in the other styles", () => {
    const ellipse = setup({ style: "ellipse", clip: true }).ctx;
    const names = ellipse.calls.map((c) => c.name);
    const clip = names.indexOf("clip");
    expect(clip).toBeGreaterThan(0);
    expect(names.lastIndexOf("ellipse", clip)).toBeGreaterThan(0);
    // Clipping holds for an invisible frame too, to its box.
    const none = setup({ style: "none", clip: true }).ctx;
    expect(none.named("clip")).toHaveLength(1);
    expect(none.named("ellipse")).toHaveLength(0);
  });

  it("does not hit what a clipping ellipse cuts away", () => {
    const { renderer } = setup({ style: "ellipse", clip: true });
    // `a` is in the frame's top-left corner, outside the ellipse: neither
    // it nor the frame is hit there; inside the ellipse the frame is.
    expect(renderer.hitTest(105, 55)).toBeNull();
    expect(renderer.hitTest(200, 100)).toBe("F");
    const open = setup({ style: "ellipse", clip: false }).renderer;
    expect(open.hitTest(105, 55)).toBe("a");
    const rect = setup({ style: "rect", clip: true }).renderer;
    expect(rect.hitTest(105, 55)).toBe("a");
  });

  it("hits an ellipse only inside its ellipse, so what lies behind its corners is hit", () => {
    const { host } = testHost();
    const renderer = new CanvasRenderer({ host });
    renderer.attach(new RecordingContext(), VIEW);
    renderer.setScene(
      sceneFromSnapshot({
        elements: record([
          ["behind", box(RECT, 90, 40, 30, 30)],
          [
            "F",
            box(FRAME_TYPE, 100, 50, 200, 100, { data: { style: "ellipse" } as never }),
          ],
        ]),
      }),
    );
    renderer.setCamera({ space: null, cx: 200, cy: 150, zoom: 1 });
    expect(renderer.hitTest(105, 55)).toBe("behind");
    expect(renderer.hitTest(110, 100)).toBe("F");
    expect(renderer.hitTest(298, 52)).toBeNull();
    // A rectangle is hit in its corners.
    renderer.setScene(
      sceneFromSnapshot({
        elements: record([
          ["behind", box(RECT, 90, 40, 30, 30)],
          ["F", box(FRAME_TYPE, 100, 50, 200, 100, { data: { style: "rect" } as never })],
        ]),
      }),
    );
    expect(renderer.hitTest(105, 55)).toBe("F");
  });
});
