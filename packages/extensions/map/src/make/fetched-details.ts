// SPDX-License-Identifier: GPL-3.0-or-later

// The details of a small area from OpenStreetMap, for one map
// (docs/adr/0089-details-for-a-map.md): which tiles a view needs, fetching them when the
// user has asked for it, and the map's cut from those that are here. In the worker
// (worker.ts).

import { DETAIL_SOURCES } from "@galatsa/map-data";
import { isSmallArea, type CutItemData, type CutSource } from "../cut.ts";
import type { MapWindow } from "../model.ts";
import { TilesMissing, fetchTiles, missingTiles, newestEdition } from "../tiles/fetch.ts";
import { ShownPlaces, TILE_EDGE, latitudeAt, tilesOn, type Tile } from "../tiles/grid.ts";
import { KeptTiles } from "../tiles/kept.ts";
import { detailLevel, widestDetails } from "../tiles/level.ts";
import { readVectorTile, unpacked } from "../tiles/mvt.ts";
import { OPENFREEMAP, dayOf, type TileService } from "../tiles/service.ts";
import { Coverage } from "./coverage.ts";
import {
  DETAIL_LAYERS,
  areasOn,
  makeDetails,
  type DetailsRequest,
  type DetailTiles,
  type NamedArea,
} from "./details.ts";
import { within, type Line } from "./plane.ts";
import { boundsOf, projectionOf, type DegreeBox } from "./project.ts";
import type { BesideDetails, NearbyLand, SourceGeometry } from "./source.ts";

/**
 * How large a tile is on its way here, more or less: those of a wide area have more of
 * the world in them (measured, 9 to 14 the levels a small area is made of).
 */
const TILE_BYTES: Readonly<Record<number, number>> = {
  9: 70_000,
  10: 40_000,
  11: 26_000,
};
const FINER_TILE_BYTES = 18_000;
const sizeOfTile = (z: number): number => TILE_BYTES[Math.max(9, z)] ?? FINER_TILE_BYTES;

/** What is asked for in one go is at the most this share of what may be: the sizes are a guess. */
const SURE = 0.5;

/** How many levels coarser than it asks for a view is made of, rather than of the program's own data. */
const COARSER = 3;

/** They ask to be named wherever such a map is shown (docs/adr/0089-details-for-a-map.md). */
const SOURCES: readonly CutSource[] = DETAIL_SOURCES.map(({ name, license, credit }) => ({
  name,
  license,
  credit,
  required: true,
}));

export interface DetailsPlace {
  readonly view: MapWindow;
  /** The height of the map divided by its width. */
  readonly aspect: number;
}

/** What details for a view would be. */
export type DetailsPlan =
  | {
      readonly kind: "offer";
      /** How many tiles there are to fetch, and about how many bytes; 0: all are here. */
      readonly missing: number;
      readonly bytes: number;
      /** The level of the tiles. */
      readonly level: number;
    }
  /** The map shows more than they are for: up to about how many kilometres they are. */
  | { readonly kind: "wide"; readonly kilometres: number }
  /** There are none: about the poles. */
  | { readonly kind: "none" };

export interface MadeDetails {
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** The level of the tiles it is made of. */
  readonly level: number;
  readonly undrawn: UndrawnAreas;
}

/** The disputed areas in view that a map of details has no fine lines for. */
export interface UndrawnAreas {
  /** As the cut has them, with their names in the languages asked for. */
  readonly areas: readonly CutItemData[];
  /** Whether the map knows whose its land is: else no border on it is the user's to choose. */
  readonly hasCountries: boolean;
}

/** The tiles of one edition and level that hold all of a view. */
interface Found {
  readonly level: number;
  readonly edition: string;
  readonly tiles: readonly (readonly [Tile, Uint8Array | null])[];
}

export class FetchedDetails {
  readonly #service: TileService;
  readonly #kept: KeptTiles;
  readonly #own: BesideDetails;

  constructor(own: BesideDetails, service = OPENFREEMAP, kept = new KeptTiles(service)) {
    this.#own = own;
    this.#service = service;
    this.#kept = kept;
  }

  /** The tiles a view asks for; null where there are none. */
  #wanted(
    { view, aspect }: DetailsPlace,
    level = detailLevel(view),
  ): { readonly z: number; readonly tiles: readonly Tile[] } | null {
    const shown = new ShownPlaces(view, aspect);
    if (shown.places.every((place) => place === null || Math.abs(place[1]) >= TILE_EDGE))
      return null;
    const { mostTiles, mostBytes, finest } = this.#service;
    let z = Math.min(finest, level);
    let tiles = tilesOn(shown, z);
    // A strip a hundred times as tall as it is wide, or beside a pole, would be too many.
    while (
      z > 0 &&
      (tiles.length > mostTiles || tiles.length * sizeOfTile(z) > SURE * mostBytes)
    )
      tiles = tilesOn(shown, --z);
    return tiles.length === 0 ? null : { z, tiles };
  }

  /** The newest edition all of some tiles are here of; null without one. */
  async #editionWith(tiles: readonly Tile[]): Promise<string | null> {
    for (const edition of await this.#kept.editions()) {
      const store = this.#kept.edition(edition);
      let isAll = true;
      for (let i = 0; isAll && i < tiles.length; i++) isAll = await store.has(tiles[i]!);
      if (isAll) return edition;
    }
    return null;
  }

  async plan(place: DetailsPlace): Promise<DetailsPlan> {
    if (!isSmallArea(place.view)) return { kind: "wide", kilometres: widestDetails() };
    const wanted = this.#wanted(place);
    if (wanted === null) return { kind: "none" };
    const { z, tiles } = wanted;
    let missing = 0;
    if ((await this.#editionWith(tiles)) === null) {
      // Those of the newest edition there is something of need not be fetched, unless
      // there is a newer: nobody can tell before they ask.
      const [newest] = await this.#kept.editions();
      missing =
        newest === undefined
          ? tiles.length
          : (await missingTiles(this.#kept.edition(newest), tiles)).length;
    }
    return { kind: "offer", missing, bytes: missing * sizeOfTile(z), level: z };
  }

  /**
   * Fetches what a view needs and is not here, all of one edition: two weeks side by side
   * would have roads that end at the edge between them. Rejects as `fetchTiles` does.
   */
  async fetch(
    place: DetailsPlace,
    options: { signal: AbortSignal; progress(done: number, all: number): void },
  ): Promise<void> {
    const wanted = this.#wanted(place);
    if (wanted === null) throw new TilesMissing("missing", "There are no tiles here");
    const { tiles } = wanted;
    if ((await this.#editionWith(tiles)) !== null) return;
    const edition = await newestEdition(this.#service, options);
    await fetchTiles(this.#service, tiles, {
      ...options,
      edition,
      store: this.#kept.edition(edition),
      accept: async (file) => (await this.#layersIn(file)) !== null,
    });
  }

  async #layersIn(file: Uint8Array) {
    const plain = await unpacked(file, this.#service.mostTileBytes);
    return plain === null ? null : readVectorTile(plain, DETAIL_LAYERS);
  }

  /**
   * What is here of a view: of the level it asks for, or the next finer, or else coarser
   * ones, all of it of one level and edition. Null where no level has all of it.
   */
  async #find(place: DetailsPlace): Promise<Found | null> {
    if (!isSmallArea(place.view)) return null;
    const first = detailLevel(place.view);
    const levels = [
      first,
      first + 1,
      ...Array.from({ length: COARSER }, (_, i) => first - 1 - i),
    ].filter((level) => level >= 0 && level <= this.#service.finest);
    const looked = new Set<number>();
    for (const level of levels) {
      const wanted = this.#wanted(place, level);
      if (wanted === null || looked.has(wanted.z)) continue;
      looked.add(wanted.z);
      const edition = await this.#editionWith(wanted.tiles);
      if (edition === null) continue;
      const store = this.#kept.edition(edition);
      const tiles: [Tile, Uint8Array | null][] = [];
      for (const tile of wanted.tiles) {
        const file = await store.get(tile);
        if (file === undefined) break;
        const plain =
          file === null ? null : await unpacked(file, this.#service.mostTileBytes);
        if (plain === null && file !== null) {
          // It was read when it was fetched: what is kept has been damaged since.
          await store.drop(tile);
          break;
        }
        tiles.push([tile, plain]);
      }
      if (tiles.length === wanted.tiles.length)
        return { level: wanted.z, edition, tiles };
    }
    return null;
  }

  /** The cut of a view from the tiles that are here; null where they do not hold all of it. */
  async make(request: DetailsRequest, signal?: AbortSignal): Promise<MadeDetails | null> {
    const found = await this.#find(request);
    signal?.throwIfAborted();
    if (found === null) return null;
    const { tiles, level, edition } = found;
    // Without the program's own data there is only less to say.
    const [near, seas] = await Promise.all([
      this.#near(
        request,
        tiles.map(([tile]) => tile),
      ),
      this.#seas(request).catch(() => []),
    ]);
    signal?.throwIfAborted();
    const data = `osm-${dayOf(edition)}`;
    let undrawn: UndrawnAreas = { areas: [], hasCountries: false };
    const from: DetailTiles = {
      tiles,
      data,
      sources: SOURCES,
      countries: near.countries,
      recognitions: near.recognitions,
      disputed(hasCountries) {
        undrawn = { areas: near.disputed(hasCountries), hasCountries };
        return undrawn.areas;
      },
      seas,
    };
    const bytes = await makeDetails(request, from, signal);
    return { bytes, level, undrawn };
  }

  /** How much of each pixel of a picture of a view is land; null where the tiles do not hold all of it. */
  async land(
    place: DetailsPlace,
    { width, height }: { readonly width: number; readonly height: number },
  ): Promise<Float32Array | null> {
    const found = await this.#find(place);
    if (found === null) return null;
    const sea = new Coverage(width, height);
    // Each tile's own part of it, which lie a little over each other.
    for (const rings of await areasOn(place, found, "ocean"))
      for (const ring of rings) if (ring.length >= 6) sea.add(ring, width);
    return sea.done().map((share) => 1 - share);
  }

  /**
   * The countries and disputed areas about a view, in the program's own data: what the
   * land on the tiles is told by (countries.ts).
   */
  async #near(
    { view, aspect, languages }: DetailsRequest,
    tiles: readonly Tile[],
  ): Promise<Pick<DetailTiles, "countries" | "recognitions" | "disputed">> {
    // All of the tiles, which are more than the view.
    const box = boxOf(tiles);
    const area = { box, width: view.width };
    const { outlines, ids: outlined } = await this.#own
      .outlinesIn(area)
      .catch(() => ({ outlines: null, ids: new Set<string>() }));
    const also = new Set(outlines?.map(({ id }) => id));
    const { land, borders } = await this.#own
      .landIn(area, languages, also)
      .catch((): NearbyLand => ({ land: [], borders: [] }));
    const recognitions = await this.#own.recognitions(languages).catch(() => []);
    const project = projectionOf(view, aspect, Infinity);
    const reach = BESIDE / view.width;
    const inView = land.filter(
      ({ class: kind, geometry }) =>
        kind === "disputed" &&
        ringsOn(geometry, project).some(
          (rings) =>
            within(rings, [-reach, -reach, 1 + reach, aspect + reach]).length > 0,
        ),
    );
    return {
      recognitions,
      countries:
        outlines === null || land.length === 0
          ? null
          : {
              land,
              borders,
              outlined,
              outlines: outlines.map(({ id, polygons }) => ({
                id,
                rings: polygons.flat(),
              })),
            },
      disputed: (hasCountries) =>
        inView
          .filter(
            ({ id = "", hasLandBorder }) =>
              !hasCountries || (hasLandBorder === true && !outlined.has(id)),
          )
          .map(({ geometry: _, hasLandBorder: _on, rank: _rank, ...facts }) => ({
            ...facts,
            kind: "area",
            arcs: [],
          })),
    };
  }

  async #seas({ view, aspect, languages }: DetailsRequest): Promise<NamedArea[]> {
    const area = { box: boundsOf(view, aspect), width: view.width };
    const project = projectionOf(view, aspect, Infinity);
    return (await this.#own.seasIn(area, languages)).map(({ geometry, ...item }) => ({
      item,
      rings: ringsOn(geometry, project).flat(),
    }));
  }

  /** Lets go of all that is kept. */
  async forget(): Promise<void> {
    await this.#kept.clear();
  }
}

/** How far off, in radii of the globe (4 km), the program's own lines may be from where they are. */
const BESIDE = 4 / 6371;

/** The rectangle of the globe that some tiles of one level cover, across the date line too. */
function boxOf(tiles: readonly Tile[]): DegreeBox {
  const [first] = tiles;
  if (first === undefined) return [0, 0, 0, 0];
  const count = 2 ** first.z;
  const columns = tiles.map(({ x }) => {
    const across = x - first.x;
    return first.x + across - count * Math.round(across / count);
  });
  const rows = tiles.map(({ y }) => y);
  const west = Math.min(...columns);
  const east = Math.max(...columns) + 1;
  const turns = Math.floor(west / count);
  return [
    ((west - turns * count) / count) * 360 - 180,
    latitudeAt((Math.max(...rows) + 1) / count),
    ((east - turns * count) / count) * 360 - 180,
    latitudeAt(Math.min(...rows) / count),
  ];
}

/** The polygons of a shape on the flat map, point by point: near enough for this. */
function ringsOn(
  geometry: SourceGeometry | null,
  project: (place: [number, number]) => [number, number] | null,
): Line[][] {
  if (geometry?.type !== "MultiPolygon") return [];
  return geometry.coordinates.map((polygon) =>
    polygon.map((ring) => ring.slice(0, -1).flatMap((place) => project(place) ?? [])),
  );
}
