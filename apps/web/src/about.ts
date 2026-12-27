// SPDX-License-Identifier: GPL-3.0-or-later

// What "About Galatsa" says of the program and of what it carries that others
// have made (docs/adr/0081-map-data-in-the-editions.md).

import type { About, Credit } from "@galatsa/editor";
import {
  COPERNICUS,
  DETAIL_SOURCES,
  DETAILS_FROM,
  HEIGHT_MAKERS_PAGE,
  MAP_DATA_SOURCES,
} from "@galatsa/map-data";

/** The root package.json's version, put here by the build (vite.config.ts). */
declare const __GALATSA_VERSION__: string;

/** The terms of map data that are not a licence with a name, by what sources.ts calls them. */
const TERMS: Readonly<Record<string, string>> = {
  "Public domain": "web:about.publicDomain",
  "No restrictions on use": "web:about.noRestrictions",
};

/** The fonts the page carries (vite.config.ts), with their makers as their licence names them. */
const FONTS: readonly Credit[] = ["Noto Sans", "Noto Serif", "Noto Sans Mono"].map(
  (name) => ({
    name,
    by: "The Noto Project Authors",
    license: "OFL-1.1",
    address: "https://notofonts.github.io/",
  }),
);

/**
 * What is only here when the user has fetched it: details of small areas
 * (docs/adr/0089-details-for-a-map.md) and heights (docs/adr/0088-finer-heights.md).
 */
const FETCHED: readonly Credit[] = [
  // OpenStreetMap is among the program's own sources too.
  ...DETAIL_SOURCES.filter(
    ({ name }) => !MAP_DATA_SOURCES.some((source) => source.name === name),
  ).map(({ name, by, license, address }) => ({
    name,
    by,
    address,
    license,
  })),
  {
    name: DETAILS_FROM.name,
    by: DETAILS_FROM.name,
    terms: "web:about.openfreemap",
    address: DETAILS_FROM.address,
  },
  {
    name: "Mapterhorn",
    by: "Mapterhorn",
    terms: "web:about.mapterhorn",
    address: `https://${HEIGHT_MAKERS_PAGE}`,
  },
  {
    name: COPERNICUS.name,
    by: COPERNICUS.credit,
    terms: "web:about.copernicus",
    address: COPERNICUS.licenseAddress,
  },
];

export function aboutGalatsa(): About {
  return {
    version: __GALATSA_VERSION__,
    address: "https://github.com/polemistes/galatsa",
    fonts: FONTS,
    mapData: [
      ...MAP_DATA_SOURCES.map(({ name, credit, license, address }): Credit => {
        const terms = TERMS[license];
        return {
          name,
          by: credit,
          address,
          ...(terms === undefined ? { license } : { terms }),
        };
      }),
      ...FETCHED,
    ],
  };
}
