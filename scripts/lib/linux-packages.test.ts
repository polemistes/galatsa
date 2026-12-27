// SPDX-License-Identifier: GPL-3.0-or-later

// What the Linux packages say of the map data
// (docs/adr/0081-map-data-in-the-editions.md): where it comes from, and that the
// program's own package recommends the one with the fine data. That they can be
// built and installed is tried in clean containers (linux-packages.yml).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../..");
const read = (file: string): string => readFileSync(join(ROOT, file), "utf8");
const packaged = (file: string): string => read(`apps/desktop/packaging/${file}`);

describe("the Linux packages", () => {
  it("name where the map data comes from in their copyright files", () => {
    const sources = read("packages/map-data/src/sources.ts");
    const addresses = [...sources.matchAll(/^ {4}address: "([^"]+)"/gm)].map(
      ([, address]) => address!,
    );
    expect(addresses.length).toBeGreaterThanOrEqual(4);
    for (const file of ["deb/copyright", "deb/map-data/copyright"])
      for (const address of addresses) expect(packaged(file), file).toContain(address);
  });

  it("recommend the package with the fine map data, by the name the program tells the user", () => {
    expect(packaged("deb/control")).toMatch(/^Recommends:.*\bgalatsa-map-data\b/m);
    expect(packaged("rpm/galatsa.spec")).toMatch(/^Recommends:\s+galatsa-map-data$/m);
    expect(packaged("arch/PKGBUILD")).toMatch(/^optdepends=\('galatsa-map-data:/m);
    expect(packaged("deb/map-data/control")).toMatch(/^Package: galatsa-map-data$/m);
    expect(packaged("rpm/galatsa-map-data.spec")).toMatch(/^Name:\s+galatsa-map-data$/m);
    expect(packaged("arch-map-data/PKGBUILD")).toMatch(/^pkgname=galatsa-map-data$/m);
    for (const locale of ["nb", "en"])
      expect(read(`packages/extensions/map/src/messages/${locale}.ts`)).toContain(
        "galatsa-map-data",
      );
  });

  it("have the map data for every kind of machine", () => {
    expect(packaged("deb/map-data/control")).toMatch(/^Architecture: all$/m);
    expect(packaged("rpm/galatsa-map-data.spec")).toMatch(/^BuildArch:\s+noarch$/m);
    expect(packaged("arch-map-data/PKGBUILD")).toMatch(/^arch=\('any'\)$/m);
  });
});
