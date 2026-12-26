// SPDX-License-Identifier: GPL-3.0-or-later

// Makes lines coarser by leaving out the points that matter least, after Visvalingam:
// the point that spans the smallest triangle with its two neighbours goes first.
//
// Nothing changes place in relation to anything else: a point stays if another point
// lies in its triangle, or if the line would then coincide with one that is there. So
// a town by the coast does not end up in the sea because of its country's border, no
// area disappears or turns over, and lines never cross. The ends of arcs, where areas
// meet, always stay.

import { type Points, STEPS } from "./grid.ts";

const KILOMETRES_PER_STEP = 40_030 / STEPS;

/** Steps squared to square kilometres, at a height on the globe. */
export function squareKilometres(area: number, y: number): number {
  const latitude = (y * 2 * Math.PI) / STEPS;
  return Math.abs(area) * KILOMETRES_PER_STEP ** 2 * Math.cos(latitude);
}

/**
 * Lines (point numbers) without the points whose triangle is under `limit` square
 * kilometres. A line whose first and last point are the same keeps at least three.
 */
export function thin(
  points: Points,
  lines: readonly (readonly number[])[],
  limit: number,
): number[][] {
  // Each place in a line, linked to the ones before and after it.
  const pointAt: number[] = [];
  const previous: number[] = [];
  const next: number[] = [];
  const firsts: number[] = [];
  const left: number[] = [];
  const lineOf: number[] = [];
  for (const [index, line] of lines.entries()) {
    firsts.push(pointAt.length);
    left.push(line.length);
    for (const [i, point] of line.entries()) {
      const place = pointAt.length;
      pointAt.push(point);
      previous.push(i === 0 ? -1 : place - 1);
      next.push(i === line.length - 1 ? -1 : place + 1);
      lineOf.push(index);
    }
  }
  const segments = new Set<number>();
  const segmentKey = (a: number, b: number): number =>
    Math.min(a, b) * 4_194_304 + Math.max(a, b);
  for (const line of lines) {
    for (let i = 1; i < line.length; i++)
      segments.add(segmentKey(line[i - 1]!, line[i]!));
  }

  // The points still there, in cells about as wide as the triangles that go. A whole
  // number of cells goes round the globe.
  const columns = Math.floor(
    STEPS / Math.max(64, Math.sqrt(limit) / KILOMETRES_PER_STEP),
  );
  const size = STEPS / columns;
  const column = (x: number): number => Math.floor((x + STEPS / 2) / size);
  const row = (y: number): number => Math.floor((y + STEPS / 2) / size);
  const cellAt = (i: number, j: number): number =>
    (((i % columns) + columns) % columns) * (columns + 1) + j;
  const cellOf = (x: number, y: number): number => cellAt(column(x), row(y));
  const cells = new Map<number, Set<number>>();
  const uses = new Map<number, number>();
  for (const point of pointAt) {
    const before = uses.get(point) ?? 0;
    uses.set(point, before + 1);
    if (before > 0) continue;
    const cell = cellOf(points.xs[point]!, points.ys[point]!);
    const set = cells.get(cell);
    if (set) set.add(point);
    else cells.set(cell, new Set([point]));
  }

  const weight = (place: number): number => {
    const b = pointAt[place]!;
    const a = pointAt[previous[place]!]!;
    const c = pointAt[next[place]!]!;
    const area = points.dx(b, a) * points.dy(b, c) - points.dx(b, c) * points.dy(b, a);
    return squareKilometres(area / 2, points.ys[b]!);
  };
  const blocked = (place: number): boolean => {
    const a = pointAt[previous[place]!]!;
    const b = pointAt[place]!;
    const c = pointAt[next[place]!]!;
    if (a === c || segments.has(segmentKey(a, c))) return true;
    const line = lineOf[place]!;
    const closed = pointAt[firsts[line]!] === lines[line]!.at(-1);
    if (closed && left[line]! <= 4) return true;
    const ax = points.dx(b, a);
    const ay = points.dy(b, a);
    const cx = points.dx(b, c);
    const cy = points.dy(b, c);
    // A line along a parallel keeps points enough to say which way round it goes.
    if (Math.abs(cx - ax) > STEPS / 12) return true;
    const area = ax * cy - cx * ay;
    if (area === 0) return false;
    const bx = points.xs[b]!;
    const by = points.ys[b]!;
    const east = column(bx + Math.max(0, ax, cx));
    const north = row(by + Math.max(0, ay, cy));
    for (let i = column(bx + Math.min(0, ax, cx)); i <= east; i++) {
      for (let j = row(by + Math.min(0, ay, cy)); j <= north; j++) {
        const set = cells.get(cellAt(i, j));
        if (!set) continue;
        for (const p of set) {
          if (p === a || p === b || p === c) continue;
          const px = points.dx(b, p);
          const py = points.dy(b, p);
          const one = (px * cy - cx * py) / area;
          const two = (ax * py - px * ay) / area;
          if (one >= 0 && two >= 0 && one + two <= 1) return true;
        }
      }
    }
    return false;
  };

  const heap = new Heap();
  for (let place = 0; place < pointAt.length; place++) {
    if (previous[place] !== -1 && next[place] !== -1) heap.push(weight(place), place);
  }
  const gone = new Uint8Array(pointAt.length);
  const current = new Float64Array(pointAt.length);
  for (;;) {
    const top = heap.pop();
    if (!top) break;
    const [value, place] = top;
    if (value >= limit) break;
    if (gone[place] || value < current[place]! || blocked(place)) continue;
    // Its neighbours' triangles grow, and never count for less than what went.
    const a = previous[place]!;
    const c = next[place]!;
    gone[place] = 1;
    left[lineOf[place]!]!--;
    segments.delete(segmentKey(pointAt[a]!, pointAt[place]!));
    segments.delete(segmentKey(pointAt[place]!, pointAt[c]!));
    segments.add(segmentKey(pointAt[a]!, pointAt[c]!));
    next[a] = c;
    previous[c] = a;
    const point = pointAt[place]!;
    const remaining = uses.get(point)! - 1;
    uses.set(point, remaining);
    if (remaining === 0) {
      cells.get(cellOf(points.xs[point]!, points.ys[point]!))!.delete(point);
    }
    for (const near of [a, c]) {
      if (previous[near] === -1 || next[near] === -1) continue;
      const heavier = Math.max(value, weight(near));
      current[near] = heavier;
      heap.push(heavier, near);
    }
  }
  return firsts.map((first) => {
    const line: number[] = [];
    for (let place = first; place !== -1; place = next[place]!)
      line.push(pointAt[place]!);
    return line;
  });
}

/** The smallest number first; equal numbers in order of place, so runs are alike. */
class Heap {
  readonly #values: number[] = [];
  readonly #places: number[] = [];

  push(value: number, place: number): void {
    let i = this.#values.length;
    this.#values.push(value);
    this.#places.push(place);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.#less(i, parent)) break;
      this.#swap(i, parent);
      i = parent;
    }
  }

  pop(): readonly [number, number] | undefined {
    if (this.#values.length === 0) return undefined;
    const top = [this.#values[0]!, this.#places[0]!] as const;
    const value = this.#values.pop()!;
    const place = this.#places.pop()!;
    if (this.#values.length > 0) {
      this.#values[0] = value;
      this.#places[0] = place;
      let i = 0;
      for (;;) {
        let least = i;
        for (const child of [2 * i + 1, 2 * i + 2]) {
          if (child < this.#values.length && this.#less(child, least)) least = child;
        }
        if (least === i) break;
        this.#swap(i, least);
        i = least;
      }
    }
    return top;
  }

  #less(i: number, j: number): boolean {
    return (
      this.#values[i]! < this.#values[j]! ||
      (this.#values[i] === this.#values[j] && this.#places[i]! < this.#places[j]!)
    );
  }

  #swap(i: number, j: number): void {
    [this.#values[i], this.#values[j]] = [this.#values[j]!, this.#values[i]!];
    [this.#places[i], this.#places[j]] = [this.#places[j]!, this.#places[i]!];
  }
}
