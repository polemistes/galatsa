// SPDX-License-Identifier: GPL-3.0-or-later

// The colour sets (docs/adr/0078-layers-colours-and-disputed-areas.md). A set is
// part of the file format once it is released, so what is worth keeping to is
// tested: names can be read on every colour a map can have under them, no two
// neighbours look the same, for the colour blind neither, and the sea is not
// mistaken for land.

import { readFile } from "node:fs/promises";
import { isColorValue } from "@galatsa/extension-api";
import { openLayer } from "@galatsa/map-data";
import { layerFiles } from "@galatsa/map-data/files";
import { describe, expect, it } from "vitest";
import { apart, linear } from "./colours-seen.ts";
import { LAYERS, isLayerValue } from "./model.ts";
import { HEIGHT_BANDS } from "./model.ts";
import { ROAD_CLASSES, THEMES, THEME_NAMES, themeOf } from "./theme.ts";

const luminance = (hex: string): number => {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** The contrast of two colours as WCAG 2 has it, 1 to 21. */
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const plain = (fill: unknown): string => {
  expect(fill).toMatch(/^#[0-9a-f]{6}$/);
  return fill as string;
};

describe.each(THEME_NAMES)("the colour set %s", (name) => {
  const theme = THEMES[name];
  const { layers } = theme;

  it("has a value that can be stored for every property of every layer", () => {
    expect(Object.keys(layers).sort()).toEqual(Object.keys(LAYERS).sort());
    for (const [layer, properties] of Object.entries(LAYERS)) {
      const values = layers[layer as keyof typeof layers] as Record<string, unknown>;
      expect(Object.keys(values).sort(), layer).toEqual([...properties].sort());
      for (const [property, value] of Object.entries(values))
        expect(isLayerValue(layer, property, value), `${layer}/${property}`).toBe(true);
    }
    expect(theme.heights).toHaveLength(HEIGHT_BANDS.length);
    const roads = Object.values(theme.roads).flatMap(({ color, edge, thin }) => [
      color,
      edge ?? color,
      thin,
    ]);
    for (const colour of [...theme.tints, ...theme.heights, ...roads])
      expect(isColorValue(colour)).toBe(true);
  });

  it("lets names be read on every surface, 4.5 to 1", () => {
    const land = [layers.land, layers.forest, layers.urban, layers.ice].map(({ fill }) =>
      plain(fill),
    );
    const names = [
      layers.countryNames,
      layers.provinceNames,
      layers.regionNames,
      layers.placeNames,
    ];
    // On the sea too: the names of towns by the coast, and of small islands.
    const sea = plain(layers.sea.fill);
    for (const { color } of names)
      for (const ground of [...land, ...theme.tints, ...theme.heights, sea])
        expect(contrast(color, ground), `${color} on ${ground}`).toBeGreaterThan(4.5);
    for (const [{ color }, ground] of [
      [layers.seaNames, layers.sea],
      [layers.lakeNames, layers.lakes],
      [layers.lakeNames, layers.land],
      [layers.lakeNames, layers.forest],
      [layers.riverNames, layers.land],
      [layers.riverNames, layers.forest],
    ] as const)
      expect(contrast(color, plain(ground.fill)), color).toBeGreaterThan(4.5);
  });

  it("has roads that are seen on open land, in woods and in towns, by the colour blind too", () => {
    const grounds = [layers.land, layers.forest, layers.urban].map(({ fill }) =>
      plain(fill),
    );
    for (const name of ROAD_CLASSES) {
      const { color, edge, thin } = theme.roads[name];
      for (const ground of grounds) {
        const own = apart(color, ground);
        const seen = edge === null ? own : Math.max(own, apart(edge, ground));
        expect(seen, `${name} on ${ground}`).toBeGreaterThan(5.5);
        expect(apart(thin, ground), `${name}, thin, on ${ground}`).toBeGreaterThan(7);
      }
    }
    // A road is told from a lesser one by its width, and not by its colour alone.
    const widths = ROAD_CLASSES.map((name) => theme.roads[name].width);
    for (const [i, width] of widths.slice(1).entries())
      expect(width / widths[i]!).toBeGreaterThan(1.2);
    // The colour of the layer, which the panel shows, is one of theirs.
    expect(layers.roads.color).toBe(theme.roads["major-road"].color);
  });

  it("has colours for neighbours that can be told apart, by the colour blind too", () => {
    // The quiet set is quiet with a colour for each country as well; the borders part them.
    const least = name === "plain" ? 5 : 9;
    const used = theme.tints.slice(0, 9);
    for (const [i, a] of used.entries())
      for (const b of used.slice(i + 1))
        expect(apart(a, b), `${a} and ${b}`).toBeGreaterThan(least);
  });

  it("has a sea that is not land, a forest that is not a field, and bands that are steps", () => {
    const sea = plain(layers.sea.fill);
    expect(apart(sea, plain(layers.land.fill))).toBeGreaterThan(6);
    for (const tint of theme.tints) expect(apart(sea, tint)).toBeGreaterThan(3);
    expect(apart(plain(layers.forest.fill), plain(layers.land.fill))).toBeGreaterThan(6);
    for (const [i, band] of theme.heights.slice(1).entries())
      expect(apart(band, theme.heights[i]!), band).toBeGreaterThan(2.5);
  });
});

describe("the colour sets", () => {
  it("have a colour for every tint of the map data", async () => {
    const read = await openLayer(
      new Uint8Array(await readFile(layerFiles("land", "50m")[0]!)),
    );
    if (!read.ok) throw new Error(read.problem);
    const most = Math.max(...read.value.items.map(({ tint }) => tint ?? 0));
    for (const name of THEME_NAMES)
      expect(THEMES[name].tints.length, name).toBeGreaterThan(most);
  });

  it("are the four that were chosen; one that is not here is drawn as the first", () => {
    expect(THEME_NAMES).toEqual(["atlas", "political", "plain", "dark"]);
    for (const name of ["", "neon", "toString", "__proto__"])
      expect(themeOf(name)).toBe(THEMES.atlas);
  });
});
