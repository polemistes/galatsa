// SPDX-License-Identifier: GPL-3.0-or-later

// Finer heights than the program's own for one map (docs/adr/0088-finer-heights.md):
// which tiles a view needs, fetching them when the user has asked for it, and the
// heights from those that are here. In the worker (worker.ts).

import type { MapWindow } from "../model.ts";
import { ShownPlaces, TILE_EDGE, tileHeight, tilesOn, type Tile } from "../tiles/grid.ts";
import { heightCredits, type PlaceIn } from "../tiles/credits.ts";
import { TilesMissing, fetchTiles, missingTiles } from "../tiles/fetch.ts";
import { TILE_SIDE, TileHeights, openHeightTile } from "../tiles/heights.ts";
import { KeptTiles } from "../tiles/kept.ts";
import { MAPTERHORN, type TileService } from "../tiles/service.ts";
import { RELIEF_PIXELS, pixelsAcross } from "../topography.ts";
import type { TerrainRequest } from "./relief.ts";
import type { HeightField, TerrainArea } from "./source.ts";

/**
 * Pixels of the relief to a cell of the fetched heights, at the most: with two the
 * picture was a little soft (looked at, a valley 40 km wide), and with fewer than
 * one and a half four times as much is fetched for what is hardly seen.
 */
const PIXELS_PER_CELL = 1.5;
/** A cell of the program's own fine heights, in degrees. */
const OWN_CELL = 1 / 60;
/** Fetched heights are worth it when their cells are this much smaller than those. */
const WORTH = 1.5;
/** How large a tile of heights is, more or less: 30 kB of flat land, 75 to 160 of mountains. */
const TILE_BYTES = 120_000;
const DEGREES = 180 / Math.PI;
const EARTH_KM = 6371;

/** What finer heights for a view would be. */
export type HeightPlan =
  | {
      readonly kind: "offer";
      /** How many tiles there are to fetch, and about how many bytes; 0: all are here. */
      readonly missing: number;
      readonly bytes: number;
      /** How long a cell would be, in degrees. */
      readonly cell: number;
    }
  /** The view shows so much that they would not be seen; up to about how many kilometres they are. */
  | { readonly kind: "wide"; readonly kilometres: number }
  /** The service has none there: about the poles. */
  | { readonly kind: "none" };

/** What the heights beside the tiles, and whom to name for them, come from. */
export interface OwnSource {
  heights(area: TerrainArea): Promise<HeightField>;
  areasAt(
    places: readonly (readonly [longitude: number, latitude: number])[],
    area: TerrainArea,
  ): Promise<readonly PlaceIn[]>;
}

interface Wanted {
  readonly shown: ShownPlaces;
  readonly latitude: number;
  readonly z: number;
  readonly tiles: readonly Tile[];
}

export class FetchedHeights {
  readonly #service: TileService;
  readonly #kept: KeptTiles;
  readonly #own: OwnSource;
  /** The heights in the tiles of the last map: its relief and its bands are made of the same. */
  #opened = new Map<Uint8Array, Float32Array>();

  constructor(own: OwnSource, service = MAPTERHORN, kept = new KeptTiles(service)) {
    this.#own = own;
    this.#service = service;
    this.#kept = kept;
  }

  async plan({ view, aspect }: TerrainRequest): Promise<HeightPlan> {
    const cell = cellWanted(view, aspect);
    if (cell > OWN_CELL / WORTH) {
      const most = (OWN_CELL / WORTH / cell) * view.width * EARTH_KM;
      return { kind: "wide", kilometres: Number(most.toPrecision(1)) };
    }
    const wanted = this.#wanted(view, aspect);
    if (wanted === null) return { kind: "none" };
    const missing = await missingTiles(this.#kept, wanted.tiles);
    return {
      kind: "offer",
      missing: missing.length,
      bytes: missing.length * TILE_BYTES,
      cell: tileHeight(wanted.z, wanted.latitude) / TILE_SIDE,
    };
  }

  /** Fetches what a view needs and is not here. Rejects as `fetchTiles` does. */
  async fetch(
    { view, aspect }: TerrainRequest,
    options: { signal: AbortSignal; progress(done: number, all: number): void },
  ): Promise<void> {
    const wanted = this.#wanted(view, aspect);
    if (wanted === null) throw new TilesMissing("refused", "There are no tiles here");
    await fetchTiles(this.#service, wanted.tiles, {
      ...options,
      store: this.#kept,
      accept: (file) => openHeightTile(file) !== null,
    });
  }

  /**
   * The heights of a view from the tiles that are here, of the level it asks for, or of
   * the nearest one there is that is still finer than the program's own. Null where no
   * level has all of the view: some of it finer than the rest would look like a fault.
   */
  async heights({ view, aspect }: TerrainRequest): Promise<HeightField | null> {
    const first = this.#wanted(view, aspect);
    if (first === null) return null;
    const { shown, latitude } = first;
    const isWorth = (z: number): boolean =>
      z <= this.#service.finest &&
      tileHeight(z, latitude) / TILE_SIDE <= OWN_CELL / WORTH;
    const coarser = Array.from({ length: first.z }, (_, i) => first.z - 1 - i);
    for (const z of [first.z, first.z + 1, ...coarser].filter(isWorth)) {
      const tiles = z === first.z ? first.tiles : tilesOn(shown, z);
      const opened = await this.#open(tiles);
      if (opened !== null) return this.#field(view, { ...first, z, tiles }, opened);
    }
    return null;
  }

  /** Lets go of all that is kept. */
  async forget(): Promise<void> {
    this.#opened.clear();
    await this.#kept.clear();
  }

  #wanted(view: MapWindow, aspect: number): Wanted | null {
    const shown = new ShownPlaces(view, aspect);
    const places = shown.places.filter((place) => place !== null);
    // In the middle of what is shown a cell is as long as the picture wants it.
    const latitude = shown.middle?.[1] ?? 0;
    const cell = cellWanted(view, aspect);
    const level = Math.log2(tileHeight(0, latitude) / (TILE_SIDE * cell));
    let z = Math.max(0, Math.min(this.#service.finest, Math.ceil(level)));
    if (places.every(([, y]) => Math.abs(y) >= TILE_EDGE)) return null;
    let tiles = tilesOn(shown, z);
    // Near the poles tiles are narrow, and there would be a great many of them.
    while (tiles.length > this.#service.mostTiles && z > 0) tiles = tilesOn(shown, --z);
    return tiles.length === 0 ? null : { shown, latitude, z, tiles };
  }

  /** The heights in some tiles, but for those the service has none for; null where one is not here. */
  async #open(
    tiles: readonly Tile[],
  ): Promise<readonly (readonly [Tile, Float32Array])[] | null> {
    const out: [Tile, Float32Array][] = [];
    const opened = new Map<Uint8Array, Float32Array>();
    const files = await Promise.all(tiles.map((tile) => this.#kept.get(tile)));
    if (files.includes(undefined)) return null;
    for (const [i, file] of files.entries()) {
      if (file === null || file === undefined) continue;
      const heights = this.#opened.get(file) ?? openHeightTile(file);
      if (heights === null) {
        // It was read when it was fetched: what is kept has been damaged since.
        await this.#kept.drop(tiles[i]!);
        return null;
      }
      opened.set(file, heights);
      out.push([tiles[i]!, heights]);
    }
    this.#opened = opened;
    return out;
  }

  async #field(
    view: MapWindow,
    { shown, latitude, z, tiles }: Wanted,
    opened: readonly (readonly [Tile, Float32Array])[],
  ): Promise<HeightField> {
    const area: TerrainArea = { box: shown.box, width: view.width };
    const places = shown.places.filter((place) => place !== null);
    // Where the service has no tile there is sea, but for a small island perhaps; and
    // past the edge of the tiles there is Antarctica.
    const isWhole =
      opened.length === tiles.length &&
      places.every(([, y]) => Math.abs(y) < TILE_EDGE - 0.1);
    const none = { at: () => 0 };
    const [beside, onLand] = await Promise.all([
      isWhole ? none : this.#own.heights(area).catch(() => none),
      this.#own.areasAt(places, area),
    ]);
    const field = new TileHeights(z, opened, latitude, beside);
    return {
      cell: field.cell,
      coarser: false,
      sources: heightCredits(onLand),
      at: (longitude, y) => field.at(longitude, y),
    };
  }
}

/** How long a cell of the heights may be at the most for a view, in degrees. */
function cellWanted(view: MapWindow, aspect: number): number {
  const pixels = pixelsAcross(Infinity, aspect, RELIEF_PIXELS);
  return (view.width * DEGREES * PIXELS_PER_CELL) / pixels;
}
