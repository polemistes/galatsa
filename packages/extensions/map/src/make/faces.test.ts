// SPDX-License-Identifier: GPL-3.0-or-later

// Dividing a plane along lines (docs/adr/0090-fine-borders.md).

import { describe, expect, it } from "vitest";
import { Faces, Lines2D, TooTangled, type Grid } from "./faces.ts";

/** A square, clockwise as seen on a screen: what is in it is on the right. */
const square = (x: number, y: number, side: number): number[] => [
  x,
  y,
  x + side,
  y,
  x + side,
  y + side,
  x,
  y + side,
  x,
  y,
];

function facesOf(...all: readonly (readonly number[])[]): Faces {
  const lines = new Lines2D();
  all.forEach((line, i) => lines.add(line, i));
  lines.cut();
  return new Faces(lines);
}
const sizes = (faces: Faces): number[] => [...faces.size.slice(1)].sort((a, b) => a - b);
/** The face at a place. */
const at = (faces: Faces, x: number, y: number): number =>
  faces.at({ x: x + 0.3, y: y + 0.3, step: 1, columns: 1, rows: 1 })[0]!;

describe("dividing a plane", () => {
  it("cuts lines where they cross, and finds what is between them", () => {
    const faces = facesOf(square(0, 0, 100), square(50, 50, 100));
    expect(sizes(faces)).toEqual([2500, 7500, 7500]);
    const places = [at(faces, 10, 10), at(faces, 75, 75), at(faces, 140, 140)];
    expect(new Set(places).size).toBe(3);
    expect(places).not.toContain(0);
    expect(at(faces, 10, 140)).toBe(0);
  });

  it("has a line that two run along once, with who they are of and which way", () => {
    const lines = new Lines2D();
    lines.add(square(0, 0, 100), 0);
    // Beside it, with other points on the side they share.
    lines.add([100, 0, 200, 0, 200, 100, 100, 100, 100, 60, 100, 0], 1);
    lines.cut();
    const shared = lines.from.flatMap((_, s) => {
      const owners = [...lines.ownersOf(s)];
      return owners.length === 2 ? [owners] : [];
    });
    expect(shared).toHaveLength(2);
    // The one goes down it and the other up.
    for (const [one, other] of shared) expect(one![1]).toBe(!other![1]);
    expect(sizes(new Faces(lines))).toEqual([10_000, 10_000]);
  });

  it("knows an island from the sea round it, however deep they lie in each other", () => {
    const faces = facesOf(
      square(0, 0, 900),
      square(100, 100, 500),
      square(200, 200, 100),
    );
    expect(sizes(faces)).toEqual([10_000, 240_000, 560_000]);
    expect(at(faces, 700, 700)).toBe(at(faces, 50, 50));
    expect(at(faces, 700, 700)).not.toBe(at(faces, 150, 150));
    expect(at(faces, 550, 550)).toBe(at(faces, 150, 150));
    // The edge of what is between two of them is both of theirs.
    expect(faces.round[at(faces, 150, 150)]).toBe(2400);
  });

  it("lets a line end inside a face", () => {
    const faces = facesOf(square(0, 0, 100), [50, 0, 50, 60]);
    expect(faces.count).toBe(2);
    expect(faces.size[1]).toBe(10_000);
    expect(faces.faceOf.filter((face) => face === 0)).toHaveLength(5);
  });

  it("has every place in the face its rings say, whatever the lines are", () => {
    // Always the same numbers.
    let seed = 7;
    const next = (most: number): number => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % most;
    };
    for (let round = 0; round < 8; round++) {
      const rings = Array.from({ length: 12 }, () => {
        const [x, y, r] = [next(3000), next(2000), 100 + next(900)];
        const count = 5 + next(20);
        const ring = Array.from({ length: count }, (_, i) => {
          const angle = (2 * Math.PI * i) / count;
          const far = r * (0.5 + next(100) / 100);
          return [
            Math.round(x + far * Math.cos(angle)),
            Math.round(y + far * Math.sin(angle)),
          ];
        }).flat();
        return [...ring, ring[0]!, ring[1]!];
      });
      const faces = facesOf(...rings);
      const grid: Grid = { x: 0.37, y: 0.37, step: 61, columns: 60, rows: 40 };
      const found = faces.at(grid);
      const isInside = (ring: readonly number[], x: number, y: number): boolean => {
        let inside = false;
        for (let i = 2; i < ring.length; i += 2) {
          const [ax, ay, bx, by] = ring.slice(i - 2, i + 2) as [
            number,
            number,
            number,
            number,
          ];
          if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax))
            inside = !inside;
        }
        return inside;
      };
      const isOn = (ring: readonly number[], x: number, y: number): boolean =>
        [0.8, -0.8].some(
          (off) =>
            isInside(ring, x, y) !== isInside(ring, x + off, y) ||
            isInside(ring, x, y) !== isInside(ring, x, y + off),
        );
      // Two places in one face are inside the same rings.
      const inside = new Map<number, string>();
      found.forEach((face, i) => {
        const x = grid.x + (i % grid.columns) * grid.step;
        const y = grid.y + Math.floor(i / grid.columns) * grid.step;
        const word = rings.map((ring) => (isInside(ring, x, y) ? 1 : 0)).join("");
        // On a line: that was moved to a whole number.
        if (rings.some((ring) => isOn(ring, x, y))) return;
        expect(inside.get(face) ?? word).toBe(word);
        inside.set(face, word);
      });
      expect(inside.size).toBeGreaterThan(20);
    }
  });

  it("gives up on more than a map can have", () => {
    const lines = new Lines2D();
    for (let i = 0; i < 4000; i++) lines.add([i * 7, 0, 28_000 - i * 7, 28_000], 0);
    expect(() => lines.cut()).toThrow(TooTangled);
    expect(() => new Lines2D().add([0, 0, 1e9, 0], 0)).toThrow(TooTangled);
    expect(() => new Lines2D().add([0, 0, NaN, 0], 0)).toThrow(TooTangled);
  });
});
