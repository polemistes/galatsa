// SPDX-License-Identifier: GPL-3.0-or-later

// Colours of the palette and pattern fills (docs/adr/0059): a colour of the
// palette drawn as the palette is now, in fills, gradients, outlines and the
// background; patterns worked out in device pixels for the part that is
// seen, the same far from the origin as near it, and drawn as their average
// colour where the repeats are smaller than the pixels.

import {
  defineElementView,
  defineViewExtension,
  DEFAULT_PALETTE,
  EXTENSION_API_VERSION,
  readFill,
  ViewHost,
  type Fill,
  type Label,
  type PatternFill,
} from "@galatsa/extension-api";
import type { Json } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import { averageColor, mix } from "./paint.ts";
import { DOTS_MIN_PX, PATTERN_MIN_PX } from "./pattern.ts";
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
        defineElementView<{ fill: Fill; stroke: string | null }>({
          name: "box",
          label: "common:test" as Label,
          typeVersion: 1,
          read: (data) => ({
            fill: readFill(data["fill"]) ?? "#000000",
            stroke: typeof data["stroke"] === "string" ? data["stroke"] : null,
          }),
          draw(model, ctx, b) {
            const p = ctx.createPath();
            p.rect(0, 0, b.w, b.h);
            ctx.fill(p, model.fill, { x: 0, y: 0, w: b.w, h: b.h });
            if (model.stroke !== null) ctx.stroke(p, { color: model.stroke, width: 2 });
          },
        }),
      ],
    }),
  ]);
  if (problems.length) throw new Error(JSON.stringify(problems));
  return host;
}

function setup(
  fill: Fill,
  options: {
    readonly settings?: Record<string, Json>;
    readonly background?: Fill | null;
    readonly at?: { readonly x: number; readonly y: number };
    readonly stroke?: string;
    readonly size?: { readonly w: number; readonly h: number };
  } = {},
) {
  const renderer = new CanvasRenderer({
    host: paintHost(),
    background: options.background === undefined ? "#ffffff" : options.background,
  });
  const ctx = new RecordingContext();
  renderer.attach(ctx, VIEW);
  const at = options.at ?? { x: 0, y: 0 };
  const size = options.size ?? { w: 200, h: 100 };
  renderer.setScene(
    sceneFromSnapshot({
      elements: record([
        [
          "e",
          box(FILLED, at.x, at.y, size.w, size.h, {
            data: {
              fill,
              ...(options.stroke !== undefined ? { stroke: options.stroke } : {}),
            },
          }),
        ],
      ]),
      settings: options.settings ?? {},
    }),
  );
  return { renderer, ctx };
}

/** The fill styles that were set, in order. */
function fillStyles(ctx: RecordingContext): unknown[] {
  return ctx.named("set fillStyle").map((c) => c.args[0]);
}

describe("colours of the palette", () => {
  it("are drawn as the document's palette has them", () => {
    const { renderer, ctx } = setup("palette:2", {
      settings: { "core.palette.2": "#123456" },
    });
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    expect(fillStyles(ctx)).toContain("#123456");
    expect(fillStyles(ctx)).not.toContain("palette:2");
  });

  it("are drawn as the default palette has them where the document sets none", () => {
    const { renderer, ctx } = setup("palette:5");
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    expect(fillStyles(ctx)).toContain(DEFAULT_PALETTE[5]);
  });

  it("keep their own transparency, times the palette colour's", () => {
    const { renderer, ctx } = setup("palette:1/80", {
      settings: { "core.palette.1": "#abcdef" },
    });
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    expect(fillStyles(ctx)).toContain("#abcdef80");
  });

  it("are looked up at the ends of a gradient, in an outline and in the background", () => {
    const { renderer, ctx } = setup(
      { kind: "linear", from: "palette:0", to: "palette:3", angle: 90 },
      {
        settings: {
          "core.palette.0": "#010203",
          "core.palette.3": "#040506",
          "core.palette.6": "#070809",
          "core.palette.7": "#0a0b0c",
        },
        stroke: "palette:6",
        background: "palette:7",
      },
    );
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    const gradient = fillStyles(ctx).find((s) => s instanceof RecordedGradient) as
      RecordedGradient | undefined;
    expect(gradient?.stops).toEqual([
      [0, "#010203"],
      [1, "#040506"],
    ]);
    expect(ctx.named("set strokeStyle").map((c) => c.args[0])).toContain("#070809");
    expect(fillStyles(ctx)).toContain("#0a0b0c");
  });

  it("are drawn in the new colour once the palette changes", () => {
    const settings: Record<string, Json> = { "core.palette.4": "#111111" };
    const renderer = new CanvasRenderer({ host: paintHost(), background: null });
    const ctx = new RecordingContext();
    renderer.attach(ctx, VIEW);
    renderer.setScene(
      sceneFromSnapshot({
        elements: record([
          ["e", box(FILLED, 0, 0, 200, 100, { data: { fill: "palette:4" } })],
        ]),
        settings,
      }),
    );
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    expect(fillStyles(ctx)).toContain("#111111");
    settings["core.palette.4"] = "#222222";
    ctx.calls = [];
    renderer.applyChanges(["e"]);
    renderer.render();
    expect(fillStyles(ctx)).toContain("#222222");
    expect(fillStyles(ctx)).not.toContain("#111111");
  });
});

const STRIPES: PatternFill = {
  kind: "pattern",
  pattern: "stripes",
  color: "#ff0000",
  background: "#0000ff",
  scale: 20,
  angle: 0,
};

/** The polygons of the pattern: the points after each moveTo, up to the next. */
function polygons(ctx: RecordingContext): number[][][] {
  const start = ctx.calls.findIndex((c) => c.name === "clip");
  const out: number[][][] = [];
  for (const call of ctx.calls.slice(start + 1)) {
    if (call.name === "moveTo") out.push([call.args as number[]]);
    else if (call.name === "lineTo") out[out.length - 1]?.push(call.args as number[]);
    else if (call.name === "fill") break;
  }
  return out;
}

describe("a pattern", () => {
  it("draws its background, then its stripes clipped to the path, at zoom 1", () => {
    const { renderer, ctx } = setup(STRIPES);
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    expect(ctx.named("clip")).toHaveLength(1);
    const styles = fillStyles(ctx);
    expect(styles.indexOf("#0000ff")).toBeLessThan(styles.indexOf("#ff0000"));
    // Angle 0: the lines run across, one every 20 units, each half a repeat
    // high, ending on the box's top and every 20 units from it. The box is
    // 100 high, on screen from y 250.
    const bands = polygons(ctx);
    const ends = bands.map((poly) => Math.max(...poly.map((p) => p[1]!)));
    for (const end of ends) expect((((end - 250) % 20) + 20) % 20).toBeCloseTo(0, 6);
    const heights = bands.map(
      (poly) => Math.max(...poly.map((p) => p[1]!)) - Math.min(...poly.map((p) => p[1]!)),
    );
    // Whole bands are 10 high; the screen cuts none here.
    expect(heights.filter((h) => Math.abs(h - 10) < 1e-6).length).toBeGreaterThanOrEqual(
      5,
    );
  });

  it("turns with its angle: at 90 degrees the lines run up and down", () => {
    const { renderer, ctx } = setup({ ...STRIPES, angle: 90 });
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    const bands = polygons(ctx);
    expect(bands.length).toBeGreaterThan(0);
    for (const poly of bands) {
      const xs = poly.map((p) => p[0]!);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(10 + 1e-6);
    }
  });

  it("is its average colour where its repeats are smaller than a few pixels (zoom 2^-10)", () => {
    const { renderer, ctx } = setup(STRIPES, { size: { w: 200_000, h: 100_000 } });
    renderer.setCamera({ space: null, cx: 100_000, cy: 50_000, zoom: 2 ** -10 });
    renderer.render();
    expect(ctx.named("clip")).toHaveLength(0);
    expect(fillStyles(ctx)).toContain(mix("#0000ff", "#ff0000", 0.5));
    expect(averageColor(STRIPES)).toBe(mix("#0000ff", "#ff0000", 0.5));
  });

  it("is drawn piece by piece from a repeat of a few pixels", () => {
    const at = (scale: number) => {
      const { renderer, ctx } = setup({ ...STRIPES, scale });
      renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
      renderer.render();
      return ctx.named("clip").length;
    };
    expect(at(PATTERN_MIN_PX)).toBe(1);
    expect(at(PATTERN_MIN_PX * 0.99)).toBe(0);
    const dots = (scale: number) => {
      const { renderer, ctx } = setup({ ...STRIPES, pattern: "dots", scale });
      renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
      renderer.render();
      return ctx.named("arc").length;
    };
    // 200 x 100 at a repeat of 8: 25 by 12.5, and a row and a column more at the edges.
    expect(dots(DOTS_MIN_PX)).toBeGreaterThanOrEqual(25 * 12);
    expect(dots(DOTS_MIN_PX * 0.99)).toBe(0);
  });

  it("without a background draws only its colour", () => {
    const { renderer, ctx } = setup({ ...STRIPES, background: null });
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    expect(fillStyles(ctx)).not.toContain("#0000ff");
    expect(fillStyles(ctx)).toContain("#ff0000");
  });

  it("looks up colours of the palette", () => {
    const { renderer, ctx } = setup(
      { ...STRIPES, color: "palette:2", background: "palette:3" },
      { settings: { "core.palette.2": "#202020", "core.palette.3": "#303030" } },
    );
    renderer.setCamera({ space: null, cx: 100, cy: 50, zoom: 1 });
    renderer.render();
    expect(fillStyles(ctx)).toEqual(expect.arrayContaining(["#202020", "#303030"]));
  });

  /** The pattern's polygons relative to the screen, for a box at `at` seen at `zoom`. */
  function seen(fill: PatternFill, at: number, zoom: number): number[][][] {
    const w = 1000 / zoom;
    const { renderer, ctx } = setup(fill, {
      at: { x: at, y: at },
      size: { w, h: w },
    });
    renderer.setCamera({ space: null, cx: at + w / 2, cy: at + w / 2, zoom });
    renderer.render();
    return polygons(ctx);
  }

  // Far from the origin of the canvas itself: positions there are as precise
  // as float64 makes them, so 2^20 at zoom 2^20 (a ramme langt fra roten is
  // the end-to-end test's).
  it("is the same far from the origin at zoom 2^20 as near it at zoom 1", () => {
    for (const pattern of ["stripes", "grid", "hatch"] as const) {
      const near = seen({ ...STRIPES, pattern, angle: 30, scale: 40 }, 0, 1);
      // The repeat of 40 units at zoom 1 is 40 / 2^20 units at 2^20.
      const far = seen(
        { ...STRIPES, pattern, angle: 30, scale: 40 * 2 ** -20 },
        2 ** 20,
        2 ** 20,
      );
      expect(far.length).toBe(near.length);
      expect(far.length).toBeGreaterThan(10);
      far.forEach((poly, i) =>
        poly.forEach((p, j) => {
          expect(p[0]).toBeCloseTo(near[i]![j]![0]!, 3);
          expect(p[1]).toBeCloseTo(near[i]![j]![1]!, 3);
        }),
      );
    }
  });

  it("places its dots the same far from the origin at zoom 2^20 as near it at zoom 1", () => {
    const dotsAt = (at: number, zoom: number, scale: number): number[][] => {
      const w = 600 / zoom;
      const { renderer, ctx } = setup(
        { ...STRIPES, pattern: "dots", angle: 0, scale },
        { at: { x: at, y: at }, size: { w, h: w } },
      );
      renderer.setCamera({ space: null, cx: at + w / 2, cy: at + w / 2, zoom });
      renderer.render();
      return ctx.named("arc").map((c) => (c.args as number[]).slice(0, 3));
    };
    const near = dotsAt(0, 1, 30);
    const far = dotsAt(2 ** 20, 2 ** 20, 30 * 2 ** -20);
    expect(far.length).toBe(near.length);
    far.forEach((d, i) => {
      expect(d[0]).toBeCloseTo(near[i]![0]!, 3);
      expect(d[1]).toBeCloseTo(near[i]![1]!, 3);
      expect(d[2]).toBeCloseTo(near[i]![2]!, 6);
    });
  });
});
