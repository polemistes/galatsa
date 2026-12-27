// SPDX-License-Identifier: GPL-3.0-or-later

// Who tiles are fetched from. Nothing here is asked for anything before the user has
// pressed the button that says who it is and what they get to see
// (docs/adr/0088-finer-heights.md).
//
// Another service is one more of these, or takes the place of one: for the details of
// small areas, any with the layers of OpenMapTiles
// (docs/adr/0089-details-for-a-map.md). Its host is to be let through in the desktop app
// as well: `connect-src` in apps/desktop/src-tauri/tauri.conf.json.

import type { Tile } from "./grid.ts";

export interface TileService {
  /** A word for it in documents and in what is kept on the machine. It lasts. */
  readonly id: string;
  /** What it is called. */
  readonly name: string;
  /** Where it is, without the path: shown to the user. */
  readonly host: string;
  /** Where a tile is. `edition` is for a service that has them; else "". */
  address(tile: Tile, edition: string): string;
  /** For a service whose tiles are made anew from time to time, at other addresses. */
  readonly editions?: Editions;
  /** Where it says what it keeps of those who ask it. */
  readonly privacy: string;
  /** The finest level it has everywhere. */
  readonly finest: number;
  /** How many tiles are asked for at the same time. */
  readonly atOnce: number;
  /** The most one press of the button fetches: what the service allows, or is asked for by a mistake here. */
  readonly mostTiles: number;
  readonly mostBytes: number;
  /** The most a single tile may be: more is not what was asked for. */
  readonly mostTileBytes: number;
  /** Whether it has every tile there is: one that is not there is then something wrong, and no answer. */
  readonly hasAll: boolean;
  /**
   * Whether it is told which site asks, without the page: some ask for that instead of
   * a key. The browser says the same to all of them in `Origin`.
   */
  readonly saysWho: boolean;
}

export interface Editions {
  /** Where it says which is the newest. */
  readonly address: string;
  /** The word for the newest, from what is there; null where it makes no sense. */
  newest(answer: unknown): string | null;
  /** The edition that a tile's address is of; null for no address of this service's. */
  of(address: string): string | null;
}

/**
 * Heights of the whole globe (https://mapterhorn.com/), 30 metres apart or finer, from
 * the Copernicus programme and the mapping agencies of many countries.
 */
export const MAPTERHORN: TileService = {
  id: "mapterhorn",
  name: "Mapterhorn",
  host: "tiles.mapterhorn.com",
  address: ({ z, x, y }) => `https://${MAPTERHORN.host}/${z}/${x}/${y}.webp`,
  privacy: "https://mapterhorn.com/privacy-policy/",
  finest: 12,
  atOnce: 4,
  mostTiles: 200,
  mostBytes: 50_000_000,
  mostTileBytes: 2_000_000,
  // None at sea.
  hasAll: false,
  saysWho: false,
};

/** The day the data of an edition is from, and what sort of file it is ("20261220_080001_pt"). */
const EDITION = /^(\d{8})[A-Za-z0-9_-]{0,40}$/;

/** The day an edition is from ("20261220"). */
export const dayOf = (edition: string): string => EDITION.exec(edition)?.[1] ?? "";

const PLANET = "https://tiles.openfreemap.org/planet";

/**
 * Roads, water, woods, towns and names of all the world from OpenStreetMap, as vector
 * tiles with the layers of OpenMapTiles (https://openfreemap.org/). New ones every week.
 * What it allows is in its terms (https://openfreemap.org/tos/): no more than 3 000 tiles
 * and 50 MB in one download that the user starts, four at a time, and that it can see
 * which app or site it is.
 */
export const OPENFREEMAP: TileService = {
  id: "openfreemap",
  name: "OpenFreeMap",
  host: "tiles.openfreemap.org",
  address: ({ z, x, y }, edition) => `${PLANET}/${edition}/${z}/${x}/${y}.pbf`,
  editions: {
    // As TileJSON (https://github.com/mapbox/tilejson-spec): the address of its tiles
    // has the edition in it.
    address: PLANET,
    newest(answer) {
      const { tiles } = (answer ?? {}) as { readonly tiles?: unknown };
      const first: unknown = Array.isArray(tiles) ? tiles[0] : undefined;
      if (typeof first !== "string" || !first.endsWith("/{z}/{x}/{y}.pbf")) return null;
      return editionIn(first);
    },
    of: (address) => (/\/\d+\/\d+\/\d+\.pbf$/.test(address) ? editionIn(address) : null),
  },
  privacy: "https://openfreemap.org/privacy/",
  finest: 14,
  atOnce: 4,
  mostTiles: 3000,
  mostBytes: 50_000_000,
  // Unpacked.
  mostTileBytes: 10_000_000,
  hasAll: true,
  saysWho: true,
};

/** The edition in an address: nothing else is ever asked for than what is under `PLANET`. */
function editionIn(address: string): string | null {
  if (!address.startsWith(`${PLANET}/`)) return null;
  const [edition = ""] = address.slice(PLANET.length + 1).split("/");
  return EDITION.test(edition) ? edition : null;
}
