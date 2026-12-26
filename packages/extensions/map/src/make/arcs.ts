// SPDX-License-Identifier: GPL-3.0-or-later

// From lines and rings of whole-numbered points to the arcs they share: the
// stretches between the points where more than two lines meet or part (as in
// TopoJSON, https://github.com/topojson/topojson-specification). Two countries
// then have the same border, once, so that they never gape however many of its
// points are left out, and it takes room once.

import type { ArcRef } from "../cut.ts";
import { weigh } from "./thin.ts";
import type { ArcList } from "./write.ts";

/** Lines and rings, gathered. A ring ends with its first point again. */
export class Lines {
  points = new Int32Array(1 << 14);
  #used = 0;
  /** Where each line starts, and the end of the last. */
  readonly start: number[] = [0];
  readonly ring: boolean[] = [];

  /** Points in all. */
  get size(): number {
    return this.#used;
  }

  /** Adds a point to the line being built; the same point again is left out. */
  add(x: number, y: number): void {
    const at = 2 * this.#used;
    if (
      this.#used > this.start[this.start.length - 1]! &&
      this.points[at - 2] === x &&
      this.points[at - 1] === y
    )
      return;
    if (at + 2 > this.points.length) {
      const larger = new Int32Array(2 * this.points.length);
      larger.set(this.points);
      this.points = larger;
    }
    this.points[at] = x;
    this.points[at + 1] = y;
    this.#used++;
  }

  /**
   * Ends the line. Its number, or null (and the line is gone) when it is
   * nothing at this grid: a line of one point, a ring of two.
   */
  end(ring: boolean): number | null {
    const from = this.start[this.start.length - 1]!;
    if (ring && this.#used > from)
      this.add(this.points[2 * from]!, this.points[2 * from + 1]!);
    if (this.#used - from < (ring ? 4 : 2)) {
      this.#used = from;
      return null;
    }
    this.start.push(this.#used);
    this.ring.push(ring);
    return this.ring.length - 1;
  }
}

/** The number of the first point at the same place, for every point. */
function firstOf(points: Int32Array, count: number): Int32Array {
  const first = new Int32Array(count);
  let size = 1024;
  while (size < 2 * count) size *= 2;
  const mask = size - 1;
  const table = new Int32Array(size).fill(-1);
  for (let i = 0; i < count; i++) {
    const x = points[2 * i]!;
    const y = points[2 * i + 1]!;
    let at = (Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca6b)) >>> 0;
    at = (at ^ (at >>> 15)) & mask;
    for (;;) {
      const other = table[at]!;
      if (other < 0) {
        table[at] = i;
        first[i] = i;
        break;
      }
      if (points[2 * other] === x && points[2 * other + 1] === y) {
        first[i] = other;
        break;
      }
      at = (at + 1) & mask;
    }
  }
  return first;
}

/**
 * The arcs of the lines, weighed (thin.ts), and for each line the arcs it is
 * made of. The same lines in the same order always give the same arcs.
 */
export function shareArcs(lines: Lines): {
  readonly arcs: ArcList;
  readonly refs: ArcRef[][];
} {
  const { points, start, ring } = lines;
  const first = firstOf(points, lines.size);
  // Where lines meet or part: a point with other neighbours in one line than
  // in another, and the ends of lines that are not rings.
  const joint = new Uint8Array(lines.size);
  const near = new Int32Array(2 * lines.size).fill(-1);
  const pass = (point: number, a: number, b: number): void => {
    const [low, high] = a < b ? [a, b] : [b, a];
    if (near[2 * point]! < 0) {
      near[2 * point] = low;
      near[2 * point + 1] = high;
    } else if (near[2 * point] !== low || near[2 * point + 1] !== high) joint[point] = 1;
  };
  for (let line = 0; line < ring.length; line++) {
    const from = start[line]!;
    const last = start[line + 1]! - 1;
    for (let i = from + 1; i < last; i++) pass(first[i]!, first[i - 1]!, first[i + 1]!);
    if (ring[line]) pass(first[from]!, first[last - 1]!, first[from + 1]!);
    else {
      joint[first[from]!] = 1;
      joint[first[last]!] = 1;
    }
  }

  const outPoints: number[] = [];
  const outStart: number[] = [0];
  /** Arcs by their ends and length, to find one that is there already. */
  const known = new Map<string, number[]>();
  /** The arc through the points numbered in `path`, as it runs or backwards. */
  const arcOf = (path: readonly number[]): ArcRef => {
    const n = path.length;
    const a = path[0]!;
    const b = path[n - 1]!;
    const key = a < b ? `${a} ${b} ${n}` : `${b} ${a} ${n}`;
    let list = known.get(key);
    if (list === undefined) known.set(key, (list = []));
    for (const arc of list) {
      const at = outStart[arc]!;
      const is = (i: number, j: number): boolean =>
        outPoints[2 * (at + i)] === points[2 * path[j]!] &&
        outPoints[2 * (at + i) + 1] === points[2 * path[j]! + 1];
      let same = true;
      for (let i = 0; same && i < n; i++) same = is(i, i);
      if (same) return arc;
      same = true;
      for (let i = 0; same && i < n; i++) same = is(i, n - 1 - i);
      if (same) return ~arc;
    }
    const arc = outStart.length - 1;
    for (const point of path) outPoints.push(points[2 * point]!, points[2 * point + 1]!);
    outStart.push(outPoints.length / 2);
    list.push(arc);
    return arc;
  };

  const refs = ring.map((isRing, line): ArcRef[] => {
    const from = start[line]!;
    const last = start[line + 1]! - 1;
    let path: number[] = [];
    for (let i = from; i <= last; i++) path.push(first[i]!);
    if (isRing) {
      // From a joint; or, without one, from the point that came first of all,
      // where every ring through the same points then starts.
      let begin = path.findIndex((point) => joint[point] === 1);
      if (begin < 0) {
        begin = 0;
        for (let i = 1; i < path.length; i++) if (path[i]! < path[begin]!) begin = i;
      }
      const open = path.slice(0, -1);
      path = [...open.slice(begin), ...open.slice(0, begin), open[begin]!];
    }
    const own: ArcRef[] = [];
    let since = 0;
    for (let i = 1; i < path.length; i++)
      if (i === path.length - 1 || joint[path[i]!] === 1) {
        own.push(arcOf(path.slice(since, i + 1)));
        since = i;
      }
    return own;
  });
  const weights = new Uint8Array(outPoints.length / 2);
  for (let arc = 0; arc + 1 < outStart.length; arc++)
    weigh(outPoints, outStart[arc]!, outStart[arc + 1]!, weights);
  return { arcs: { points: outPoints, weights, start: outStart }, refs };
}
