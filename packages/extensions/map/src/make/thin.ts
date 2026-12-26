// SPDX-License-Identifier: GPL-3.0-or-later

// How much each point of a line matters: the area of the triangle it makes with
// its neighbours at the time it would be taken out, when the point that makes
// the smallest triangle always goes first (M. Visvalingam and J. D. Whyatt,
// "Line generalisation by repeated elimination of points", The Cartographic
// Journal 30, 1993). A point taken out later never counts for less than one
// taken out before it, so the points above any limit are those that would be
// left when everything below it had been taken out.

import { FIXED, weightOf } from "../cut.ts";

/** The weights of points `from` to `end` (their x and y in `points`) are put in `weights`. */
export function weigh(
  points: ArrayLike<number>,
  from: number,
  end: number,
  weights: Uint8Array,
): void {
  weights[from] = FIXED;
  weights[end - 1] = FIXED;
  const count = end - from - 2;
  if (count <= 0) return;
  // Points by their place in the line, 1 to `count`; 0 and count + 1 are the ends.
  const before = new Int32Array(count + 2);
  const after = new Int32Array(count + 2);
  const area = new Float64Array(count + 2);
  const heap = new Int32Array(count + 1);
  /** Where each point is in the heap. */
  const place = new Int32Array(count + 2);
  let size = 0;
  const triangle = (i: number): number => {
    const a = 2 * (from + before[i]!);
    const b = 2 * (from + i);
    const c = 2 * (from + after[i]!);
    const ax = points[a]! - points[b]!;
    const ay = points[a + 1]! - points[b + 1]!;
    const cx = points[c]! - points[b]!;
    const cy = points[c + 1]! - points[b + 1]!;
    return Math.abs(ax * cy - ay * cx) / 2;
  };
  /** Of two with the same area, the first in the line goes first. */
  const less = (i: number, j: number): boolean =>
    area[i]! < area[j]! || (area[i] === area[j] && i < j);
  const put = (at: number, i: number): void => {
    heap[at] = i;
    place[i] = at;
  };
  const up = (start: number, i: number): void => {
    let at = start;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (!less(i, heap[parent]!)) break;
      put(at, heap[parent]!);
      at = parent;
    }
    put(at, i);
  };
  const down = (start: number, i: number): void => {
    let at = start;
    for (;;) {
      let child = 2 * at + 1;
      if (child >= size) break;
      if (child + 1 < size && less(heap[child + 1]!, heap[child]!)) child++;
      if (!less(heap[child]!, i)) break;
      put(at, heap[child]!);
      at = child;
    }
    put(at, i);
  };
  /** The point has another triangle now: up or down to where it belongs. */
  const move = (i: number): void => {
    const at = place[i]!;
    if (at > 0 && less(i, heap[(at - 1) >> 1]!)) up(at, i);
    else down(at, i);
  };
  for (let i = 1; i <= count; i++) {
    before[i] = i - 1;
    after[i] = i + 1;
  }
  for (let i = 1; i <= count; i++) {
    area[i] = triangle(i);
    up(size++, i);
  }
  let most = 0;
  while (size > 0) {
    const i = heap[0]!;
    size--;
    if (size > 0) down(0, heap[size]!);
    most = Math.max(most, area[i]!);
    weights[from + i] = weightOf(most);
    const a = before[i]!;
    const c = after[i]!;
    after[a] = c;
    before[c] = a;
    for (const near of [a, c])
      if (near > 0 && near <= count) {
        area[near] = triangle(near);
        move(near);
      }
  }
}
