// SPDX-License-Identifier: GPL-3.0-or-later

// The colours a new area on a map gets (docs/adr/0084-areas-on-a-map.md): their line
// can be followed on every colour set, two of them can be told apart, also by the
// colour blind, and each is used before one is used again.

import type { ElementData, Rect } from "@galatsa/core";
import type { AreaThere } from "@galatsa/extension-api/editing";
import { describe, expect, it } from "vitest";
import { AREA_COLOURS, areaLook, coloursOn } from "./area-look.ts";
import { apart } from "./colours-seen.ts";
import { readMap, type MapModel } from "./model.ts";
import { THEMES, THEME_NAMES, contrast } from "./theme.ts";

const model = (theme: string, layers = {}): MapModel =>
  readMap(
    { theme, layers: { $y: "map", entries: layers } } as unknown as ElementData,
    () => {},
  );
const MAP: Rect = { x: 0, y: 0, w: 1920, h: 1080 };
const at = (x: number, y: number): Rect => ({ x, y, w: 100, h: 100 });

describe("the colours of areas", () => {
  it.each(THEME_NAMES)("can be followed on the land and the sea of %s", (name) => {
    const { layers } = THEMES[name];
    const { colours } = coloursOn(model(name));
    for (const colour of colours)
      for (const layer of ["land", "sea", "forest"] as const) {
        const under = layers[layer].fill as string;
        // What WCAG asks of lines that say something.
        expect(contrast(colour, under), `${colour} on ${layer}`).toBeGreaterThan(3);
      }
  });

  it("can be told apart, whoever looks", () => {
    for (const colours of Object.values(AREA_COLOURS))
      for (const [i, a] of colours.entries())
        for (const b of colours.slice(i + 1))
          expect(apart(a, b), `${a} and ${b}`).toBeGreaterThan(9);
  });

  it("follow how the map's names are written, not only its colour set", () => {
    expect(coloursOn(model("atlas")).colours).toBe(AREA_COLOURS.light);
    expect(coloursOn(model("dark")).colours).toBe(AREA_COLOURS.dark);
    const light = model("atlas", { "placeNames/color": "#ffffff" });
    expect(coloursOn(light).colours).toBe(AREA_COLOURS.dark);
  });

  it("are each used once before one is used again, and then where it is not beside its like", () => {
    const others: AreaThere[] = [];
    const given: string[] = [];
    for (let i = 0; i < 7; i++) {
      const box = at(i * 101, 0);
      const { fill, outline } = areaLook(model("plain"), MAP, box, others);
      others.push({ box, fill });
      given.push(outline);
    }
    expect(new Set(given.slice(0, 6)).size).toBe(6);
    // Right beside the first: not in its colour, though that is used no more than the others.
    const beside = areaLook(model("plain"), MAP, at(50, 50), others.slice(0, 6));
    expect([given[0], given[1]]).not.toContain(beside.outline);
    // The user's own colours count for none.
    const own = areaLook(model("plain"), MAP, at(0, 0), [{ box: MAP, fill: "#123456" }]);
    expect(own.outline).toBe(given[0]);
  });
});
