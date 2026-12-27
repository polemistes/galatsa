// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  exampleFiles,
  mapFiles,
  precacheFiles,
  precacheVersion,
  type BundleItem,
} from "./precache.ts";

function chunk(
  fileName: string,
  options: {
    entry?: boolean;
    module?: string;
    imports?: string[];
    dynamicImports?: string[];
    code?: string;
  } = {},
): BundleItem {
  return {
    type: "chunk",
    fileName,
    isEntry: options.entry ?? false,
    facadeModuleId: options.module ?? null,
    imports: options.imports ?? [],
    dynamicImports: options.dynamicImports ?? [],
    code: options.code ?? fileName,
  };
}

function asset(fileName: string, source: string | Uint8Array = fileName): BundleItem {
  return { type: "asset", fileName, source };
}

function bundleOf(items: BundleItem[]): Record<string, BundleItem> {
  return Object.fromEntries(items.map((item) => [item.fileName, item]));
}

const leaveOut = (id: string) => id.endsWith("/sample-scene.ts");

describe("precacheFiles", () => {
  const bundle = bundleOf([
    chunk("assets/index.js", {
      entry: true,
      module: "/app/index.html",
      imports: ["assets/shared.js"],
      dynamicImports: ["assets/sample-scene.js", "assets/later.js"],
    }),
    chunk("assets/shared.js"),
    chunk("assets/later.js", { module: "/app/src/later.ts" }),
    chunk("assets/sample-scene.js", {
      module: "/app/src/sample-scene.ts",
      imports: ["assets/shared.js", "assets/bench.js"],
    }),
    chunk("assets/bench.js"),
    chunk("assets/unreached.js"),
    asset("index.html"),
    asset("assets/index.css"),
    asset("assets/font.woff2"),
    asset("assets/font.woff"),
    asset("assets/index.js.map"),
    ...[
      "land-10m.0a1b2c3d4e5f.gmd",
      "land-50m.0a1b2c3d4e5f.gmd",
      "land-110m.0a1b2c3d4e5f.gmd",
      "names-50m.0a1b2c3d4e5f.gmd",
      "names-10m.0a1b2c3d4e5f.gmd",
      "forest-50m.0a1b2c3d4e5f.gmd",
      "forest-10m-01.0a1b2c3d4e5f.gmd",
      "languages-50m.0a1b2c3d4e5f.gmd",
      "heights-240s.0a1b2c3d4e5f.gmd",
      "heights-60s-N60E010.0a1b2c3d4e5f.gmd",
    ].map((name) => asset(`maps/${name}`)),
    asset("sw.js"),
  ]);

  it("keeps what the entries reach, and every asset but WOFF fonts, source maps and map data", () => {
    expect(precacheFiles(bundle, { leaveOut, skip: ["sw.js"] })).toEqual([
      "assets/font.woff2",
      "assets/index.css",
      "assets/index.js",
      "assets/later.js",
      "assets/shared.js",
      "index.html",
    ]);
  });

  it("has the map data for itself: the coarse, for the first visit, and the fine with its size", () => {
    const sum = "0a1b2c3d4e5f";
    const { coarse, fine } = mapFiles(bundle);
    expect(coarse.map(({ file }) => file)).toEqual([
      `maps/forest-50m.${sum}.gmd`,
      `maps/heights-240s.${sum}.gmd`,
      `maps/land-110m.${sum}.gmd`,
      `maps/land-50m.${sum}.gmd`,
      `maps/languages-50m.${sum}.gmd`,
      `maps/names-50m.${sum}.gmd`,
    ]);
    expect(fine.map(({ file }) => file)).toEqual([
      `maps/forest-10m-01.${sum}.gmd`,
      `maps/heights-60s-N60E010.${sum}.gmd`,
      `maps/land-10m.${sum}.gmd`,
      `maps/names-10m.${sum}.gmd`,
    ]);
    expect(fine[0]!.bytes).toBe(fine[0]!.file.length);
  });

  it("leaves the examples to be kept when they are opened, and has their pictures", () => {
    const example = "assets/england-1066.nb-Ab12Cd34.galatsa";
    const picture = "assets/england-1066.nb-Ef56Gh78.jpg";
    const all = { ...bundle, ...bundleOf([asset(example), asset(picture)]) };
    const files = precacheFiles(all, { leaveOut });
    expect(files).not.toContain(example);
    expect(files).toContain(picture);
    expect(exampleFiles(all)).toEqual([example]);
  });

  it("leaves out a named module's chunk and what only it imports, not what others share", () => {
    const files = precacheFiles(bundle, { leaveOut });
    expect(files).not.toContain("assets/sample-scene.js");
    expect(files).not.toContain("assets/bench.js");
    expect(files).toContain("assets/shared.js");
    expect(files).toContain("sw.js");
  });

  it("keeps the named module when nothing is left out", () => {
    expect(precacheFiles(bundle, { leaveOut: () => false })).toContain(
      "assets/sample-scene.js",
    );
  });
});

describe("precacheVersion", () => {
  const files = ["a.js", "b.png"];
  const make = (code: string, bytes: number[]) =>
    bundleOf([
      chunk("a.js", { entry: true, code }),
      asset("b.png", new Uint8Array(bytes)),
    ]);

  it("is the same for the same files", () => {
    expect(precacheVersion(make("x", [1, 2]), files)).toBe(
      precacheVersion(make("x", [1, 2]), files),
    );
    expect(precacheVersion(make("x", [1, 2]), files)).toMatch(/^[0-9a-f]{16}$/);
  });

  it("changes with a file's content or the list", () => {
    const first = precacheVersion(make("x", [1, 2]), files);
    expect(precacheVersion(make("y", [1, 2]), files)).not.toBe(first);
    expect(precacheVersion(make("x", [1, 3]), files)).not.toBe(first);
    expect(precacheVersion(make("x", [1, 2]), ["a.js"])).not.toBe(first);
    // Else a version with other map data would write in the cache of the one in use.
    expect(precacheVersion(make("x", [1, 2]), files, ["maps/a.gmd"])).not.toBe(first);
  });

  it("refuses a file that is not in the build", () => {
    expect(() => precacheVersion(make("x", []), ["c.js"])).toThrow(/c\.js/);
  });
});
