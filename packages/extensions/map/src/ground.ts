// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The land of a map as squares, for finding room for names
// (docs/adr/0080-names-on-a-map.md): which area of the map's data each square is in,
// or water. It asks no more of the shapes than a name does.

import type { CutItem, MapCut } from "./cut.ts";
import type { Placed } from "./draw.ts";

/** The side of a square, in line units (`lineUnit`): about a third of a small name's height. */
export const CELL = 6;

export const WATER = -1;
/** Past the edge of the world, on a map that shows it. */
export const OUTSIDE = -2;

export interface Ground {
  readonly cols: number;
  readonly rows: number;
  /** By square, row after row: the number of the area in `land`, WATER or OUTSIDE. */
  readonly owner: Int16Array;
  readonly land: readonly CutItem[];
  /** How many squares each area has, and the rectangle they are in: columns and rows, the last with them. */
  readonly sizes: Int32Array;
  readonly boxes: Int32Array;
  /** The areas' largest pieces, where they are on the map, for those too small for a square. */
  readonly spots: readonly (Spot | null)[];
}

/** The largest piece of an area: its middle and how large it is, in line units. */
export interface Spot {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Fills the squares whose middles are in an area; an even number of its rings round one is a hole. */
export function fillCells(
  { parts }: Pick<CutItem, "parts">,
  { arcs }: Pick<MapCut, "arcs">,
  { k, dx, dy }: Placed,
  cols: number,
  rows: number,
  fill: (from: number, to: number) => void,
): void {
  // Points that matter less than a third of a square are left out.
  const step = CELL / 3 / k;
  const level = Math.min(40, Math.max(-1, Math.floor(2 * Math.log2(step))));
  const crossings: (number[] | undefined)[] = [];
  let first = rows;
  let last = -1;
  for (const { arcs: refs, box } of parts) {
    if (box[3] * k + dy < 0 || box[1] * k + dy > rows * CELL) continue;
    // Smaller than half a square: it holds no middle but by chance.
    if ((box[2] - box[0]) * k < CELL / 2 && (box[3] - box[1]) * k < CELL / 2) continue;
    for (const ref of refs) {
      const arc = ref < 0 ? ~ref : ref;
      const { points, start, count } = arcs.at(level, arc);
      for (let i = 2 * start; i < 2 * (start + count - 1); i += 2) {
        const y0 = (points[i + 1]! * k + dy) / CELL - 0.5;
        const y1 = (points[i + 3]! * k + dy) / CELL - 0.5;
        if (y0 === y1) continue;
        const from = Math.max(0, Math.ceil(Math.min(y0, y1)));
        const to = Math.min(rows - 1, Math.ceil(Math.max(y0, y1)) - 1);
        if (from > to) continue;
        const x0 = (points[i]! * k + dx) / CELL - 0.5;
        const x1 = (points[i + 2]! * k + dx) / CELL - 0.5;
        for (let row = from; row <= to; row++)
          (crossings[row] ??= []).push(x0 + ((row - y0) / (y1 - y0)) * (x1 - x0));
        first = Math.min(first, from);
        last = Math.max(last, to);
      }
    }
  }
  for (let row = first; row <= last; row++) {
    const at = crossings[row];
    if (at === undefined) continue;
    at.sort((a, b) => a - b);
    for (let i = 0; i + 1 < at.length; i += 2) {
      const from = Math.max(0, Math.ceil(at[i]!));
      const to = Math.min(cols - 1, Math.ceil(at[i + 1]!) - 1);
      if (from <= to) fill(row * cols + from, row * cols + to);
    }
  }
}

/** The largest piece of an area that is on a map `w` by `h`, or null. */
function spotOf(
  { parts }: CutItem,
  { k, dx, dy }: Placed,
  w: number,
  h: number,
): Spot | null {
  let best: Spot | null = null;
  for (const { box } of parts) {
    const x0 = Math.max(0, box[0] * k + dx);
    const y0 = Math.max(0, box[1] * k + dy);
    const x1 = Math.min(w, box[2] * k + dx);
    const y1 = Math.min(h, box[3] * k + dy);
    if (x1 < x0 || y1 < y0) continue;
    const spot = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
    if (best === null || spot.w + spot.h > best.w + best.h) best = spot;
  }
  return best;
}

/** The squares of some areas of a cut, that is drawn at `at` on a map `w` by `h` line units. */
export function groundOf(
  land: readonly CutItem[],
  cut: MapCut,
  at: Placed,
  w: number,
  h: number,
): Ground {
  const cols = Math.ceil(w / CELL);
  const rows = Math.ceil(h / CELL);
  const owner = new Int16Array(cols * rows).fill(WATER);
  const sea = cut.layers.get("sea");
  if (sea !== undefined) {
    owner.fill(OUTSIDE);
    for (const item of sea)
      fillCells(item, cut, at, cols, rows, (from, to) => owner.fill(WATER, from, to + 1));
  }
  const areas = land.filter((item) => item.kind === "area" && item.box !== null);
  areas.forEach((item, i) =>
    fillCells(item, cut, at, cols, rows, (from, to) => owner.fill(i, from, to + 1)),
  );
  // On a map whose land does not end at the coast, the sea lies over it
  // (docs/adr/0087-drawing-fine-maps.md).
  for (const item of cut.layers.get("ocean") ?? [])
    fillCells(item, cut, at, cols, rows, (from, to) => owner.fill(WATER, from, to + 1));
  const sizes = new Int32Array(areas.length);
  const boxes = new Int32Array(4 * areas.length);
  for (let row = 0, i = 0; row < rows; row++)
    for (let col = 0; col < cols; col++, i++) {
      const area = owner[i]!;
      if (area < 0) continue;
      const box = 4 * area;
      if (sizes[area]!++ === 0) boxes.set([col, row, col, row], box);
      else {
        if (col < boxes[box]!) boxes[box] = col;
        if (col > boxes[box + 2]!) boxes[box + 2] = col;
        boxes[box + 3] = row;
      }
    }
  return {
    cols,
    rows,
    owner,
    land: areas,
    sizes,
    boxes,
    spots: areas.map((item) => spotOf(item, at, w, h)),
  };
}

/** How much the squares of a rectangle count for together, at once: a table of sums. */
export class Counts {
  readonly col0: number;
  readonly row0: number;
  readonly cols: number;
  readonly rows: number;
  readonly #sums: Int32Array;
  readonly #width: number;

  /** Of the squares from (`col0`, `row0`) on, `cols` by `rows` of them, each `weight`. */
  constructor(
    col0: number,
    row0: number,
    cols: number,
    rows: number,
    weight: (col: number, row: number) => number,
  ) {
    this.col0 = col0;
    this.row0 = row0;
    this.cols = cols;
    this.rows = rows;
    this.#width = cols + 1;
    this.#sums = new Int32Array((cols + 1) * (rows + 1));
    for (let row = 0; row < rows; row++) {
      let sum = 0;
      for (let col = 0; col < cols; col++) {
        sum += weight(col0 + col, row0 + row);
        this.#sums[(row + 1) * this.#width + col + 1] =
          this.#sums[row * this.#width + col + 1]! + sum;
      }
    }
  }

  /** From `col`, `row` up to, and not with, `colEnd`, `rowEnd`. */
  in(col: number, row: number, colEnd: number, rowEnd: number): number {
    const c0 = Math.min(this.cols, Math.max(0, col - this.col0));
    const c1 = Math.min(this.cols, Math.max(0, colEnd - this.col0));
    const r0 = Math.min(this.rows, Math.max(0, row - this.row0)) * this.#width;
    const r1 = Math.min(this.rows, Math.max(0, rowEnd - this.row0)) * this.#width;
    const s = this.#sums;
    return s[r1 + c1]! - s[r1 + c0]! - s[r0 + c1]! + s[r0 + c0]!;
  }
}
