// SPDX-License-Identifier: GPL-3.0-or-later

// Forest as areas, from the land cover (land-cover.ts): how much of the land round each
// place is forest, and lines where that is one half (docs/adr/0075-forest-and-heights.md).

import { Contour, type Rings } from "./contour.ts";
import { COVER_WIDTH, PICTURE, UNKNOWN, WATER } from "./land-cover.ts";

/**
 * Evergreen and deciduous, needles and leaves, and mixed; and "woody savannas", which
 * have trees on 30 to 60 % of the ground: without them much of what people call forest
 * is missing, such as most of the forest in the north.
 */
const FOREST = [1, 2, 3, 4, 5, 8];

/**
 * What the rows and columns round a place count for, out of 16: 1, 4, 6, 4 and 1. The
 * middle one is REACH rows from either end.
 */
const evenly = (a: number, b: number, c: number, d: number, e: number): number =>
  a + e + 4 * (b + d) + 6 * c;
const REACH = 2;

/**
 * The share of forest in cells of several pixels, evened out over the cells round each,
 * and the lines round where it is over one half. Water does not count: a wood by a lake
 * reaches as far as the kernel over it, and is cut along the shore afterwards.
 */
export class ForestGrid {
  readonly #size: number;
  readonly #width: number;
  readonly #contour: Contour;
  /** The last rows of cells: forest and land, evened out from west to east. */
  readonly #rows: Row[] = [];

  /** `size`: pixels along the side of a cell. `first`: the first row of pictures. */
  constructor(size: number, first: number) {
    this.#size = size;
    this.#width = COVER_WIDTH / size;
    this.#contour = new Contour(this.#width, (first * PICTURE) / size - REACH);
    for (let i = 0; i < 2 * REACH; i++) this.#rows.push(this.#emptyRow());
  }

  /** One row of pictures, from the north. Undefined is water. */
  push(cover: Uint8Array | undefined): void {
    const size = this.#size;
    for (let y = 0; y < PICTURE; y += size) {
      const forest = new Float32Array(this.#width);
      const land = new Float32Array(this.#width);
      for (let line = y; cover && line < y + size; line++) {
        let at = line * COVER_WIDTH;
        for (let cell = 0; cell < this.#width; cell++) {
          for (const end = at + size; at < end; at++) {
            const found = cover[at]!;
            land[cell]! += IS_LAND[found]!;
            forest[cell]! += IS_FOREST[found]!;
          }
        }
      }
      this.#rows.push({ forest: evened(forest), land: evened(land) });
      this.#pushMiddle();
    }
  }

  finish(): Rings {
    for (let i = 0; i < 2 * REACH; i++) {
      this.#rows.push(this.#emptyRow());
      this.#pushMiddle();
    }
    return this.#contour.finish();
  }

  /** Gives on the row that has enough rows on both sides now. */
  #pushMiddle(): void {
    const share = new Float32Array(this.#width);
    const [a, b, c, d, e] = this.#rows as [Row, Row, Row, Row, Row];
    for (let i = 0; i < share.length; i++) {
      const land = evenly(a.land[i]!, b.land[i]!, c.land[i]!, d.land[i]!, e.land[i]!);
      if (land === 0) continue;
      share[i] =
        evenly(a.forest[i]!, b.forest[i]!, c.forest[i]!, d.forest[i]!, e.forest[i]!) /
        land;
    }
    this.#contour.push(share);
    this.#rows.shift();
  }

  #emptyRow(): Row {
    return { forest: new Float32Array(this.#width), land: new Float32Array(this.#width) };
  }
}

interface Row {
  readonly forest: Float32Array;
  readonly land: Float32Array;
}

const IS_FOREST = new Uint8Array(256);
for (const found of FOREST) IS_FOREST[found] = 1;
const IS_LAND = new Uint8Array(256).fill(1);
IS_LAND[WATER] = 0;
IS_LAND[UNKNOWN] = 0;

/** A row evened out from west to east, round the globe. */
function evened(row: Float32Array): Float32Array {
  const { length } = row;
  const wide = new Float32Array(length + 2 * REACH);
  wide.set(row.subarray(length - REACH));
  wide.set(row, REACH);
  wide.set(row.subarray(0, REACH), REACH + length);
  for (let i = 0; i < length; i++) {
    row[i] = evenly(wide[i]!, wide[i + 1]!, wide[i + 2]!, wide[i + 3]!, wide[i + 4]!);
  }
  return row;
}
