// SPDX-License-Identifier: GPL-3.0-or-later

// Whom a map with fetched heights must name: those who have measured the land that is on
// it (docs/adr/0088-finer-heights.md), and the page that has all of them with their
// licences.

import { COPERNICUS, HEIGHT_MAKERS, HEIGHT_MAKERS_PAGE } from "@galatsa/map-data";
import type { DataSource } from "../model.ts";

/**
 * More agencies than this are not named one by one on a map: the page names them, which
 * their licences allow, as Mapterhorn's own example does.
 */
const MOST_NAMED = 4;

const { name, license, credit } = COPERNICUS;
const copernicus: DataSource = { name, license, credit, required: true };

export interface PlaceIn {
  readonly longitude: number;
  readonly latitude: number;
  /** The country or disputed area it is in. */
  readonly area: string;
}

/** The sources of the heights at some places on land. */
export function heightCredits(places: Iterable<PlaceIn>): readonly DataSource[] {
  const found = new Map<string, DataSource>();
  let isCopernicus = false;
  for (const { longitude: x, latitude: y, area } of places) {
    const measured = HEIGHT_MAKERS.find(
      ({ areas, within: [west, south, east, north] = [-180, -90, 180, 90] }) =>
        areas.includes(area) && x >= west && x <= east && y >= south && y <= north,
    );
    isCopernicus ||= measured === undefined || measured.isPartial === true;
    for (const [credit, license] of measured?.credits ?? [])
      found.set(credit, {
        name: credit.replace(/^© /, ""),
        license,
        credit,
        required: true,
      });
  }
  const named = [...found.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  const required = named.length > 0 || isCopernicus ? { required: true as const } : {};
  return [
    ...(named.length > MOST_NAMED ? [] : named),
    ...(isCopernicus ? [copernicus] : []),
    {
      name: "Mapterhorn",
      license: `See ${HEIGHT_MAKERS_PAGE}`,
      credit: `Mapterhorn, ${HEIGHT_MAKERS_PAGE}`,
      ...required,
    },
  ];
}
