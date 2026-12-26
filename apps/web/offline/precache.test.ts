// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  filesKeptWhenUsed,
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
      "land-10m-Ab3_.gmd",
      "land-50m-Cd-4.gmd",
      "land-110m.gmd",
      "names-50m.gmd",
      "names-10m.gmd",
      "forest-50m.gmd",
      "languages-50m.gmd",
      "heights-240s.gmd",
      "N60E010-x1.gmd",
    ].map((name) => asset(`assets/${name}`)),
    asset("sw.js"),
  ]);

  it("keeps what the entries reach, and every asset but WOFF fonts, source maps and the finer map data", () => {
    expect(precacheFiles(bundle, { leaveOut, skip: ["sw.js"] })).toEqual([
      "assets/font.woff2",
      "assets/forest-50m.gmd",
      "assets/heights-240s.gmd",
      "assets/index.css",
      "assets/index.js",
      "assets/land-110m.gmd",
      "assets/land-50m-Cd-4.gmd",
      "assets/later.js",
      "assets/names-50m.gmd",
      "assets/shared.js",
      "index.html",
    ]);
  });

  it("keeps the finer map data once it is used, the heights of a rectangle too", () => {
    expect(filesKeptWhenUsed(bundle)).toEqual([
      "assets/N60E010-x1.gmd",
      "assets/land-10m-Ab3_.gmd",
      "assets/languages-50m.gmd",
      "assets/names-10m.gmd",
    ]);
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
  });

  it("refuses a file that is not in the build", () => {
    expect(() => precacheVersion(make("x", []), ["c.js"])).toThrow(/c\.js/);
  });
});
