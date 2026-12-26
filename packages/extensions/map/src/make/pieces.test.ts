// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { GRID } from "../cut.ts";
import { piecesOf } from "./pieces.ts";

type Ring = readonly number[];

/** How many times the rings go round a place. */
function windings(rings: readonly Ring[], x: number, y: number): number {
  let count = 0;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const [ax, ay, bx, by] = [ring[j]!, ring[j + 1]!, ring[i]!, ring[i + 1]!];
      if (ay > y === by > y || x >= ((bx - ax) * (y - ay)) / (by - ay) + ax) continue;
      count += by > ay ? 1 : -1;
    }
  return count;
}

const S = GRID / 1000;
/** A forest over all of the map, with clearings in rows. */
const outer: Ring = [0, 0, 1000 * S, 40 * S, 960 * S, 560 * S, 30 * S, 520 * S];
const clearings: Ring[] = Array.from({ length: 600 }, (_, i) => {
  const [x, y] = [70 + 28 * (i % 30), 70 + 21 * Math.floor(i / 30)];
  return [x, y, x + 3, y + 12, x + 14, y + 9, x + 11, y + 1].map((v) => v * S);
});

describe("an area with very many rings, in pieces", () => {
  const rings = [outer, ...clearings];
  const pieces = piecesOf(rings);

  it("has few rings in each, and covers the same places", () => {
    expect(pieces.length).toBeGreaterThan(8);
    for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(50);
    let seed = 11;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let overlaps = 0;
    const wrong: string[] = [];
    for (let n = 0; n < 3000; n++) {
      const [x, y] = [1000 * S * random(), 560 * S * random()];
      const inside = windings(rings, x, y);
      const each = pieces.map((piece) => windings(piece, x, y));
      // Inside a piece once, or not at all: a hole is a hole in each it is in.
      const covered = each.filter((count) => count === 1).length;
      if (
        each.some((count) => count !== 0 && count !== 1) ||
        covered > 0 !== (inside === 1)
      )
        wrong.push(`${x}, ${y}: ${each.join()}`);
      if (covered > 1) overlaps++;
    }
    expect(wrong).toEqual([]);
    // They reach a little over each other, so that no line shows between them.
    expect(overlaps).toBeGreaterThan(15);
    expect(overlaps).toBeLessThan(400);
  });

  it("is left as it is when it has few", () => {
    expect(piecesOf([outer])).toEqual([[outer]]);
    expect(piecesOf([])).toEqual([]);
    // Nor cut finer than can be seen.
    const speck = clearings.map((ring) => ring.map((v) => v / 1000));
    expect(piecesOf(speck)).toEqual([speck]);
  });
});
