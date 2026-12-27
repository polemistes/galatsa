// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { leaveOutPoints, movePlaces } from "./moves.ts";
import { type Feature, text } from "./natural-earth.ts";

const idOf = (feature: Feature): string => text(feature, "ne_id");

describe("what is in the wrong place in the source", () => {
  it("is a town put where it is, until the source has moved it itself", () => {
    const town = (...at: number[]): Feature => ({
      properties: { ne_id: 1 },
      type: "Point",
      coordinates: at,
    });
    const other = { ...town(5, 60), properties: { ne_id: 2 } };
    const fix = { id: "1", was: [11.3472, 59.9135], at: [10.526, 59.8904] } as const;
    const moved = movePlaces([town(11.347236, 59.913486), other], [fix], idOf);
    expect(moved.map(({ coordinates }) => coordinates)).toEqual([
      [10.526, 59.8904],
      [5, 60],
    ]);
    expect(() => movePlaces([town(10.53, 59.89)], [fix], idOf)).toThrow(/look at it/);
  });

  it("is a sea without the fjord that is not a part of it", () => {
    const sea: Feature = {
      properties: { ne_id: 3 },
      type: "Polygon",
      coordinates: [
        [
          [8, 57],
          [10, 59],
          [10.5, 59.8],
          [11, 59],
          [8, 57],
        ],
      ],
    };
    const cut = { id: "3", without: [10.2, 59.1, 10.9, 60] } as const;
    expect(leaveOutPoints([sea], [cut], idOf)[0]!.coordinates).toEqual([
      [
        [8, 57],
        [10, 59],
        [11, 59],
        [8, 57],
      ],
    ]);
    const again = { ...cut, without: [0, 0, 1, 1] } as const;
    expect(() => leaveOutPoints([sea], [again], idOf)).toThrow(/not there/);
  });
});
