// SPDX-License-Identifier: GPL-3.0-or-later

// Paths that are kept from frame to frame (`DrawContext.keptPath`,
// docs/adr/0087-drawing-fine-maps.md): made once for each version, the last few of them
// kept; handed to a browser's canvas as a path of its own, at the element's place, and
// drawn as any other path where there is no such canvas, where the paint is laid out in
// pixels, and far in.

import type { Fill, Path } from "@galatsa/extension-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasState } from "./canvas.ts";
import { CanvasDrawContext } from "./draw-context.ts";
import { StoredLayouts } from "./stored-layout.ts";
import { RecordingContext } from "./test-support.ts";
import { DEFAULT_FAMILIES, estimateMeasurer, LayoutCache } from "./text.ts";
import type { Matrix } from "./transform.ts";

/** What the browser's own path was told. */
class FakePath2D {
  readonly told: string[] = [];
  moveTo = (x: number, y: number): void => void this.told.push(`M${x} ${y}`);
  lineTo = (x: number, y: number): void => void this.told.push(`L${x} ${y}`);
  closePath = (): void => void this.told.push("Z");
}

interface Painted {
  readonly how: "fill" | "stroke" | "clip";
  readonly path: FakePath2D | null;
  readonly matrix: readonly number[];
  readonly lineWidth: number;
  readonly dash: readonly number[];
}

/** A canvas that says which path it was given, where, and with what line. */
class FakeCanvas extends RecordingContext {
  readonly painted: Painted[] = [];
  #matrix: readonly number[] = [];
  #dash: readonly number[] = [];
  #lineWidth = 1;

  override setTransform(...matrix: number[]): void {
    this.#matrix = matrix;
  }
  override setLineDash(dash: number[]): void {
    this.#dash = dash;
  }
  override set lineWidth(width: number) {
    this.#lineWidth = width;
  }
  override get lineWidth(): number {
    return this.#lineWidth;
  }
  #paint(how: Painted["how"], path: unknown): void {
    this.painted.push({
      how,
      path: path instanceof FakePath2D ? path : null,
      matrix: this.#matrix,
      lineWidth: this.#lineWidth,
      dash: this.#dash,
    });
  }
  override fill(path?: unknown): void {
    this.#paint("fill", path);
  }
  override stroke(path?: unknown): void {
    this.#paint("stroke", path);
  }
  override clip(path?: unknown): void {
    this.#paint("clip", path);
  }
}

beforeEach(() => {
  vi.stubGlobal("Path2D", FakePath2D);
  vi.stubGlobal("CanvasRenderingContext2D", FakeCanvas);
});
afterEach(() => vi.unstubAllGlobals());

const AT: Matrix = { a: 2, b: 0, c: 0, d: 2, e: 30, f: 40 };

function contextOn(canvas: RecordingContext, matrix = AT): CanvasDrawContext {
  const context = new CanvasDrawContext(
    {
      state: new CanvasState(canvas),
      view: [0, 0, 800, 600],
      images: null,
      imageSize: () => undefined,
      measurer: estimateMeasurer,
      families: DEFAULT_FAMILIES,
      layouts: new LayoutCache(),
      stored: new StoredLayouts(DEFAULT_FAMILIES),
      t: (label) => label,
    },
    { fillText: 0, textBars: 0, images: 0, imagesIncomplete: false },
  );
  context.begin(matrix, Math.hypot(matrix.a, matrix.b), "full");
  return context;
}

const corner = (path: Path): void => {
  path.moveTo(10, 20);
  path.lineTo(110, 20);
  path.lineTo(110, 70);
};

describe("a kept path", () => {
  it("is made once for each version, and the last few are kept", () => {
    const [owner, other] = [{}, {}];
    const build = vi.fn(corner);
    const context = contextOn(new FakeCanvas());
    const first = context.keptPath(owner, "1", build);
    // Another canvas draws the same: a thumbnail, a picture.
    expect(contextOn(new FakeCanvas()).keptPath(owner, "1", build)).toBe(first);
    expect(build).toHaveBeenCalledTimes(1);
    expect(context.keptPath(other, "1", build)).not.toBe(first);
    for (const version of ["2", "3"]) context.keptPath(owner, version, build);
    expect(context.keptPath(owner, "1", build)).toBe(first);
    expect(build).toHaveBeenCalledTimes(4);
    // A fourth: the one used the longest ago goes, which is the second.
    context.keptPath(owner, "4", build);
    expect(context.keptPath(owner, "1", build)).toBe(first);
    expect(build).toHaveBeenCalledTimes(5);
    context.keptPath(owner, "2", build);
    expect(build).toHaveBeenCalledTimes(6);
  });

  it("is the browser's own, at the element's place, with lines and dashes in its units", () => {
    const canvas = new FakeCanvas();
    const context = contextOn(canvas);
    const path = context.keptPath({}, "", corner);
    context.fill(path, "#112233");
    context.stroke(path, { color: "#000000", width: 3, dash: [4, 2] });
    context.withClip(path, () => {});
    expect(canvas.painted.map(({ how }) => how)).toEqual(["fill", "stroke", "clip"]);
    const [filled] = canvas.painted;
    for (const { path: one, matrix } of canvas.painted) {
      expect(one).toBe(filled!.path);
      expect(matrix).toEqual([2, 0, 0, 2, 30, 40]);
    }
    expect(filled!.path!.told).toEqual(["M10 20", "L110 20", "L110 70"]);
    expect(canvas.painted[1]).toMatchObject({ lineWidth: 3, dash: [4, 2] });
    // Whatever comes after is in device pixels again, without dashes.
    const plain = context.createPath();
    corner(plain);
    context.stroke(plain, { color: "#000000", width: 3 });
    expect(canvas.painted.at(-1)).toMatchObject({
      path: null,
      matrix: [1, 0, 0, 1, 0, 0],
      lineWidth: 6,
      dash: [],
    });
  });

  it("is left out where it is not seen, also turned", () => {
    for (const [matrix, isSeen] of [
      [AT, true],
      [{ ...AT, e: -221 - 5 }, false],
      [{ ...AT, e: -219 }, true],
      // A quarter of a turn: 20 to 70 down is 70 to 20 to the left.
      [{ a: 0, b: 1, c: -1, d: 0, e: 15, f: 0 }, false],
      [{ a: 0, b: 1, c: -1, d: 0, e: 25, f: 0 }, true],
    ] as const) {
      const canvas = new FakeCanvas();
      const context = contextOn(canvas, matrix);
      context.fill(context.keptPath({}, "", corner), "#112233");
      expect(canvas.painted, JSON.stringify(matrix)).toHaveLength(isSeen ? 1 : 0);
    }
  });

  it("is drawn point by point on other canvases, with a gradient, and far in", () => {
    const gradient: Fill = { kind: "linear", from: "#000000", to: "#ffffff", angle: 0 };
    const far: Matrix = {
      a: 2 ** 20,
      b: 0,
      c: 0,
      d: 2 ** 20,
      e: -32 * 2 ** 20,
      f: -25 * 2 ** 20,
    };
    for (const [canvas, fill, matrix] of [
      [new RecordingContext(), "#112233", AT],
      [new FakeCanvas(), gradient, AT],
      [new FakeCanvas(), "#112233", far],
    ] as const) {
      const context = contextOn(canvas, matrix);
      context.fill(context.keptPath({}, "", corner), fill);
      expect(canvas.calls.filter(({ name }) => name === "lineTo").length).toBeGreaterThan(
        1,
      );
      if (canvas instanceof FakeCanvas)
        expect(canvas.painted[0]).toMatchObject({ path: null });
    }
  });
});
