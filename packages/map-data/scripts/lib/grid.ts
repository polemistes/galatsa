// SPDX-License-Identifier: GPL-3.0-or-later

// The whole-number grid all map data is rounded to, and the table of points on it.
//
// 10,000,000 steps go round the globe (about 4 metres at the equator), and the same
// step is used from south to north. The grid is a cylinder: the longitudes 180° west
// and 180° east are the same point, so a country that reaches across the date line is
// one piece, and the cut that the sources have there disappears by itself.

/** Steps round the globe. */
export const STEPS = 10_000_000;
/** Steps from the equator to a pole. */
export const POLE = STEPS / 4;
const HALF = STEPS / 2;

/** Degrees to steps, not rounded. */
export const toSteps = (degrees: number): number => (degrees * STEPS) / 360;
/** Steps to degrees. */
export const toDegrees = (steps: number): number => (steps * 360) / STEPS;

/** The same longitude in [-HALF, HALF). */
export function wrap(x: number): number {
  if (x >= -HALF && x < HALF) return x;
  const turned = (((x + HALF) % STEPS) + STEPS) % STEPS;
  return turned - HALF;
}

/** Points on the grid, each once. Points closer than the tolerance become one. */
export class Points {
  readonly xs: number[] = [];
  readonly ys: number[] = [];
  readonly #index = new Map<number, number>();
  readonly #cells = new Map<number, number[]>();
  readonly #tolerance: number;

  /** `tolerance`: a new point nearer to an old one than this becomes the old one. */
  constructor(tolerance: number) {
    this.#tolerance = tolerance;
  }

  get size(): number {
    return this.xs.length;
  }

  /** The point at a place in steps (rounded here), made if it is new. */
  add(x: number, y: number): number {
    const ry = Math.max(-POLE, Math.min(POLE, Math.round(y)));
    const rx = wrap(Math.round(x));
    const key = pointKey(rx, ry);
    const known = this.#index.get(key);
    if (known !== undefined) return known;
    if (this.#tolerance > 0) {
      const near = this.#nearest(rx, ry);
      if (near !== undefined) {
        this.#index.set(key, near);
        return near;
      }
    }
    const index = this.xs.length;
    this.xs.push(rx);
    this.ys.push(ry);
    this.#index.set(key, index);
    if (this.#tolerance > 0) {
      const cell = this.#cell(rx, ry);
      const list = this.#cells.get(cell);
      if (list) list.push(index);
      else this.#cells.set(cell, [index]);
    }
    return index;
  }

  /** Whether a point is at a pole. There all longitudes are the same place. */
  atPole(point: number): boolean {
    return Math.abs(this.ys[point]!) === POLE;
  }

  /** The way east from one point to another, the short way round. */
  dx(from: number, to: number): number {
    return wrap(this.xs[to]! - this.xs[from]!);
  }

  dy(from: number, to: number): number {
    return this.ys[to]! - this.ys[from]!;
  }

  #cell(x: number, y: number): number {
    const size = this.#tolerance;
    return pointKey(Math.floor(x / size), Math.floor(y / size));
  }

  #nearest(x: number, y: number): number | undefined {
    const size = this.#tolerance;
    let best: number | undefined;
    let bestDistance = size * size;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const list = this.#cells.get(this.#cell(wrap(x + i * size), y + j * size));
        if (!list) continue;
        for (const index of list) {
          const dx = wrap(this.xs[index]! - x);
          const dy = this.ys[index]! - y;
          const distance = dx * dx + dy * dy;
          if (distance < bestDistance) {
            bestDistance = distance;
            best = index;
          }
        }
      }
    }
    return best;
  }
}

function pointKey(x: number, y: number): number {
  return (x + HALF) * 8_388_608 + (y + POLE);
}
