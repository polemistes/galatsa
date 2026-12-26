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

/** The part of a ring on one side of a line across x (`axis` 0) or y (1): where the coordinate times `side` is at least `at`. */
function halfOf(ring: Ring, axis: 0 | 1, at: number, side: 1 | -1): number[] {
  const out: number[] = [];
  const n = ring.length;
  const away = (i: number): number => side * ring[i + axis]! - at;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const [before, here] = [away(j), away(i)];
    if (before >= 0 !== here >= 0) {
      const t = before / (before - here);
      out.push(
        ring[j]! + (ring[i]! - ring[j]!) * t,
        ring[j + 1]! + (ring[i + 1]! - ring[j + 1]!) * t,
      );
    }
    if (here >= 0) out.push(ring[i]!, ring[i + 1]!);
  }
  return out.length >= 6 ? out : [];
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
  const half = (at: number, side: 1 | -1): Ring[] =>
    rings.map((ring) => halfOf(ring, axis, at, side)).filter((ring) => ring.length > 0);
  return [...piecesOf(half(-(middle + OVER), -1)), ...piecesOf(half(middle - OVER, 1))];
}
