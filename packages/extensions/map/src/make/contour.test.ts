// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { areasOf, ringsOf, turnOf, type Ring } from "./contour.ts";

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

describe("lines round what is high", () => {
  it("have every high place inside once and no low one, for any heights", () => {
    let seed = 3;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 150; n++) {
      const [columns, rows] = [
        2 + Math.floor(random() * 9),
        2 + Math.floor(random() * 9),
      ];
      const heights = Float32Array.from(
        { length: columns * rows },
        () => 1000 * random() - 300,
      );
      const rings = ringsOf(heights, columns, 200, 0);
      for (const ring of rings) expect(ring.length).toBeGreaterThanOrEqual(6);
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < columns; x++)
          expect(windings(rings, x, y + 1e-7)).toBe(
            heights[y * columns + x]! >= 200 ? 1 : 0,
          );
      // Every ring is in one area, and each hole in the ring round it.
      const areas = areasOf(rings);
      const all = areas.flatMap(({ outer, holes }) => [outer, ...holes]);
      expect(new Set(all)).toEqual(new Set(rings));
      for (const { outer, holes } of areas) {
        expect(turnOf(outer)).toBeGreaterThan(0);
        for (const hole of holes) {
          expect(turnOf(hole)).toBeLessThanOrEqual(0);
          expect(windings([outer], hole[0]!, hole[1]! + 1e-7)).toBe(1);
        }
      }
    }
  });

  it("go where the height is the one asked for, and leave out specks", () => {
    // A cone 100 high with its top at 5, 5.
    const heights = Float32Array.from(
      { length: 121 },
      (_, i) => 100 - 20 * Math.hypot((i % 11) - 5, Math.floor(i / 11) - 5),
    );
    const [ring] = ringsOf(heights, 11, 50, 0);
    for (let i = 0; i < ring!.length; i += 2)
      expect(Math.hypot(ring![i]! - 5, ring![i + 1]! - 5)).toBeCloseTo(2.5, 0);
    expect(ringsOf(heights, 11, 50, 4)).toHaveLength(1);
    expect(ringsOf(heights, 11, 85, 4)).toHaveLength(0);
  });
});
