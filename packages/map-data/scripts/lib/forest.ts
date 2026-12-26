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

/** What each row and column round a place counts for, out of 16. */
const KERNEL = [1, 4, 6, 4, 1];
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
  readonly #rows: { readonly forest: Float32Array; readonly land: Float32Array }[] = [];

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
      const row = this.#emptyRow();
      if (cover) {
        for (let line = y; line < y + size; line++) {
          for (let x = 0; x < COVER_WIDTH; x++) {
            const found = cover[line * COVER_WIDTH + x]!;
            if (found === WATER || found === UNKNOWN) continue;
            const cell = (x - (x % size)) / size;
            row.land[cell]!++;
            if (IS_FOREST[found]) row.forest[cell]!++;
          }
        }
      }
      this.#rows.push({ forest: evened(row.forest), land: evened(row.land) });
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
    for (let cell = 0; cell < this.#width; cell++) {
      let forest = 0;
      let land = 0;
      for (const [i, weight] of KERNEL.entries()) {
        const row = this.#rows[i]!;
        forest += weight * row.forest[cell]!;
        land += weight * row.land[cell]!;
      }
      share[cell] = land === 0 ? 0 : forest / land;
    }
    this.#contour.push(share);
    this.#rows.shift();
  }

  #emptyRow(): { forest: Float32Array; land: Float32Array } {
    return { forest: new Float32Array(this.#width), land: new Float32Array(this.#width) };
  }
}

const IS_FOREST = Uint8Array.from({ length: 256 }, (_, found) =>
  FOREST.includes(found) ? 1 : 0,
);

function evened(row: Float32Array): Float32Array {
  const { length } = row;
  return row.map((_, i) => {
    let sum = 0;
    for (const [k, weight] of KERNEL.entries()) {
      sum += weight * row[(i + k - REACH + length) % length]!;
    }
    return sum;
  });
}
