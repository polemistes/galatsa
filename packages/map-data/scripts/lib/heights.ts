// SPDX-License-Identifier: GPL-3.0-or-later

// The heights of the land, from ETOPO 2022 (docs/adr/0075-forest-and-heights.md). The
// source has the bottom of the sea and of some lakes; maps want the land, and the level
// of the water beside it.

import { DATA_SET, fold } from "../../src/format.ts";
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
/**
 * Land lies no deeper than this beside the sea (the lowest in the Netherlands is about
 * seven metres), so what is deeper and joined to the sea is a fjord or a bay that our
 * coast does not have. Deep land has higher land round it: the Dead Sea keeps its place.
 */
const LOWEST_COAST = -10;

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
  const sea = land.map((isLand) => 1 - isLand);
  for (const { id, level, name } of waters) {
    const layer = id.startsWith("m:") ? layers.seas : layers.lakes;
    const item = layer.find(id);
    if (!item) throw new Error(`There is no ${name} (${id}) in the map data.`);
    const shape = layer.geometry(item);
    if (shape.type !== "MultiPolygon") throw new Error(`${name} is not an area.`);
    const water = cellsInside(shape.coordinates.flat(), perDegree);
    const near = widened(water, width, SHORE);
    for (let cell = 0; cell < values.length; cell++) {
      if (near[cell] === 0) continue;
      const isWater = water[cell] === 1 || land[cell] === 0;
      values[cell] = isWater ? level : Math.max(level, values[cell]!);
      sea[cell] = 0;
    }
  }
  // From the sea into what is too deep to be land.
  const beside = (cell: number): readonly number[] => {
    const column = cell % width;
    return [
      cell - width,
      cell + width,
      column === 0 ? cell + width - 1 : cell - 1,
      column === width - 1 ? cell - width + 1 : cell + 1,
    ];
  };
  const isDeep = (cell: number): boolean =>
    sea[cell] === 0 && values[cell]! < LOWEST_COAST;
  const open: number[] = [];
  for (let cell = 0; cell < values.length; cell++) {
    if (isDeep(cell) && beside(cell).some((next) => sea[next] === 1)) open.push(cell);
  }
  for (let cell = open.pop(); cell !== undefined; cell = open.pop()) {
    sea[cell] = 1;
    open.push(...beside(cell).filter(isDeep));
  }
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
      data: DATA_SET,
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
