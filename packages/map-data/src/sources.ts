// SPDX-License-Identifier: GPL-3.0-or-later

// Where the data comes from, for "About Galatsa" and for the maps, which carry it along.

export interface MapDataSource {
  readonly name: string;
  readonly version: string;
  readonly address: string;
  readonly license: string;
  readonly licenseAddress: string;
  /** What the source likes to be called by; none of them requires it. */
  readonly credit: string;
}

export const MAP_DATA_SOURCES: readonly MapDataSource[] = [
  {
    name: "Natural Earth",
    version: "5.1.2",
    address: "https://www.naturalearthdata.com/",
    license: "Public domain",
    licenseAddress: "https://www.naturalearthdata.com/about/terms-of-use/",
    credit: "Made with Natural Earth",
  },
  {
    name: "Wikidata",
    version: "2026-12-26",
    address: "https://www.wikidata.org/",
    license: "CC0-1.0",
    licenseAddress: "https://www.wikidata.org/wiki/Wikidata:Licensing",
    credit: "Wikidata",
  },
];
