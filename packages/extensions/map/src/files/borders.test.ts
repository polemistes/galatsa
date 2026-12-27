// SPDX-License-Identifier: GPL-3.0-or-later

// Areas made simpler together (docs/adr/0086-importing-map-files.md): the border
// between two of them is the same line for both, however few points are left of it.

import { describe, expect, it, vi } from "vitest";
import type { Position } from "../make/source.ts";
import { thinned } from "../make/rings.ts";
import { thinnedLines, tinted, together } from "./borders.ts";

vi.setConfig({ testTimeout: 60_000 });

/** Numbers from 0 to 1, the same every time. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** A ragged line between two places, with `2 ** depth` steps. */
function ragged(a: Position, b: Position, depth: number, next: () => number): Position[] {
  if (depth === 0) return [a];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const by = 0.35 * (next() - 0.5);
  const middle: Position = [(a[0] + b[0]) / 2 - by * dy, (a[1] + b[1]) / 2 + by * dx];
  return [...ragged(a, middle, depth - 1, next), ...ragged(middle, b, depth - 1, next)];
}

/** Lands in rows and columns, with ragged borders that neighbours have between them. */
function lands(columns: number, rows: number, depth: number): Position[][][] {
  const next = random(5);
  const corner = (i: number, j: number): Position => [5 + 2 * i, 45 + 2 * j];
  const sides = new Map<string, Position[]>();
  const side = (
    a: readonly [number, number],
    b: readonly [number, number],
  ): Position[] => {
    const [there, forth] = [`${b.join()} ${a.join()}`, `${a.join()} ${b.join()}`];
    const known = sides.get(there);
    // Without the last place, which begins the next side.
    if (known !== undefined) return [corner(...a), ...known.slice(1).reverse()];
    const made = ragged(corner(...a), corner(...b), depth, next);
    sides.set(forth, made);
    return made;
  };
  return Array.from({ length: columns * rows }, (_, k) => {
    const [i, j] = [k % columns, Math.floor(k / columns)];
    return [
      [
        ...side([i, j], [i, j + 1]),
        ...side([i, j + 1], [i + 1, j + 1]),
        ...side([i + 1, j + 1], [i + 1, j]),
        ...side([i + 1, j], [i, j]),
      ],
    ];
  });
}

const count = (areas: readonly (readonly (readonly unknown[])[])[]): number =>
  areas.flat().reduce((sum, ring) => sum + ring.length, 0);
/** How many sides one of some areas has that no other has the other way round. */
function alone(areas: readonly Position[][][], k: number): number {
  const sidesOf = (rings: readonly Position[][], isBack: boolean): string[] =>
    rings.flatMap((ring) =>
      ring.map((a, i) => {
        const b = ring[(i + 1) % ring.length]!;
        return (isBack ? [b, a] : [a, b]).join(" ");
      }),
    );
  const others = new Set(
    areas.flatMap((rings, i) => (i === k ? [] : sidesOf(rings, true))),
  );
  return sidesOf(areas[k]!, false).filter((side) => !others.has(side)).length;
}

describe("areas that lie beside each other", () => {
  it("are as they were where there are few points", () => {
    const areas = lands(3, 2, 3);
    const { areas: same, off, beside } = together(areas, { each: 100, all: 1000 });
    expect(same).toEqual(areas);
    expect(off).toBe(0);
    expect(beside.map((others) => [...others].sort())).toEqual([
      [1, 3],
      [0, 2, 4],
      [1, 5],
      [0, 4],
      [1, 3, 5],
      [2, 4],
    ]);
  });

  it("have the same border still when they are made simpler", () => {
    const areas = lands(4, 3, 9);
    /** Those with neighbours on all sides. */
    const inner = [5, 6];
    for (const limits of [
      { each: 1e6, all: 3000 },
      { each: 300, all: 1e6 },
      { each: 100, all: 2000 },
    ]) {
      const { areas: thinner, off } = together(areas, limits);
      expect(count(thinner)).toBeLessThanOrEqual(limits.all);
      for (const rings of thinner) {
        expect(count([rings])).toBeLessThanOrEqual(limits.each);
        expect(count([rings])).toBeGreaterThan(40);
      }
      expect(inner.map((k) => alone(thinner, k))).toEqual([0, 0]);
      expect(off).toBeGreaterThan(0);
      expect(off).toBeLessThan(0.01);
    }
    // Made simpler one by one, they have not.
    const each = areas.map((rings) => thinned(rings, 300).rings);
    for (const k of inner) expect(alone(each, k)).toBeGreaterThan(10);
  });

  it("keep a land inside another, as a hole in it and as itself", () => {
    const next = random(3);
    const round = (x: number, y: number, r: number): Position[] =>
      Array.from({ length: 400 }, (_, i) => {
        const angle = (-2 * Math.PI * i) / 400;
        const far = r * (1 + 0.05 * next());
        return [x + far * Math.cos(angle), y + far * Math.sin(angle)];
      });
    const inner = round(10, 50, 1);
    // The hole begins at another place, and goes the other way.
    const hole = [...inner.slice(100), ...inner.slice(0, 100)].reverse();
    const [outer, land] = together([[round(10, 50, 5), hole], [inner]], {
      each: 1e6,
      all: 200,
    }).areas;
    expect(outer).toHaveLength(2);
    const places = (ring: readonly Position[]): string[] => ring.map(String).sort();
    expect(places(outer![1]!)).toEqual(places(land![0]!));
    expect(land![0]!.length).toBeLessThan(100);
  });

  it("are there however small they are, without their smallest islands", () => {
    const next = random(9);
    const island = (x: number, y: number, r: number): Position[] =>
      Array.from({ length: 60 }, (_, i) => {
        const angle = (-2 * Math.PI * i) / 60;
        const far = r * (1 + 0.1 * next());
        return [x + far * Math.cos(angle), y + far * Math.sin(angle)];
      });
    const small = Array.from({ length: 30 }, (_, i) => [
      island(i, 10, 0.001),
      island(i, 12, 0.0001),
    ]);
    const { areas } = together([[island(0, 40, 10)], ...small], { each: 1e6, all: 250 });
    expect(areas.map((rings) => rings.length)).toEqual([1, ...small.map(() => 1)]);
    for (const [ring] of areas) expect(ring!.length).toBeGreaterThanOrEqual(3);
  });

  it("are thinned in no long time, however many points one has", () => {
    const start = performance.now();
    const n = 1_000_000;
    // One that is made to take long: every point as far off as the one before.
    const saw = Array.from({ length: n }, (_, i): Position => [
      (i * 100) / n,
      (i % 2) * 10 * (1 - i / n),
    ]);
    const { areas } = together([[[...saw, [50, -40]]]], { each: 9500, all: 150_000 });
    expect(areas[0]![0]!.length).toBeLessThanOrEqual(9500);
    expect(performance.now() - start).toBeLessThan(50_000);
  });
});

describe("lines", () => {
  it("keep their ends, and what matters most between them", () => {
    const road = ragged([0, 0], [10, 10], 12, random(2));
    const { lines, off } = thinnedLines([[road, [[1, 1], [2, 2]]]], { each: 200, all: 1e6 }); // prettier-ignore
    const [first, second] = lines[0]!;
    expect(first!.length + second!.length).toBeLessThanOrEqual(200);
    expect(first!.length).toBeGreaterThan(150);
    expect(first![0]).toEqual([0, 0]);
    expect(first!.at(-1)![0]).toBeCloseTo(road.at(-1)![0], 6);
    expect(second).toEqual([[1, 1], [2, 2]]); // prettier-ignore
    expect(off).toBeGreaterThan(0);
  });
});

describe("colours", () => {
  it("differ between neighbours", () => {
    const areas = lands(12, 10, 2);
    const { beside } = together(areas, { each: 1e6, all: 1e6 });
    const tints = tinted(beside, () => false, 6);
    beside.forEach((others, i) => {
      for (const other of others) expect(tints[i]).not.toBe(tints[other]);
    });
    // All of them are used, about as often.
    const uses = Array.from({ length: 6 }, (_, k) => tints.filter((t) => t === k).length);
    expect(Math.min(...uses)).toBeGreaterThan(10);
  });

  it("differ where borders do not quite meet, as far as they can", () => {
    const tints = tinted([new Set(), new Set(), new Set()], () => true, 6);
    expect(new Set(tints).size).toBe(3);
    expect(tinted([], () => true, 6)).toEqual([]);
  });
});
