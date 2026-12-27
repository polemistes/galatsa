// SPDX-License-Identifier: GPL-3.0-or-later

// The heights of the land, from ETOPO 2022 (docs/adr/0075-forest-and-heights.md). The
// source has the bottom of the sea and of some lakes; maps want the land, and the level
// of the water beside it.

import { SOURCE_SET, fold } from "../../src/format.ts";
import { HEIGHT_MARGIN, HEIGHT_STEP, predictedHeight } from "../../src/heights.ts";
import type { MapLayer, Position } from "../../src/layer.ts";
import { cellsInside, widened } from "./raster.ts";
import type { HeightRaster } from "./tiff.ts";
import { Numbers, pack } from "./write.ts";

/** A water that the source has the bottom of. */
export interface WaterLevel {
  readonly id: string;
  readonly name: string;
  /** Metres above the sea. */
  readonly level: number;
  readonly source: string;
}

export interface WaterLevelsFile {
  readonly waters: readonly WaterLevel[];
}

/** Heights in metres, row by row from 180° west and the north pole. */
export interface Heights {
  readonly perDegree: number;
  readonly values: Float32Array;
}

/**
 * How far, in cells, the shores of the source and of our own layers may be apart: what
 * is lower than a water this near to it is its bottom.
 */
const SHORE = 3;
/** How far, in degrees, from an inland sea what is not land still belongs to it. */
const INLETS = 1;
/**
 * Land lies no deeper than this beside the sea (the lowest in the Netherlands is about
 * seven metres), so what is deeper and joined to the sea is a fjord or a bay that our
 * coast does not have. Deep land has higher land round it: the Dead Sea keeps its place.
 */
const LOWEST_COAST = -10;

/** The four cells beside one; past the poles there is none. */
const beside = (cell: number, width: number): readonly number[] => {
  const column = cell % width;
  return [
    cell - width,
    cell + width,
    column === 0 ? cell + width - 1 : cell - 1,
    column === width - 1 ? cell - width + 1 : cell + 1,
  ];
};

function cellsWhere(cells: Uint8Array, is: (cell: number) => boolean): number[] {
  const found: number[] = [];
  for (let cell = 0; cell < cells.length; cell++) {
    if (cells[cell] === 1 && is(cell)) found.push(cell);
  }
  return found;
}

/** The source with the sea at zero, and the waters whose bottom it has at their level. */
export function landHeights(
  source: HeightRaster,
  layers: { readonly land: MapLayer; readonly lakes: MapLayer; readonly seas: MapLayer },
  waters: readonly WaterLevel[],
): Heights {
  const perDegree = Math.round(1 / source.cell);
  const { width, values } = source;
  if (width !== 360 * perDegree || source.height !== 180 * perDegree) {
    throw new Error("The heights do not cover the whole globe.");
  }
  if (source.west !== -180 || source.north !== 90) {
    throw new Error("The heights do not start at the date line and the north pole.");
  }
  const coast: Position[][] = [];
  for (const item of layers.land.items) {
    if (item.class !== "coast") continue;
    for (const ref of layers.land.lines(item)) coast.push(layers.land.arc(ref));
  }
  const land = cellsInside(coast, perDegree);
  /** Marks cells as sea or water, and those beside them as far as `goesOn` says. */
  const spread = (
    water: Uint8Array,
    open: number[],
    goesOn: (cell: number) => boolean,
  ): void => {
    for (let cell = open.pop(); cell !== undefined; cell = open.pop()) {
      if (water[cell] === 1) continue;
      water[cell] = 1;
      open.push(...beside(cell, width).filter((n) => water[n] === 0 && goesOn(n)));
    }
  };
  const sea = land.map((isLand) => 1 - isLand);
  /** The cells that have got the level of a water by them. */
  const settled = new Uint8Array(values.length);
  for (const { id, level, name } of waters) {
    const isSea = id.startsWith("m:");
    const layer = isSea ? layers.seas : layers.lakes;
    const item = layer.find(id);
    if (!item) throw new Error(`There is no ${name} (${id}) in the map data.`);
    const shape = layer.geometry(item);
    if (shape.type !== "MultiPolygon") throw new Error(`${name} is not an area.`);
    let water = cellsInside(shape.coordinates.flat(), perDegree);
    if (isSea) {
      // The seas are drawn roughly, for their names. This one goes as far as the land,
      // and has inlets that are cut off from it in the grid.
      const start = cellsWhere(
        widened(water, width, INLETS * perDegree),
        (cell) => land[cell] === 0,
      );
      water = new Uint8Array(values.length);
      spread(water, start, (cell) => land[cell] === 0);
    }
    for (const cell of cellsWhere(widened(water, width, SHORE), () => true)) {
      const isWater = water[cell] === 1 || land[cell] === 0;
      values[cell] = isWater ? level : Math.max(level, values[cell]!);
      settled[cell] = 1;
      sea[cell] = 0;
    }
  }
  const isDeep = (cell: number): boolean =>
    settled[cell] === 0 && values[cell]! < LOWEST_COAST;
  const deep = cellsWhere(
    land,
    (cell) => isDeep(cell) && beside(cell, width).some((n) => sea[n] === 1),
  );
  // From the sea into what is too deep to be land.
  spread(sea, deep, isDeep);
  for (let cell = 0; cell < values.length; cell++) if (sea[cell] === 1) values[cell] = 0;
  return { perDegree, values };
}

/** Heights with one cell where there were several, each way: the mean of them. */
export function coarserHeights(heights: Heights, factor: number): Heights {
  const width = 360 * heights.perDegree;
  const perDegree = heights.perDegree / factor;
  const across = 360 * perDegree;
  const values = new Float32Array(across * 180 * perDegree);
  for (let row = 0; row < 180 * perDegree; row++) {
    for (let column = 0; column < across; column++) {
      let sum = 0;
      for (let y = 0; y < factor; y++) {
        for (let x = 0; x < factor; x++) {
          sum += heights.values[(row * factor + y) * width + column * factor + x]!;
        }
      }
      values[row * across + column] = sum / factor ** 2;
    }
  }
  return { perDegree, values };
}

/**
 * The file of a rectangle, its sides whole degrees; undefined when all of it is at sea
 * level. A margin round it, one cell wide, is the same as the edge of the files beside
 * it, so that a height between two cells can be had from one file.
 */
export function heightFile(
  heights: Heights,
  level: string,
  [west, south, east, north]: readonly [number, number, number, number],
): Uint8Array | undefined {
  const { perDegree, values } = heights;
  const width = 360 * perDegree;
  const height = 180 * perDegree;
  const columns = (east - west) * perDegree + 2 * HEIGHT_MARGIN;
  const rows = (north - south) * perDegree + 2 * HEIGHT_MARGIN;
  const steps = new Int16Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    const y = Math.max(
      0,
      Math.min(height - 1, (90 - north) * perDegree + row - HEIGHT_MARGIN),
    );
    for (let column = 0; column < columns; column++) {
      const x = ((west + 180) * perDegree + column - HEIGHT_MARGIN + width) % width;
      steps[row * columns + column] = Math.round(values[y * width + x]! / HEIGHT_STEP);
    }
  }
  if (steps.every((step) => step === 0)) return undefined;
  const numbers = new Numbers();
  for (const [at, step] of steps.entries()) {
    numbers.push(fold(step - predictedHeight(steps, columns, at)));
  }
  const block = numbers.bytes();
  return pack(
    {
      v: 1,
      data: SOURCE_SET,
      layer: "heights",
      level,
      ids: [],
      west,
      south,
      east,
      north,
      perDegree,
      step: HEIGHT_STEP,
      blocks: [["heights", block.length]],
    },
    [block],
  );
}

/** Sides of the rectangles that the finest heights come in, in degrees. */
const TILE = 10;
/** Cells that become one in the coarser level, each way. */
const COARSER = 4;

/** A rectangle by its south-west corner: "N40E010" is from there to N50 and E020. */
const tileName = (west: number, south: number): string =>
  `${south < 0 ? "S" : "N"}${String(Math.abs(south)).padStart(2, "0")}` +
  `${west < 0 ? "W" : "E"}${String(Math.abs(west)).padStart(3, "0")}`;

/**
 * The files of the heights: `heights-60s/` with a rectangle in each, named after the
 * length of a cell in seconds of arc, and `heights-240s.gmd` with the whole globe.
 */
export function heightFiles(heights: Heights): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (let south = -90; south < 90; south += TILE) {
    for (let west = -180; west < 180; west += TILE) {
      const box = [west, south, west + TILE, south + TILE] as const;
      const file = heightFile(heights, "60s", box);
      if (file) files.set(`heights-60s/${tileName(west, south)}.gmd`, file);
    }
  }
  const coarse = coarserHeights(heights, COARSER);
  files.set("heights-240s.gmd", heightFile(coarse, "240s", [-180, -90, 180, 90])!);
  return files;
}

/** src/height-files.ts: an address for each rectangle, written out for the bundler. */
export function heightAddresses(files: Iterable<string>): string {
  const names = [...files].flatMap((file) => {
    const name = /^heights-60s\/(.+)\.gmd$/.exec(file)?.[1];
    return name === undefined ? [] : [name];
  });
  return [
    "// SPDX-License-Identifier: GPL-3.0-or-later",
    "",
    "// Written by scripts/build-data.ts. An address for each rectangle of heights; those",
    "// that are not here have only sea. See files.ts. Vite puts files under 4 kB in the",
    "// script, and there are ninety of them, so each says that it is not to be.",
    "",
    "export const HEIGHT_TILES: Readonly<Record<string, URL>> = {",
    ...names
      .sort()
      .map(
        (name) =>
          `  ${name}: new URL("../data/heights-60s/${name}.gmd?no-inline", import.meta.url),`,
      ),
    "};",
    "",
  ].join("\n");
}
