// SPDX-License-Identifier: GPL-3.0-or-later

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { assetFileName, isFineMapData, isMapData } from "./map-files.ts";

const source = new Uint8Array([1, 2, 3]);
const sum = createHash("sha256").update(source).digest("hex").slice(0, 12);

describe("the names of the map data in a build", () => {
  it("are what the file is and a checksum of its content, wherever it was built", () => {
    for (const [file, name] of [
      ["../../packages/map-data/data/land-50m.gmd", "land-50m"],
      ["../../packages/map-data/data/forest-10m/01.gmd", "forest-10m-01"],
      [
        "C:\\galatsa\\packages\\map-data\\data\\heights-60s\\N60E010.gmd",
        "heights-60s-N60E010",
      ],
    ] as const)
      expect(assetFileName({ originalFileNames: [file], source })).toBe(
        `maps/${name}.${sum}.gmd`,
      );
  });

  it("are not given to anything else", () => {
    for (const file of ["src/font.woff2", "../../packages/other/data/x.gmd"])
      expect(assetFileName({ originalFileNames: [file], source })).toBe(
        "assets/[name]-[hash][extname]",
      );
  });

  it("tell the fine from the coarse", () => {
    const fine = ["land-10m", "forest-10m-01", "names-10m", "heights-60s-S10W070"];
    const coarse = ["land-50m", "land-110m", "names-50m", "heights-240s"];
    for (const name of [...fine, ...coarse]) {
      const file = `maps/${name}.${sum}.gmd`;
      expect(isMapData(file)).toBe(true);
      expect(isFineMapData(file), name).toBe(fine.includes(name));
    }
    expect(isMapData("assets/land-10m.gmd")).toBe(false);
  });
});
