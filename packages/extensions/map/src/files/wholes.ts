// SPDX-License-Identifier: GPL-3.0-or-later

// Areas of a file that are nothing but others of it put together
// (docs/adr/0086-importing-map-files.md): an empire that is there as one, and as the
// countries in it; or a country beside its provinces. On a map they would lie over each
// other. Found by where they are, whatever a file calls them.

import type { Line, Thing } from "./things.ts";

/**
 * An area is a whole when others that lie in it are together as large, or nearly: with
 * more, they lie over each other, and it is one of many that do.
 */
const COVERED = [0.9, 1.1] as const;
/** Parts smaller than this share of the whole are not looked at: there can be thousands of islands. */
const LOOKED_AT = 1e-4;

/** An outline with its holes. */
interface Piece {
  readonly rings: readonly Line[];
  /** For a globe with a radius of 1. */
  readonly size: number;
  readonly box: readonly [west: number, south: number, east: number, north: number];
  /** Places well inside it, from south to north. */
  readonly inside: readonly (readonly [x: number, y: number])[];
}

const RADIANS = Math.PI / 180;

function sizeOf(ring: Line): number {
  let size = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    size +=
      ((ring[i]! - ring[j]!) *
        RADIANS *
        (Math.sin(ring[i + 1]! * RADIANS) + Math.sin(ring[j + 1]! * RADIANS))) /
      2;
  return Math.abs(size);
}

/** Where a line from west to east at a latitude goes through some rings. */
function crossings(rings: readonly Line[], y: number): number[] {
  const out: number[] = [];
  for (const ring of rings)
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const [ay, by] = [ring[i + 1]!, ring[j + 1]!];
      if (ay > y !== by > y)
        out.push(ring[i]! + ((ring[j]! - ring[i]!) * (y - ay)) / (by - ay));
    }
  return out.sort((a, b) => a - b);
}

function pieceOf(rings: readonly Line[]): Piece {
  const [outline, ...holes] = rings;
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < outline!.length; i += 2) {
    west = Math.min(west, outline![i]!);
    east = Math.max(east, outline![i]!);
    south = Math.min(south, outline![i + 1]!);
    north = Math.max(north, outline![i + 1]!);
  }
  // In the middle of the widest stretch of it at each height, which are not round numbers.
  const inside = [0.1871, 0.4871, 0.8171].map((share): [number, number] => {
    const y = south + share * (north - south);
    const at = crossings(rings, y);
    let [x, widest] = [(west + east) / 2, 0];
    for (let i = 0; i + 1 < at.length; i += 2) {
      const wide = at[i + 1]! - at[i]!;
      if (wide > widest) [x, widest] = [(at[i]! + at[i + 1]!) / 2, wide];
    }
    return [x, y];
  });
  const size = holes.reduce((sum, hole) => sum - sizeOf(hole), sizeOf(outline!));
  return {
    rings,
    size: Math.max(0, size),
    box: [west, south, east, north],
    inside,
  };
}

function holds({ rings, box }: Piece, [x, y]: Piece["inside"][number]): boolean {
  if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) return false;
  return crossings(rings, y).filter((at) => at < x).length % 2 === 1;
}

/** Those of some things, by their place in the list, that are others put together. */
export function wholesIn(things: readonly Pick<Thing, "polygons">[]): Set<number> {
  const areas = things.map(({ polygons }) => {
    const pieces = polygons.map(pieceOf);
    return { pieces, size: pieces.reduce((sum, { size }) => sum + size, 0) };
  });
  const out = new Set<number>();
  areas.forEach((whole, i) => {
    if (whole.size === 0) return;
    const least = LOOKED_AT * whole.size;
    const large = whole.pieces.filter(({ size }) => size > least);
    /** What has been found in it, once where the file has it many times. */
    const found = new Set<string>();
    let covered = 0;
    areas.forEach((part, j) => {
      // Of two that are the same, the first is the whole.
      if (i === j || part.size > (j > i ? 1.000001 : 0.999999) * whole.size) return;
      for (const piece of part.pieces) {
        if (piece.size <= least) continue;
        if (!piece.inside.every((at) => large.some((one) => holds(one, at)))) continue;
        const [x, y] = piece.inside[1]!;
        const key = [piece.size.toPrecision(6), x.toFixed(5), y.toFixed(5)].join(" ");
        if (found.has(key)) continue;
        found.add(key);
        covered += piece.size;
      }
    });
    const share = covered / whole.size;
    if (share >= COVERED[0] && share <= COVERED[1]) out.add(i);
  });
  return out;
}
