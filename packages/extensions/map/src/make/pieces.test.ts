// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { GRID } from "../cut.ts";
import { halfOf, piecesOf } from "./pieces.ts";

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

  it("has no edge that runs back over another: browsers draw a faint line there", () => {
    let along = 0;
    for (const piece of pieces) {
      /** The edges along a cut, by the axis and the line they are on. */
      const lines = new Map<string, [number, number][]>();
      for (const ring of piece)
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
          for (const axis of [0, 1])
            if (ring[j + axis] === ring[i + axis]) {
              const ends = [ring[j + 1 - axis]!, ring[i + 1 - axis]!].sort(
                (a, b) => a - b,
              );
              const key = `${axis} ${ring[i + axis]}`;
              lines.set(key, [...(lines.get(key) ?? []), ends as [number, number]]);
              along++;
            }
      for (const edges of lines.values()) {
        edges.sort(([a], [b]) => a - b);
        for (const [i, [from]] of edges.slice(1).entries())
          expect(from).toBeGreaterThanOrEqual(edges[i]![1]);
      }
    }
    expect(along).toBeGreaterThan(20);
  });

  it("cuts rings that cross each other each by itself, and leaves what is not cut", () => {
    const [a, b]: Ring[] = [
      [0, 0, 10, 0, 10, 10, 0, 10],
      [8, 2, 18, 2, 18, 8, 8, 8],
    ];
    expect(halfOf([a!], 0, 20, 1)).toEqual([]);
    expect(halfOf([a!], 0, -20, 1)).toEqual([a]);
    // Right of 5: the first is cut, the second is not.
    const cut = halfOf([a!, b!], 0, 5, 1);
    expect(cut).toHaveLength(2);
    expect(cut[0]).toEqual(b);
    expect(windings(cut, 9, 5)).toBe(2);
    expect(windings(cut, 6, 5)).toBe(1);
    expect(windings(cut, 4, 5)).toBe(0);
    // Two that cross on the line itself.
    const crossed: Ring[] = [
      [0, 0, 10, 0, 10, 10, 0, 10],
      [0, 5, 10, 5, 10, 15, 0, 15],
    ];
    const both = halfOf(crossed, 0, 5, 1);
    expect(windings(both, 7, 7)).toBe(2);
    expect(windings(both, 7, 2)).toBe(1);
    expect(windings(both, 3, 7)).toBe(0);
  });

  it("is left as it is when it has few", () => {
    expect(piecesOf([outer])).toEqual([[outer]]);
    expect(piecesOf([])).toEqual([]);
    // Nor cut finer than can be seen.
    const speck = clearings.map((ring) => ring.map((v) => v / 1000));
    expect(piecesOf(speck)).toEqual([speck]);
  });
});
