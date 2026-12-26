// SPDX-License-Identifier: GPL-3.0-or-later

// Lines round all that is at least a certain height in a grid of heights
// ("marching squares"): each square of four neighbours has its piece of the
// line, the pieces are followed from square to square, and between two
// neighbours the line goes where the height would be the one asked for.

/** x and y in turn, in the grid's steps; the last point is not the first again. */
export type Ring = readonly number[];

/** An area: the ring round it, and those round what is lower inside it. */
export interface ContourArea {
  readonly outer: Ring;
  readonly holes: readonly Ring[];
}

/** Twice the area of a ring: more than 0 for one that runs clockwise as seen, with what is high on its right. */
export function turnOf(ring: Ring): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    sum += ring[j]! * ring[i + 1]! - ring[i]! * ring[j + 1]!;
  return sum;
}

/**
 * The rings round what is at least `height` in a grid of `columns`, with what
 * is outside the grid lower. Those smaller than `least` squares are left out.
 */
export function ringsOf(
  heights: Float32Array,
  columns: number,
  height: number,
  least: number,
): Ring[] {
  const rows = heights.length / columns;
  // With a frame of its own round it, one step wide, that is lower.
  const wide = columns + 2;
  const at = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= columns || y >= rows
      ? -Infinity
      : heights[y * columns + x]! - height;
  // Every edge between two neighbours has a number: across from a place, or
  // down from it. The line crosses an edge once at the most, so the next edge
  // it comes to is all there is to remember.
  const across = (x: number, y: number): number => 2 * ((y + 1) * wide + x + 1);
  const down = (x: number, y: number): number => across(x, y) + 1;
  const next = new Map<number, number>();
  for (let y = -1; y < rows; y++)
    for (let x = -1; x < columns; x++) {
      const a = at(x, y) >= 0;
      const b = at(x + 1, y) >= 0;
      const c = at(x + 1, y + 1) >= 0;
      const d = at(x, y + 1) >= 0;
      if (a === b && b === c && c === d) continue;
      const [top, right] = [across(x, y), down(x + 1, y)];
      const [bottom, left] = [across(x, y + 1), down(x, y)];
      // Two that touch at a corner only: apart, or joined where the middle is high.
      if (a === c && b === d) {
        const joined = at(x, y) + at(x + 1, y) + at(x + 1, y + 1) + at(x, y + 1) >= 0;
        if (a) {
          next.set(joined ? bottom : top, left);
          next.set(joined ? top : bottom, right);
        } else {
          next.set(joined ? left : right, top);
          next.set(joined ? right : left, bottom);
        }
        continue;
      }
      // What is high is on the right of the way the line goes.
      const starts: number[] = [];
      const ends: number[] = [];
      for (const [edge, before, after] of [
        [top, a, b],
        [right, b, c],
        [bottom, c, d],
        [left, d, a],
      ] as const)
        if (before !== after) (before ? starts : ends).push(edge);
      next.set(starts[0]!, ends[0]!);
    }
  const rings: Ring[] = [];
  for (const start of next.keys()) {
    const ring: number[] = [];
    let edge = start;
    for (;;) {
      const following = next.get(edge);
      if (following === undefined) break;
      next.delete(edge);
      const place = (edge >> 1) - wide - 1;
      const y = Math.floor((place + 1) / wide);
      const x = place - y * wide;
      const [from, to] = [at(x, y), edge % 2 === 0 ? at(x + 1, y) : at(x, y + 1)];
      // At the edge of the grid, half a step outside it.
      const part = Number.isFinite(from - to) ? from / (from - to) : 0.5;
      ring.push(edge % 2 === 0 ? x + part : x, edge % 2 === 0 ? y : y + part);
      edge = following;
    }
    if (Math.abs(turnOf(ring)) >= 2 * least) rings.push(ring);
  }
  return rings;
}

/** Whether a ring goes round a place. */
function isInside(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, ay, bx, by] = [ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
      inside = !inside;
  }
  return inside;
}

/** The areas that rings go round: each hole with the smallest ring it lies in. */
export function areasOf(rings: readonly Ring[]): ContourArea[] {
  const areas: {
    outer: Ring;
    holes: Ring[];
    size: number;
    box: [number, number, number, number];
  }[] = [];
  const holes: Ring[] = [];
  for (const ring of rings) {
    const size = turnOf(ring);
    if (size <= 0) {
      holes.push(ring);
      continue;
    }
    const box: [number, number, number, number] = [
      Infinity,
      Infinity,
      -Infinity,
      -Infinity,
    ];
    for (let i = 0; i < ring.length; i += 2) {
      box[0] = Math.min(box[0], ring[i]!);
      box[1] = Math.min(box[1], ring[i + 1]!);
      box[2] = Math.max(box[2], ring[i]!);
      box[3] = Math.max(box[3], ring[i + 1]!);
    }
    areas.push({ outer: ring, holes: [], size, box });
  }
  areas.sort((a, b) => a.size - b.size);
  for (const hole of holes) {
    const [x, y] = [hole[0]!, hole[1]!];
    const round = areas.find(
      ({ outer, box }) =>
        x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] && isInside(x, y, outer),
    );
    round?.holes.push(hole);
  }
  // The largest first, so that the same comes first whatever is left out.
  return areas.reverse().map(({ outer, holes: inside }) => ({ outer, holes: inside }));
}
