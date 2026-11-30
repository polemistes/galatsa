// SPDX-License-Identifier: GPL-3.0-or-later

// Fills (docs/adr/0021): a straight gradient placed on its CSS gradient line
// through the element's matrix, a round one as the unit circle under the
// ellipse's transform, frames filled with a gradient, and the canvas's
// background painted over the whole drawing area the same way at every zoom.

import {
  defineElementView,
  defineViewExtension,
  EXTENSION_API_VERSION,
  linearGradientLine,
  readFill,
  ViewHost,
  type Fill,
  type Label,
} from "@galatsa/extension-api";
import { FRAME_TYPE } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import { CanvasRenderer } from "./renderer.ts";
import { sceneFromSnapshot } from "./scene.ts";
import { box, RecordedGradient, RecordingContext, record } from "./test-support.ts";

const VIEW = { width: 800, height: 600, devicePixelRatio: 1 };
const FILLED = "paint/box";

function paintHost(): ViewHost {
  const host = new ViewHost();
  const problems = host.load([
    defineViewExtension({
      id: "paint",
      version: "0.0.0",
      api: EXTENSION_API_VERSION,
      elementTypes: [
        defineElementView<{ fill: Fill }>({
          name: "box",
          label: "common:test" as Label,
          typeVersion: 1,
          read: (data) => ({ fill: readFill(data["fill"]) ?? "#000000" }),
          draw(model, ctx, b) {
            const p = ctx.createPath();
            p.rect(0, 0, b.w, b.h);
            ctx.fill(p, model.fill, { x: 0, y: 0, w: b.w, h: b.h });
          },
        }),
      ],
    }),
  ]);
  if (problems.length) throw new Error(JSON.stringify(problems));
  return host;
}

function setup(fill: Fill, background: Fill | null = "#ffffff") {
  const renderer = new CanvasRenderer({ host: paintHost(), background });
  const ctx = new RecordingContext();
  renderer.attach(ctx, VIEW);
  renderer.setScene(
    sceneFromSnapshot({
      elements: record([["e", box(FILLED, 0, 0, 200, 100, { data: { fill } })]]),
    }),
  );
  return { renderer, ctx };
}

/** The fill styles that were set, in order. */
function fillStyles(ctx: RecordingContext): unknown[] {
  return ctx.named("set fillStyle").map((c) => c.args[0]);
}

describe("the gradient line", () => {
  it("runs as CSS's: corners take the two colours", () => {
    const b = { x: 0, y: 0, w: 200, h: 100 };
    const right = linearGradientLine(90, b);
    expect(right.start.x).toBeCloseTo(0);
    expect(right.start.y).toBeCloseTo(50);
    expect(right.end.x).toBeCloseTo(200);
    expect(right.end.y).toBeCloseTo(50);
    const down = linearGradientLine(180, b);
    expect(down.start.x).toBeCloseTo(100);
    expect(down.start.y).toBeCloseTo(0);
    expect(down.end.y).toBeCloseTo(100);
    // At 45 degrees the line is long enough to reach the corners' perpendiculars.
    const diagonal = linearGradientLine(45, b);
    const half = (200 * Math.SQRT1_2 + 100 * Math.SQRT1_2) / 2;
    expect(Math.hypot(diagonal.end.x - 100, diagonal.end.y - 50)).toBeCloseTo(half);
  });
});

describe("filling with a gradient", () => {
  it("places a straight gradient through the element's matrix", () => {
    const { renderer, ctx } = setup({
      kind: "linear",
      from: "#ff0000",
      to: "#0000ff",
      angle: 90,
    });
    // Zoom 2 about the box's centre: the box is 400 x 200 device pixels,
    // centred on the screen's centre (400, 300).
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 2 });
    renderer.render();
    const made = ctx.named("createLinearGradient");
    expect(made).toHaveLength(1);
    const [x0, y0, x1, y1] = made[0]!.args as number[];
    expect(x0).toBeCloseTo(200);
    expect(y0).toBeCloseTo(300);
    expect(x1).toBeCloseTo(600);
    expect(y1).toBeCloseTo(300);
    const gradient = fillStyles(ctx).find((s) => s instanceof RecordedGradient) as
      RecordedGradient | undefined;
    expect(gradient?.stops).toEqual([
      [0, "#ff0000"],
      [1, "#0000ff"],
    ]);
  });

  it("places a round gradient as the unit circle under the ellipse's transform", () => {
    const { renderer, ctx } = setup({ kind: "radial", from: "#ffffff", to: "#000000" });
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    expect(ctx.named("createRadialGradient")[0]?.args).toEqual([0, 0, 0, 0, 0, 1]);
    // The last transform before the element's fill: the ellipse through the
    // box's corners (radii 100√2 and 50√2) centred on the screen's centre.
    const fill = ctx.calls.findLastIndex((c) => c.name === "fill");
    const transform = ctx.calls.slice(0, fill).findLast((c) => c.name === "setTransform")!
      .args as number[];
    expect(transform[0]).toBeCloseTo(100 * Math.SQRT2);
    expect(transform[3]).toBeCloseTo(50 * Math.SQRT2);
    expect(transform[4]).toBeCloseTo(400);
    expect(transform[5]).toBeCloseTo(300);
  });

  it("keeps a colour a plain colour", () => {
    const { renderer, ctx } = setup("#123456");
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    expect(ctx.named("createLinearGradient")).toHaveLength(0);
    expect(fillStyles(ctx)).toContain("#123456");
  });

  it("fills a frame with a gradient over its box", () => {
    const renderer = new CanvasRenderer({ host: paintHost() });
    const ctx = new RecordingContext();
    renderer.attach(ctx, VIEW);
    renderer.setScene(
      sceneFromSnapshot({
        elements: record([
          [
            "f",
            box(FRAME_TYPE, 0, 0, 200, 100, {
              data: {
                fill: { kind: "linear", from: "#000000", to: "#ffffff", angle: 0 },
              },
            }),
          ],
        ]),
      }),
    );
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    const [x0, y0, x1, y1] = ctx.named("createLinearGradient")[0]!.args as number[];
    // Upwards: from the bottom edge to the top edge, through the centre.
    expect(x0).toBeCloseTo(400);
    expect(y0).toBeCloseTo(350);
    expect(x1).toBeCloseTo(400);
    expect(y1).toBeCloseTo(250);
  });
});

describe("the canvas's background", () => {
  const background: Fill = { kind: "linear", from: "#0f172a", to: "#38bdf8", angle: 135 };

  /** The background's calls of one frame: up to the first element's fill. */
  function backgroundCalls(zoom: number): unknown[] {
    const { renderer, ctx } = setup("#123456", background);
    renderer.setCamera({ space: null, cx: 1e6, cy: -3e5, zoom });
    renderer.render();
    const end = ctx.calls.findIndex((c) => c.name === "fill");
    return ctx.calls
      .slice(0, end + 1)
      .map((c) => [
        c.name,
        c.args.map((a) =>
          a instanceof RecordedGradient ? [a.kind, a.args, a.stops] : a,
        ),
      ]);
  }

  it("fills the whole drawing area the same way at zoom 2^-20 and 2^20", () => {
    const far = backgroundCalls(2 ** -20);
    const near = backgroundCalls(2 ** 20);
    expect(far).toEqual(near);
    const made = far.find((c) => (c as [string])[0] === "createLinearGradient") as [
      string,
      number[],
    ];
    // The screen's gradient line at 135 degrees: from the upper left to the lower right.
    const line = linearGradientLine(135, { x: 0, y: 0, w: 800, h: 600 });
    expect(made[1]).toEqual([line.start.x, line.start.y, line.end.x, line.end.y]);
  });

  it("is a plain colour by default, and follows setBackground", () => {
    const { renderer, ctx } = setup("#123456", null);
    renderer.setCamera({ space: null, cx: 0, cy: 0, zoom: 1 });
    renderer.render();
    expect(ctx.named("clearRect")).toHaveLength(1);
    ctx.calls = [];
    renderer.setBackground({ kind: "radial", from: "#ffffff", to: "#94a3b8" });
    renderer.render();
    expect(ctx.named("createRadialGradient")).toHaveLength(1);
    ctx.calls = [];
    renderer.setBackground("#fef3c7");
    renderer.render();
    expect(ctx.named("fillRect")[0]?.args).toEqual([0, 0, 800, 600]);
    expect(fillStyles(ctx)).toContain("#fef3c7");
  });

  it("is drawn behind a region drawn to a picture", () => {
    const { renderer } = setup("#123456", background);
    // renderRegion needs a canvas of its own; the recording context stands in.
    const made: RecordingContext[] = [];
    const original = globalThis.OffscreenCanvas;
    class FakeCanvas {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        const ctx = new RecordingContext();
        made.push(ctx);
        return ctx;
      }
      convertToBlob() {
        return Promise.resolve(new Blob([new Uint8Array([1])]));
      }
    }
    (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = FakeCanvas;
    try {
      return renderer
        .renderRegion(
          { space: null, rect: { x: 0, y: 0, w: 200, h: 100 } },
          { width: 160, height: 90, mediaType: "image/png" },
        )
        .then(() => {
          const line = linearGradientLine(135, { x: 0, y: 0, w: 160, h: 90 });
          expect(made[0]!.named("createLinearGradient")[0]?.args).toEqual([
            line.start.x,
            line.start.y,
            line.end.x,
            line.end.y,
          ]);
        });
    } finally {
      (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = original;
    }
  });
});
