// SPDX-License-Identifier: GPL-3.0-or-later

// Who is named for the details of small areas that a user has fetched for a map
// (docs/adr/0089-details-for-a-map.md). None of it is in the program. The terms are as
// read on 2026-12-27; they are to be read again once a year, and before each release.

export interface DetailSource {
  readonly name: string;
  /** SPDX. */
  readonly license: string;
  /** What is written on a map with something of it. */
  readonly credit: string;
  /** What is said of it where there is room. */
  readonly by: string;
  readonly address: string;
  readonly licenseAddress: string;
}

/**
 * The words on the map are no link, and it can end as a picture or on paper. So they have
 * the address where OpenStreetMap says what its licence is, as its guideline asks
 * (https://osmfoundation.org/wiki/Licence/Attribution_Guidelines), and OpenMapTiles by
 * the name its licence asks for where there is no link
 * (https://github.com/openmaptiles/openmaptiles/blob/master/LICENSE.md).
 */
export const DETAIL_SOURCES: readonly DetailSource[] = [
  {
    name: "OpenStreetMap",
    license: "ODbL-1.0",
    credit: "© OpenStreetMap, openstreetmap.org/copyright",
    by: "© OpenStreetMap contributors",
    address: "https://www.openstreetmap.org/copyright",
    licenseAddress: "https://opendatacommons.org/licenses/odbl/1-0/",
  },
  {
    name: "OpenMapTiles",
    license: "CC-BY-4.0",
    credit: "© OpenMapTiles.org",
    by: "© OpenMapTiles.org",
    address: "https://openmaptiles.org/",
    licenseAddress: "https://github.com/openmaptiles/openmaptiles/blob/master/LICENSE.md",
  },
];

/** Who gives them out, and need not be named on a map. */
export const DETAILS_FROM = {
  name: "OpenFreeMap",
  address: "https://openfreemap.org/",
} as const;
