// SPDX-License-Identifier: GPL-3.0-or-later

// Lines round the parts of a grid of numbers that are over one half: from a picture of
// forest, cell by cell, to areas with smooth edges ("marching squares"). The grid goes
// round the globe, so an area that reaches across the date line is one.

import { STEPS } from "./grid.ts";

/** Closed lines on the globe, their points in one list after the other. */
export interface Rings {
  /** In steps (grid.ts), whole numbers. */
  readonly xs: Int32Array;
  readonly ys: Int32Array;
  /** Where each ring starts, and the end of the last. A ring's last point is its first. */
  readonly starts: readonly number[];
}

/** Whole numbers in a list that grows. */
class Growing {
  list = new Int32Array(1 << 20);
  length = 0;

  push(value: number): number {
    if (this.length === this.list.length) {
      const larger = new Int32Array(this.length * 2);
      larger.set(this.list);
      this.list = larger;
    }
    this.list[this.length] = value;
    return this.length++;
  }

  whole(): Int32Array {
    return this.list.subarray(0, this.length);
  }
}

const HALF = 0.5;
/** Points keep this far from the grid's own, in cells, so that no two are the same. */
const APART = 0.05;

/** Takes a grid row by row from the north, and gives the lines at the end. */
export class Contour {
  readonly #width: number;
  readonly #xs = new Growing();
  readonly #ys = new Growing();
  /** The point after each point. */
  readonly #next = new Growing();
  #above: Float32Array;
  /** The points on the lines between the middles of the row above; -1 is none. */
  #top: Int32Array;
  #bottom: Int32Array;
  /** The points between the row above and this one. */
  readonly #side: Int32Array;
  #row: number;

  /**
   * `width` is how many cells go round the globe; they are as high as they are wide.
   * `first` is the number of the first row that is given, counted from the north pole.
   * What is not given is nothing.
   */
  constructor(width: number, first: number) {
    this.#width = width;
    this.#above = new Float32Array(width);
    this.#top = new Int32Array(width).fill(-1);
    this.#bottom = new Int32Array(width);
    this.#side = new Int32Array(width);
    this.#row = first - 1;
  }

  /** The numbers in the middles of the next row's cells. Kept, so not to be changed. */
  push(below: Float32Array): void {
    const width = this.#width;
    const above = this.#above;
    const [top, bottom, side] = [this.#top, this.#bottom, this.#side];
    const row = this.#row;
    for (let i = 0; i < width; i++) {
      const a = above[i]!;
      const b = below[i]!;
      const c = below[i + 1 === width ? 0 : i + 1]!;
      side[i] =
        a > HALF === b > HALF ? -1 : this.#point(i + 0.5, row + 0.5 + crossing(a, b));
      bottom[i] =
        b > HALF === c > HALF ? -1 : this.#point(i + 0.5 + crossing(b, c), row + 1.5);
    }
    const next = this.#next.list;
    for (let i = 0; i < width; i++) {
      const j = i + 1 === width ? 0 : i + 1;
      const nw = above[i]! > HALF;
      const sw = below[i]! > HALF;
      const se = below[j]! > HALF;
      const ne = above[j]! > HALF;
      if (nw === sw && sw === se && se === ne) continue;
      // The points between the four corners. A line goes from where the way round the
      // corners, against the clock, comes to what is over, to where it leaves it; what
      // is over is then on the line's right.
      const [n, w, s, e] = [top[i]!, side[i]!, bottom[i]!, side[j]!];
      if (nw === se && ne === sw) {
        // Two corners over, opposite each other: joined if the middle is over too.
        const joined = (above[i]! + above[j]! + below[i]! + below[j]!) / 4 > HALF;
        if (nw) {
          next[n] = joined ? e : w;
          next[s] = joined ? w : e;
        } else {
          next[w] = joined ? n : s;
          next[e] = joined ? s : n;
        }
        continue;
      }
      const from = !nw && sw ? w : !sw && se ? s : !se && ne ? e : n;
      const to = nw && !sw ? w : sw && !se ? s : se && !ne ? e : n;
      next[from] = to;
    }
    this.#above = below;
    [this.#top, this.#bottom] = [bottom, top];
    this.#row++;
  }

  finish(): Rings {
    this.push(new Float32Array(this.#width));
    const count = this.#next.length;
    const next = this.#next.list;
    const done = new Uint8Array(count);
    const xs = new Growing();
    const ys = new Growing();
    const starts = [0];
    for (let start = 0; start < count; start++) {
      if (done[start]) continue;
      let at = start;
      do {
        done[at] = 1;
        xs.push(this.#xs.list[at]!);
        ys.push(this.#ys.list[at]!);
        at = next[at]!;
      } while (at !== start);
      xs.push(this.#xs.list[start]!);
      ys.push(this.#ys.list[start]!);
      starts.push(xs.length);
    }
    return { xs: xs.whole(), ys: ys.whole(), starts };
  }

  /** A new point, its place in cells from the date line and the north pole. */
  #point(x: number, y: number): number {
    const cell = STEPS / this.#width;
    this.#xs.push(Math.round(x * cell) - STEPS / 2);
    this.#next.push(-1);
    return this.#ys.push(Math.round(STEPS / 4 - y * cell));
  }
}

/** How far from one middle to the next the number passes one half. */
const crossing = (a: number, b: number): number =>
  Math.max(APART, Math.min(1 - APART, (HALF - a) / (b - a)));
