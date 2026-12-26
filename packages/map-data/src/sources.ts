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
  {
    // The forest.
    name: "MODIS Land Cover Type (MCD12Q1)",
    version: "6.1, 2020",
    address: "https://doi.org/10.5067/MODIS/MCD12Q1.061",
    license: "No restrictions on use",
    licenseAddress:
      "https://www.usgs.gov/centers/eros/science/usgs-eros-archive-data-use-and-citation",
    credit: "NASA LP DAAC and GIBS",
  },
  {
    // The heights.
    name: "ETOPO 2022",
    version: "1, 60 arc-seconds",
    address: "https://doi.org/10.25921/fd45-gt74",
    license: "CC0-1.0",
    licenseAddress:
      "https://www.ncei.noaa.gov/access/metadata/landing-page/bin/iso?id=gov.noaa.ngdc.mgg.dem:etopo_2022",
    credit: "NOAA National Centers for Environmental Information",
  },
];
