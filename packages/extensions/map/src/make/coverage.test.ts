// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { Coverage } from "./coverage.ts";

/** The same by cutting the shape at each pixel (Sutherland and Hodgman). */
function slowly(ring: readonly number[], width: number, height: number): number[] {
  type P = [number, number];
  const cut = (points: P[], inside: (p: P) => number): P[] =>
    points.flatMap((p, i) => {
      const q = points[(i + 1) % points.length]!;
      const [a, b] = [inside(p), inside(q)];
      const out: P[] = a >= 0 ? [p] : [];
      if (a >= 0 !== b >= 0) {
        const t = a / (a - b);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
      return out;
    });
  const points: P[] = [];
  for (let i = 0; i < ring.length; i += 2) points.push([ring[i]!, ring[i + 1]!]);
  const out: number[] = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let part = cut(points, (p) => p[0] - x);
      part = cut(part, (p) => x + 1 - p[0]);
      part = cut(part, (p) => p[1] - y);
      part = cut(part, (p) => y + 1 - p[1]);
      let area = 0;
      for (let i = 0; i < part.length; i++) {
        const [a, b] = [part[i]!, part[(i + 1) % part.length]!];
        area += a[0] * b[1] - b[0] * a[1];
      }
      out.push(area / 2);
    }
  return out;
}

describe("how much of each pixel is covered", () => {
  it("is the area inside, whatever the shape, also where it leaves the picture", () => {
    let seed = 7;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 200; n++) {
      // A star round a middle: never crosses itself; clockwise with y down.
      const [mx, my] = [random() * 9, random() * 7];
      const ring: number[] = [];
      const corners = 3 + Math.floor(random() * 9);
      for (let i = 0; i < corners; i++) {
        const angle = (2 * Math.PI * (i + random() * 0.8)) / corners;
        const far = 0.3 + random() * 9;
        ring.push(mx + far * Math.cos(angle), my + far * Math.sin(angle));
      }
      const cover = new Coverage(9, 7);
      cover.add(
        ring.map((v) => v / 4),
        4,
      );
      const got = cover.done();
      const want = slowly(ring, 9, 7);
      for (let i = 0; i < want.length; i++) expect(got[i]).toBeCloseTo(want[i]!, 3);
    }
  });

  it("has no line between areas that share an edge, and has holes", () => {
    const cover = new Coverage(8, 8);
    cover.add([1, 1, 4.3, 1, 3.1, 7, 1, 7], 1);
    cover.add([4.3, 1, 7, 1, 7, 7, 3.1, 7], 1);
    const got = cover.done();
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++)
        expect(got[8 * y + x]).toBeCloseTo(x >= 1 && x < 7 && y >= 1 && y < 7 ? 1 : 0, 5);
    const holed = new Coverage(8, 8);
    holed.add([1, 1, 7, 1, 7, 7, 1, 7], 1);
    holed.add([2, 2, 2, 5, 5, 5, 5, 2], 1);
    expect(holed.done()[8 * 3 + 3]).toBe(0);
    expect(holed.done()[8 * 5 + 5]).toBe(1);
  });
});
