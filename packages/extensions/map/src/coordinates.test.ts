// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { readCoordinates } from "./coordinates.ts";

describe("coordinates", () => {
  it.each([
    ["60.39, 5.32", [5.32, 60.39]],
    ["60,39 5,32", [5.32, 60.39]],
    ["60,39, 5,32", [5.32, 60.39]],
    ["60,39; 5,32", [5.32, 60.39]],
    ["-33.9 18.4", [18.4, -33.9]],
    ["60 5", [5, 60]],
    ["60.39 N 5.32 Ø", [5.32, 60.39]],
    ["5.32° E, 60.39° N", [5.32, 60.39]],
    ["33,9° S, 58,4° V", [-58.4, -33.9]],
    ["N60.5 W5.25", [-5.25, 60.5]],
    ["60°30'0\"N 5°15′36″Ø", [5.26, 60.5]],
    ["60° 30' N, 5° 15' W", [-5.25, 60.5]],
  ])("are read as people write them: %s", (text, [longitude, latitude]) => {
    const found = readCoordinates(text)!;
    expect(found[0]).toBeCloseTo(longitude!, 9);
    expect(found[1]).toBeCloseTo(latitude!, 9);
  });

  it.each([
    "Bergen",
    "60.39",
    "60,5",
    "91 5",
    "60 181",
    "60 N 5 N",
    "60°70'N 5°0'E",
    "1 2 3",
    "Bergen 60.39 5.32",
    "12 Nord 5",
    "",
  ])("are not made of something else: %s", (text) => {
    expect(readCoordinates(text)).toBeNull();
  });
});
