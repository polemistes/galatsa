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
import { mix } from "./paint.ts";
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

  it("places a round gradient as a circle of the ellipse's radius under its turn and proportions", () => {
    const { renderer, ctx } = setup({ kind: "radial", from: "#ffffff", to: "#000000" });
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    // Radii 100√2 and 50√2: the circle has the larger, the transform squeezes
    // the other way by a half, and it is centred on the screen's centre.
    const args = ctx.named("createRadialGradient")[0]!.args as number[];
    expect(args.slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
    expect(args[5]).toBeCloseTo(100 * Math.SQRT2);
    const fill = ctx.calls.findLastIndex((c) => c.name === "fill");
    const transform = ctx.calls.slice(0, fill).findLast((c) => c.name === "setTransform")!
      .args as number[];
    expect(transform[0]).toBeCloseTo(1);
    expect(transform[3]).toBeCloseTo(0.5);
    expect(transform[4]).toBeCloseTo(400);
    expect(transform[5]).toBeCloseTo(300);
  });

  it("gives a round gradient at a zoom of 2^30 in numbers of the screen's size, right in the middle", () => {
    const { renderer, ctx } = setup({ kind: "radial", from: "#ffffff", to: "#000000" });
    // 50 units right of the centre (100, 50): a share 50 / (100√2) out.
    renderer.setCamera({ space: null, cx: 150, cy: 50, zoom: 2 ** 30 });
    renderer.render();
    expect(ctx.named("createRadialGradient")).toHaveLength(0);
    const [x0, y0, x1, y1] = ctx.named("createLinearGradient")[0]!.args as number[];
    for (const v of [x0!, y0!, x1!, y1!]) expect(Math.abs(v)).toBeLessThan(2000);
    const gradient = fillStyles(ctx).find(
      (s) => s instanceof RecordedGradient,
    ) as RecordedGradient;
    // The colour at the screen's middle (400, 300), from the gradient given.
    const share =
      ((400 - x0!) * (x1! - x0!) + (300 - y0!) * (y1! - y0!)) /
      ((x1! - x0!) ** 2 + (y1! - y0!) ** 2);
    const middle = mix(gradient.stops[0]![1], gradient.stops[1]![1], share);
    const expected = mix("#ffffff", "#000000", 50 / (100 * Math.SQRT2));
    const channel = (c: string, i: number) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
    for (let i = 0; i < 3; i++)
      expect(Math.abs(channel(middle, i) - channel(expected, i))).toBeLessThanOrEqual(1);
  });

  it("gives a round gradient seen at its centre at a zoom of 2^30 as a circle as far as the screen", () => {
    const { renderer, ctx } = setup({ kind: "radial", from: "#ffffff", to: "#000000" });
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 2 ** 30 });
    renderer.render();
    const radius = (ctx.named("createRadialGradient")[0]!.args as number[])[5]!;
    // The screen's corner is 500 pixels from its middle (squeezed: at most 1000).
    expect(radius).toBeGreaterThan(500);
    expect(radius).toBeLessThan(1100);
    const fill = ctx.calls.findLastIndex((c) => c.name === "fill");
    const transform = ctx.calls.slice(0, fill).findLast((c) => c.name === "setTransform")!
      .args as number[];
    expect(transform.map((v) => Math.round(v * 1e6) / 1e6)).toEqual([
      1, 0, 0, 0.5, 400, 300,
    ]);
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
                style: "rect",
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
