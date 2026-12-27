// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  joined,
  lengthOf,
  lineWithin,
  ringWithin,
  sizeOf,
  within,
  type Box,
} from "./plane.ts";

const BOX: Box = [0, 0, 10, 10];

describe("lines on a flat map", () => {
  it("are cut at a rectangle, in as many pieces as are in it", () => {
    expect(lineWithin([-5, 5, 15, 5], BOX)).toEqual([[0, 5, 10, 5]]);
    // A line that goes out and comes in again, one along the edge, and one outside.
    expect(lineWithin([2, 2, 2, 20, 6, 20, 6, 2], BOX)).toEqual([
      [2, 2, 2, 10],
      [6, 10, 6, 2],
    ]);
    expect(lineWithin([0, 3, 0, 7], BOX)).toEqual([[0, 3, 0, 7]]);
    expect(lineWithin([11, 0, 11, 10], BOX)).toEqual([]);
    expect(lineWithin([1, 2, 3, 4, 5, 6], BOX)).toEqual([[1, 2, 3, 4, 5, 6]]);
  });

  it("round an area go on where the area begins", () => {
    const lake = [2, 2, 8, 2, 8, 8, 2, 8];
    expect(ringWithin(lake, BOX)).toEqual([[...lake, 2, 2]]);
    // Begun inside, out over the right side and back.
    expect(ringWithin([5, 2, 20, 2, 20, 8, 5, 8], BOX)).toEqual([
      [10, 8, 5, 8, 5, 2, 10, 2],
    ]);
  });

  it("are joined where their ends are as good as in one place", () => {
    const [road, ...others] = joined(
      [
        [0, 0, 5, 0],
        [10, 0.1, 5.0004, 0.0004],
        [10, 0.1, 20, 0],
      ],
      0.001,
    );
    expect(others).toEqual([]);
    expect([road![0], road!.at(-2)].sort()).toEqual([0, 20]);
    expect(
      joined(
        [
          [0, 0, 5, 0],
          [5.01, 0, 9, 0],
        ],
        0.001,
      ),
    ).toHaveLength(2);
  });

  it("go straight on where several meet, and never back", () => {
    // A road with a side road.
    const roads = joined(
      [
        [0, 0, 5, 0],
        [5, 0, 5, 9],
        [5, 0, 10, 1],
      ],
      0.001,
    );
    expect(
      roads
        .map(lengthOf)
        .sort((a, b) => a - b)
        .map(Math.round),
    ).toEqual([9, 10]);
    // The two sides of a motorway that end in the same place.
    expect(
      joined(
        [
          [0, 0, 9, 1],
          [9, 1, 0, 2],
        ],
        0.001,
      ),
    ).toHaveLength(2);
    // One that goes round.
    const [round] = joined(
      [
        [0, 0, 5, 0, 5, 5],
        [5, 5, 0, 5, 0, 0],
      ],
      0.001,
    );
    expect(round).toHaveLength(10);
  });

  it("are joined in no more time than there are lines, however they meet", () => {
    const star = Array.from({ length: 50_000 }, (_, i) => [
      0,
      0,
      Math.cos(i),
      Math.sin(i),
    ]);
    expect(joined(star, 0.001)).toHaveLength(50_000);
  });
});

it("areas are cut with their clearings", () => {
  const wood = [
    [0, 0, 20, 0, 20, 20, 0, 20],
    [8, 8, 8, 12, 12, 12, 12, 8],
  ];
  const part = within(wood, BOX);
  expect(part.reduce((sum, ring) => sum + sizeOf(ring), 0)).toBe(100 - 4);
});
