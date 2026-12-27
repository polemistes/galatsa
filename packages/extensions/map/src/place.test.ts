// SPDX-License-Identifier: GPL-3.0-or-later

// A place as it is stored (place.ts): its reader, where its name stands round the
// symbol, and how it is found with the pointer.

import type { ElementData } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import { SIDES, namePlace, nameText, placeView, readPlace, sideNear } from "./place.ts";
import { SYMBOLS, symbolOf } from "./symbols.ts";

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
    const model = read({ symbol: "castle", image: "x", hold: 0.1 } as never, problems);
    expect(problems).toEqual([]);
    expect(model.symbol).toBe("castle");
    expect(symbolOf("castle").name).toBe("dot");
    expect(SYMBOLS.map(({ name }) => name)).toEqual(["dot", "ring", "star"]);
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
});
