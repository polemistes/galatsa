// SPDX-License-Identifier: GPL-3.0-or-later

// Cuts areas with very many rings in pieces with fewer. The forest of Norway
// is one area with two thousand clearings, and a browser takes five times as
// long to fill it in one path as in forty (measured,
// docs/adr/0079-map-topography.md). The pieces reach a little over each other, so
// that no line shows between them: they are one again when they are filled
// together, and look like one when they are filled one by one with a colour
// that nothing shows through.

import { GRID } from "../cut.ts";

/** x and y in turn; the last point is not the first again. */
type Ring = readonly number[];

/** An area with more rings than this is cut in two, and each half again. */
const MOST_RINGS = 50;
/** But no piece is narrower than this: rings that lie that close cannot be told apart. */
const SMALLEST = GRID / 64;
/**
 * How far each piece goes past the cut: some four pixels on a full HD screen,
 * since a corner at the cut can be among the points that are left out.
 */
const OVER = GRID / 500;

/** A stretch of a ring on the side that is kept, from where it comes over the line to where it leaves. */
interface Stretch {
  readonly points: number[];
  /** Where it begins and ends along the line. */
  readonly from: number;
  readonly to: number;
}

/** The stretches of a ring where the coordinate times `side` is at least `at`; null for all of it. */
function stretchesOf(
  ring: Ring,
  axis: 0 | 1,
  at: number,
  side: 1 | -1,
): Stretch[] | null {
  const n = ring.length;
  const away = (i: number): number => side * ring[i + axis]! - at;
  let start = -1;
  for (let i = 0, j = n - 2; i < n && start < 0; j = i, i += 2)
    if (away(j) < 0 && away(i) >= 0) start = i;
  if (start < 0) return away(0) >= 0 ? null : [];
  /** Where the ring crosses the line between two points; the line's own coordinate is exact. */
  const crossing = (j: number, i: number): [number, number] => {
    const t = away(j) / (away(j) - away(i));
    const other = ring[j + 1 - axis]! + (ring[i + 1 - axis]! - ring[j + 1 - axis]!) * t;
    return axis === 0 ? [side * at, other] : [other, side * at];
  };
  const found: Stretch[] = [];
  let points: number[] = [];
  for (let k = 0; k < n; k += 2) {
    const i = (start + k) % n;
    const j = (i + n - 2) % n;
    const [before, here] = [away(j) >= 0, away(i) >= 0];
    if (here && !before) points = crossing(j, i);
    if (here) points.push(ring[i]!, ring[i + 1]!);
    const next = (i + 2) % n;
    if (here && away(next) < 0) {
      points.push(...crossing(i, next));
      const along = 1 - axis;
      found.push({
        points,
        from: points[along]!,
        to: points[points.length - 2 + along]!,
      });
    }
  }
  return found;
}

/** A ring cut by itself: where it leaves the line and comes back, it runs along it. */
function alone(stretches: readonly Stretch[]): number[][] {
  const ring = stretches.flatMap(({ points }) => points);
  return ring.length >= 6 ? [ring] : [];
}

/**
 * The part of an area on one side of a line across x (`axis` 0) or y (1): where the
 * coordinate times `side` is at least `at`. All its rings are cut together, and closed
 * along the line only where the area is: an edge that ran along the line past a
 * clearing, and back again round the clearing, would be nothing, but browsers draw a
 * faint line there (docs/adr/0087-drawing-fine-maps.md).
 */
export function halfOf(
  rings: readonly Ring[],
  axis: 0 | 1,
  at: number,
  side: 1 | -1,
): Ring[] {
  const kept: Ring[] = [];
  const cut: Stretch[][] = [];
  for (const ring of rings) {
    const stretches = stretchesOf(ring, axis, at, side);
    if (stretches === null) kept.push(ring);
    else if (stretches.length > 0) cut.push(stretches);
  }
  const all = cut.flat();
  // Along the line the area begins and ends by turns: from each end to the beginning
  // beside it.
  const marks = all.flatMap((one, i) => [
    { along: one.from, stretch: i, begins: true },
    { along: one.to, stretch: i, begins: false },
  ]);
  marks.sort((a, b) => a.along - b.along);
  const next = new Int32Array(all.length).fill(-1);
  for (let i = 0; i + 1 < marks.length; i += 2) {
    const [a, b] = [marks[i]!, marks[i + 1]!];
    // Rings that cross each other are no area: then each by itself.
    if (a.begins === b.begins) return [...kept, ...cut.flatMap(alone)];
    const [end, begin] = a.begins ? [b, a] : [a, b];
    next[end.stretch] = begin.stretch;
  }
  const done = new Uint8Array(all.length);
  for (let first = 0; first < all.length; first++) {
    const ring: number[] = [];
    for (let i = first; done[i] === 0; i = next[i]!) {
      done[i] = 1;
      for (const value of all[i]!.points) ring.push(value);
    }
    if (ring.length >= 6) kept.push(ring);
  }
  return kept;
}

/** An area's rings, holes and all, in pieces of its own. */
export function piecesOf(rings: readonly Ring[]): (readonly Ring[])[] {
  if (rings.length <= MOST_RINGS) return rings.length === 0 ? [] : [rings];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of rings)
    for (let i = 0; i < ring.length; i += 2) {
      x0 = Math.min(x0, ring[i]!);
      x1 = Math.max(x1, ring[i]!);
      y0 = Math.min(y0, ring[i + 1]!);
      y1 = Math.max(y1, ring[i + 1]!);
    }
  const axis = x1 - x0 >= y1 - y0 ? 0 : 1;
  const [low, high] = axis === 0 ? [x0, x1] : [y0, y1];
  if (high - low < 2 * SMALLEST) return [rings];
  const middle = (low + high) / 2;
  return [
    ...piecesOf(halfOf(rings, axis, -(middle + OVER), -1)),
    ...piecesOf(halfOf(rings, axis, middle - OVER, 1)),
  ];
}
