// SPDX-License-Identifier: GPL-3.0-or-later

// The map data in the editions of the program (docs/adr/0081-map-data-in-the-editions.md):
// what is always there and what comes beside it, what the files are called, and what is
// said of where they come from. For the web edition's build and for the Linux packages.
//
// A file is called by the name it has in data/ and a checksum of its content, wherever the
// program looks for it: in the web edition's build, beside the desktop app, and in the
// Linux package galatsa-map-data. The name is thus the same in every build that has the same data,
// whatever else has changed, the program's version and the build tools too. So the web
// edition need not fetch again what it has, and a package of map data fits every version
// of the program with the same data; and a file that is not what the program was built
// with is not found, never read as if it were.

import { createHash } from "node:crypto";
import { DETAIL_SOURCES, DETAILS_FROM } from "./details.ts";
import { COPERNICUS, HEIGHT_MAKERS, HEIGHT_MAKERS_PAGE } from "./height-makers.ts";
import { MAP_DATA_SOURCES } from "./sources.ts";

/** The name of a file of data/ ("forest-10m/01.gmd") with this content. */
export function builtName(file: string, content: string | Uint8Array): string {
  const sum = createHash("sha256").update(content).digest("hex").slice(0, 12);
  return `${file.replace(/\.gmd$/, "").replaceAll("/", "-")}.${sum}.gmd`;
}

/**
 * Whether a file, by its name in data/ or in a build, is of the fine data: the finest
 * level, 1:10m, with its names, and the heights in rectangles. The rest, two coarser
 * levels with their names and the coarse heights of the whole globe, is enough for a map
 * of any place, and is always in the program.
 */
export const isFine = (name: string): boolean => /^[^./]+-(?:10m|60s)\b/.test(name);

/**
 * Where the map data comes from and on what terms, with thanks: a text file among the
 * licences that come with the program and with the packages of map data.
 */
export const MAP_DATA_NOTICE = `Galatsa's map data
==================

The maps are made from the sources below, by packages/map-data in Galatsa's source,
which also says what was changed: https://github.com/polemistes/galatsa

Thanks to those who have made this data and given it freely to everyone. The borders of
disputed areas, and some of the names, are put together by the Galatsa authors, and are
under the program's own licence, GPL-3.0-or-later. But the fine outlines of those areas, for
maps of small areas, are OpenStreetMap's: they lie in a file by themselves (outlines-10m),
which is under the Open Database License (ODbL-1.0), and may be taken out and used on the
same terms. The rest of the map data is not made of them.

${MAP_DATA_SOURCES.map(
  ({ name, version, credit, license, address, licenseAddress }) =>
    `${name} (${version})\n  ${credit}\n  ${address}\n  Terms: ${license}, ${licenseAddress}\n`,
).join("\n")}
Details of small areas
----------------------

These are not in Galatsa. It fetches them through ${DETAILS_FROM.name} (${DETAILS_FROM.address}),
which gives them out freely, for a map when the user asks for it.

${DETAIL_SOURCES.map(
  ({ name, by, license, address, licenseAddress }) =>
    `${name}\n  ${by}\n  ${address}\n  Terms: ${license}, ${licenseAddress}\n`,
).join("\n")}
The map data inside such a map stays under the terms of OpenStreetMap (ODbL-1.0), also in a
presentation: the map says where it is from when others see it, and whoever gets it may
take the data out and use it on the same terms. That does not go for the rest of the
presentation.

Finer heights
-------------

These are not in Galatsa. It fetches them from Mapterhorn (https://mapterhorn.com/) for a
map when the user asks for it, and the map then names those it has them from. All of them,
with their licences: https://${HEIGHT_MAKERS_PAGE}

${COPERNICUS.name}
  ${COPERNICUS.credit}
  ${COPERNICUS.liability}
  Terms: ${COPERNICUS.license}, ${COPERNICUS.licenseAddress}

${[...new Map(HEIGHT_MAKERS.flatMap(({ credits }) => credits))]
  .map(([credit, license]) => `${credit} (${license})\n`)
  .join("")}`;
