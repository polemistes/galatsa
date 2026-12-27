// SPDX-License-Identifier: GPL-3.0-or-later

// A place as it is stored (place.ts): its reader, where its name stands round the
// symbol, and how it is found with the pointer.

import type { ElementData } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import {
  SIDES,
  namePlace,
  nameText,
  placeView,
  readPlace,
  seenPlace,
  sideNear,
} from "./place.ts";
import { symbolOf } from "./symbols.ts";

const BOX = { id: "p", w: 12, h: 12 };
const named = (name: string, data: object = {}): ElementData =>
  ({ text: { $y: "text", delta: [{ insert: `${name}\n` }] }, ...data }) as ElementData;
const read = (data: ElementData, problems: string[] = []) =>
  readPlace(data, (path) => problems.push(path));

describe("a place's data", () => {
  it("is read whatever it holds, and what does not fit is reported", () => {
    const problems: string[] = [];
    expect(read({}, problems)).toMatchObject({
      symbol: "dot",
      image: null,
      hold: null,
      color: "#1e293b",
      outline: "#ffffff",
      textColor: null,
      side: "e",
      move: [0, 0],
      style: "body",
      scale: 1,
    });
    expect(problems).toEqual([]);
    const bad = {
      symbol: 7,
      image: "ship.png",
      hold: 0,
      color: "red",
      outline: [],
      textColor: {},
      side: "up",
      move: [1],
      text: "Oslo",
      style: 3,
      scale: -1,
    };
    expect(read(bad as never, problems)).toEqual(read({}));
    expect(problems.sort()).toEqual(Object.keys(bad).sort());
    for (const value of [null, 0, "x", [], {}, [1, "2"], Number.NaN])
      for (const key of Object.keys(bad))
        expect(() => read({ [key]: value } as never)).not.toThrow();
  });

  it("keeps a symbol of a later version, drawn as a dot, and keys it does not know", () => {
    const problems: string[] = [];
    const model = read({ symbol: "castle", smoke: "x" } as never, problems);
    expect(problems).toEqual([]);
    expect(model.symbol).toBe("castle");
    expect(symbolOf("castle").name).toBe("dot");
  });
});

describe("a place's name", () => {
  it("stands on each side of the symbol, clear of it, and does not move the place", () => {
    for (const side of SIDES) {
      const { letters, style, box } = namePlace(read(named("Trondheim", { side })), BOX);
      const [left, right] = [letters.x + letters.w, letters.x];
      if (side.includes("e")) expect(right, side).toBeGreaterThan(BOX.w / 2);
      if (side.includes("w")) expect(left, side).toBeLessThan(BOX.w / 2);
      if (side.startsWith("n")) expect(letters.y + letters.h, side).toBeLessThan(BOX.h);
      if (side.startsWith("s")) expect(letters.y, side).toBeGreaterThan(0);
      if (side === "n" || side === "s")
        expect(letters.x + letters.w / 2).toBeCloseTo(BOX.w / 2, 9);
      // Held on the side the symbol is: wider letters do not come nearer to it.
      expect(style.align).toBe(
        side.includes("e") ? "left" : side.includes("w") ? "right" : "center",
      );
      expect(box.w).toBeGreaterThan(1.4 * letters.w);
    }
  });

  it("stands where it did when a line is begun after it", () => {
    const where = (name: string) => namePlace(read(named(name)), BOX).letters;
    expect(where("Oslo\n\n")).toEqual(where("Oslo"));
    expect(where("Oslo\nby").y).toBeLessThan(where("Oslo").y);
  });

  it("is found from where its letters are, side by side", () => {
    const model = read(named("Slaget ved Stiklestad\n1030"));
    for (const side of SIDES) {
      const { letters } = namePlace(model, BOX, side, [0, 0]);
      const middle = { x: letters.x + letters.w / 2, y: letters.y + letters.h / 2 };
      const near = sideNear(model, BOX, middle);
      expect(near.side).toBe(side);
      expect(Math.hypot(...near.move)).toBeLessThan(1e-9);
      // A little off, it is moved from there by that little, in the size of the name.
      const off = sideNear(model, BOX, { x: middle.x + 2.4, y: middle.y });
      expect(off.side).toBe(side);
      expect(off.move[0]).toBeCloseTo(2.4 / model.look.fontSize, 9);
    }
  });

  it("is hit by the pointer, and is within the bounds; hidden, it is not", () => {
    const model = read(named("Bergen", { side: "w" }));
    const { letters } = namePlace(model, BOX);
    const at = { x: letters.x + 3, y: letters.y + letters.h / 2 };
    expect(placeView.hitTest!(model, at, BOX, 0)).toBe(true);
    expect(placeView.hitTest!(model, { x: 40, y: 6 }, BOX, 2)).toBe(false);
    expect(placeView.hitTest!(model, { x: 13, y: 6 }, BOX, 2)).toBe(true);
    const bounds = placeView.bounds!(model, BOX);
    expect(bounds.x).toBeLessThan(letters.x);
    expect(bounds.x + bounds.w).toBeGreaterThan(BOX.w);
    const hidden = read(named("Bergen", { side: "none" }));
    expect(placeView.hitTest!(hidden, at, BOX, 0)).toBe(false);
    expect(nameText(hidden)).toBe("Bergen");
  });
});

describe("a place's drawing", () => {
  /** What is drawn at so many pixels to a unit. */
  const drawn = (data: ElementData, scale: number): string[] => {
    const calls: string[] = [];
    const path = new Proxy({}, { get: () => () => {} });
    const ctx = {
      scale,
      // The symbol is small: that says nothing of the name.
      detail: "box",
      createPath: () => path,
      fill: (_: unknown, color: string) => calls.push(`fill ${color}`),
      stroke: (_: unknown, { color }: { color: string }) => calls.push(`stroke ${color}`),
      layoutText: () => ({}),
      drawText: (_: unknown, x: number, _y: number, { outline }: { outline: object }) =>
        calls.push(`text ${x > 0 ? "right" : "left"} ${JSON.stringify(outline)}`),
    };
    placeView.draw(read(data), ctx as never, BOX);
    return calls;
  };
  const data = named("Bergen", { symbol: "ring", color: "#111111", outline: "#eeeeee" });

  it("has the symbol with a line round it, and the name with one", () => {
    const text = `text right ${JSON.stringify({ color: "#eeeeee", width: 0.24 * 24 })}`;
    expect(drawn(data, 1)).toEqual([
      "stroke #eeeeee",
      "fill #111111",
      "fill #eeeeee",
      text,
    ]);
    // The name is read when the ring is a dot, and no longer than that.
    expect(drawn(data, 0.3)).toEqual(["stroke #eeeeee", "fill #111111", text]);
    expect(drawn(data, 0.2)).toEqual(["stroke #eeeeee", "fill #111111"]);
    expect(drawn(data, 0.1)).toEqual([]);
  });

  it("has no name where it is empty or hidden", () => {
    for (const change of [{ text: { $y: "text", delta: [] } }, { side: "none" }])
      expect(drawn({ ...data, ...change } as never, 1)).toHaveLength(3);
  });

  it("is the user's image where it has one, and the symbol where the image is missing", () => {
    const image = `sha256-${"b".repeat(64)}`;
    const seen: unknown[] = [];
    const path = new Proxy({}, { get: () => () => {} });
    const drawnAs = (state: string): string[] => {
      const calls: string[] = [];
      const ctx = {
        scale: 1,
        createPath: () => path,
        fill: () => calls.push("fill"),
        stroke: () => calls.push("stroke"),
        drawImage: (asset: string, dest: object) => {
          seen.push([asset, dest]);
          return state;
        },
      };
      const box = { id: "p", w: 20, h: 10 };
      placeView.draw(read({ image, symbol: "star" } as never), ctx as never, box);
      return calls;
    };
    expect(drawnAs("drawn")).toEqual([]);
    expect(seen).toEqual([[image, { x: 0, y: 0, w: 20, h: 10 }]]);
    // On its way: it is drawn again when it is there.
    expect(drawnAs("loading")).toEqual([]);
    expect(drawnAs("missing")).toEqual(["stroke", "fill"]);
    expect(placeView.assets!(read({ image } as never))).toEqual([image]);
    expect(placeView.assets!(read({}))).toEqual([]);
  });
});

describe("a place that keeps its size on the screen", () => {
  // Where the camera shows 1200 units, 12 of them are a hundredth.
  const model = read(named("Bergen", { hold: 0.01 }));
  const at = (viewHeight?: number) =>
    viewHeight === undefined ? BOX : { ...BOX, viewHeight };

  it("is a share of the height that is seen, and never larger than its box", () => {
    expect(seenPlace(model, at(1200)).times).toBe(1);
    expect(seenPlace(model, at(5000)).times).toBe(1);
    expect(seenPlace(model, at(300)).times).toBeCloseTo(0.25, 12);
    // No camera shows it.
    expect(seenPlace(model, at()).times).toBe(1);
    expect(seenPlace(read(named("Bergen")), at(300)).times).toBe(1);
    // The same on a screen of any number of pixels: they are not asked for.
    expect(placeView.seen!(model, at(300))).toEqual({ x: 4.5, y: 4.5, w: 3, h: 3 });
  });

  it("has its name with it, laid out as before and drawn smaller", () => {
    const texts: unknown[][] = [];
    const path = new Proxy({}, { get: () => () => {} });
    const ctx = {
      scale: 8,
      createPath: () => path,
      fill() {},
      stroke() {},
      layoutText: (...how: unknown[]) => how,
      drawText: (...what: unknown[]) => texts.push(what),
    };
    for (const viewHeight of [1200, 300])
      placeView.draw(model, ctx as never, at(viewHeight));
    const [[layout, x, y, options], [again, x2, y2, smaller]] = texts as [
      [unknown, number, number, object],
      [unknown, number, number, object],
    ];
    expect(again).toEqual(layout);
    expect([x2 - 6, y2 - 6]).toEqual([(x - 6) / 4, (y - 6) / 4]);
    expect(options).toEqual({ scale: 1, outline: { color: "#ffffff", width: 5.76 } });
    expect(smaller).toEqual({ scale: 0.25, outline: { color: "#ffffff", width: 1.44 } });
  });

  it("is found where it is seen, not in all of its box, and stays within its bounds", () => {
    const hits = (x: number, y: number, viewHeight: number, reach = 0): boolean =>
      placeView.hitTest!(model, { x, y }, at(viewHeight), reach);
    expect(hits(1, 1, 1200)).toBe(true);
    expect(hits(1, 1, 300)).toBe(false);
    expect(hits(5, 5, 300)).toBe(true);
    // The middle of its name, near and far.
    const { letters } = namePlace(model, BOX);
    const middle = { x: letters.x + letters.w / 2, y: letters.y + letters.h / 2 };
    expect(hits(middle.x, middle.y, 1200)).toBe(true);
    expect(hits(middle.x, middle.y, 300)).toBe(false);
    expect(hits(6 + (middle.x - 6) / 4, 6 + (middle.y - 6) / 4, 300)).toBe(true);
    const bounds = placeView.bounds!(model, BOX);
    const name = seenPlace(model, at(300)).rect(letters);
    expect(name.x).toBeGreaterThan(bounds.x);
    expect(name.x + name.w).toBeLessThan(bounds.x + bounds.w);
  });

  it("is taken from eight pixels where it is very small, as one that does not keep its size", () => {
    // The tools ask within four pixels; here a pixel is five units, and the symbol 2.4 pixels.
    const small = read(named("", {}));
    const hits = (x: number): boolean =>
      placeView.hitTest!(small, { x, y: 6 }, BOX, 4 * 5);
    expect(hits(6 + 39)).toBe(true);
    expect(hits(6 - 39)).toBe(true);
    expect(hits(6 + 41)).toBe(false);
  });
});
