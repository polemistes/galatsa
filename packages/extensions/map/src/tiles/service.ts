// SPDX-License-Identifier: GPL-3.0-or-later

// Who tiles are fetched from. Nothing here is asked for anything before the user has
// pressed the button that says who it is and what they get to see
// (docs/adr/0088-finer-heights.md).
//
// Another service is one more of these. Its host is to be let through in the desktop
// app as well: `connect-src` in apps/desktop/src-tauri/tauri.conf.json.

import type { Tile } from "./grid.ts";

export interface TileService {
  /** A word for it in documents and in what is kept on the machine. It lasts. */
  readonly id: string;
  /** What it is called. */
  readonly name: string;
  /** Where it is, without the path: shown to the user. */
  readonly host: string;
  address(tile: Tile): string;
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
};
