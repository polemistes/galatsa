// SPDX-License-Identifier: GPL-3.0-or-later

// The world's data as the maker of cuts asks for it (source.ts), from the files
// of @galatsa/map-data. A file is read when a map first needs it, and kept.

import {
  MAP_DATA_SOURCES,
  DATA_SET,
  Heights,
  nameIn,
  openHeights,
  openLanguages,
  openLayer,
  openNames,
  standings,
  type HeightTile,
  type MapItem,
  type MapLanguages,
  type MapLayer,
  type MapNames,
  type NameLanguage,
  type Result,
  type Standing,
} from "@galatsa/map-data";
import {
  heightFiles,
  languagesFile,
  layerFile,
  namesFile,
  type HeightLevel,
  type LayerName as DataLayer,
  type MapLevel,
} from "@galatsa/map-data/files";
import type { CutRecognition, CutSource } from "../cut.ts";
import type {
  HeightField,
  HeightSource,
  LayerRequest,
  MapSource,
  SourceGeometry,
  SourceItem,
  TerrainArea,
} from "./source.ts";

/** A data file that is not to be had: there is no network, and it is not kept. */
export class MissingFile extends Error {}

/** Reads a data file in a page or a worker. */
export async function readFile(file: URL): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(file);
  } catch (error) {
    throw new MissingFile(`${file.href}: ${String(error)}`);
  }
  if (!response.ok) throw new MissingFile(`${file.href}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * Views up to this many radii of the globe wide (6 400 km) are made of the
 * finest data. The next level is as fine as a screen shows of a continent, but
 * not when the camera flies in to a part of it.
 */
const FINEST_WIDTH = 1;

/** The languages every name is kept in; the others are in files of their own. */
const OWN_LANGUAGES: readonly string[] = ["nb", "nn", "en"] satisfies NameLanguage[];

/** The cut's layers that are a layer of the data as it is, in the cut's order. */
const PLAIN = [
  "forest",
  "lakes",
  "ice",
  "urban",
  "rivers",
  "roads",
  "ferries",
  "rail",
  "places",
  "seas",
  "regions",
] as const satisfies readonly DataLayer[];
/** Those the data has shapes for only to tell where a name goes. */
const NAMES_ONLY: readonly string[] = ["seas", "regions"];

/** Areas that can reach far outside a map, with points there that it can do without. */
const WIDE: readonly string[] = ["forest", "lakes", "ice"];

/** What the layers here come from, but the forest: a map names nobody it has nothing from. */
const SOURCES: readonly string[] = ["Natural Earth", "Wikidata"];
const FOREST_SOURCE = "MODIS Land Cover Type (MCD12Q1)";
const HEIGHT_SOURCE = "ETOPO 2022";

/** The length of a cell of the heights in degrees. */
const CELLS: { readonly [L in HeightLevel]: number } = { "60s": 1 / 60, "240s": 1 / 15 };

/**
 * How many rectangles of heights are kept for the next map, 0.7 MB each: some
 * more than one map as large as is made of the finest has.
 */
const TILES_KEPT = 64;

function sourcesNamed(names: readonly string[]): readonly CutSource[] {
  return MAP_DATA_SOURCES.filter(({ name }) => names.includes(name)).map(
    ({ name, license, credit }) => ({ name, license, credit }),
  );
}

/** The names of a data level: a file of what the coarser levels have, and one of the rest. */
interface Names {
  readonly names: readonly MapNames[];
  readonly languages: readonly MapLanguages[];
}

export class WorldSource implements MapSource, HeightSource {
  readonly data = DATA_SET;
  readonly sources = sourcesNamed([...SOURCES, FOREST_SOURCE]);
  readonly heightSources = sourcesNamed([HEIGHT_SOURCE]);
  readonly #read: (file: URL) => Promise<Uint8Array>;
  readonly #opened = new Map<string, Promise<unknown>>();
  /** The last rectangles of heights, by their file. */
  readonly #tiles = new Map<string, Promise<HeightTile>>();

  /** `read` gives the bytes of a data file; with MissingFile where it is not to be had. */
  constructor(read: (file: URL) => Promise<Uint8Array>) {
    this.#read = read;
  }

  async recognitions(languages: readonly string[]): Promise<readonly CutRecognition[]> {
    const { recognitions } = standings(await this.#layer("land", "110m"));
    return recognitions.map(({ id, names }) => ({
      id,
      names: languages.map((language) =>
        Object.hasOwn(names, language) ? names[language as keyof typeof names] : "",
      ),
    }));
  }

  /** The names there are to search in: all, or those of the coarser levels. */
  async names(): Promise<readonly MapNames[]> {
    const own = await this.#open(namesFile("50m"), openNames);
    try {
      return [own, await this.#open(namesFile("10m"), openNames)];
    } catch (error) {
      if (!(error instanceof MissingFile)) throw error;
      return [own];
    }
  }

  async layers(
    request: LayerRequest,
  ): Promise<ReadonlyMap<string, readonly SourceItem[]>> {
    return (await this.found(request)).layers;
  }

  /** The layers, and whether they are coarser than they should be, for want of files. */
  async found(request: LayerRequest): Promise<{
    readonly layers: ReadonlyMap<string, readonly SourceItem[]>;
    readonly coarser: boolean;
  }> {
    const level = request.level ?? (request.width <= FINEST_WIDTH ? "10m" : "50m");
    try {
      return { layers: await this.#layers(request, level), coarser: false };
    } catch (error) {
      // Without a network the web edition has the finest level only where it
      // was used before; the next one is always there (docs/adr/0074).
      if (!(error instanceof MissingFile) || level !== "10m") throw error;
      return { layers: await this.#layers(request, "50m"), coarser: true };
    }
  }

  async land({ box, width }: TerrainArea): Promise<readonly SourceGeometry[]> {
    const shapes = async (level: MapLevel): Promise<readonly SourceGeometry[]> => {
      const land = await this.#layer("land", level);
      const areas = land.inside(box).filter(({ kind }) => kind === "area");
      return areas.map((item) => land.geometry(item, box));
    };
    if (width > FINEST_WIDTH) return shapes("50m");
    try {
      return await shapes("10m");
    } catch (error) {
      if (!(error instanceof MissingFile)) throw error;
      return shapes("50m");
    }
  }

  async heights({ box, width }: TerrainArea): Promise<HeightField> {
    const field = async (level: HeightLevel): Promise<Omit<HeightField, "coarser">> => {
      const files = heightFiles(box, level);
      const tiles = await Promise.all(files.map((file) => this.#tile(file)));
      for (const oldest of this.#tiles.keys()) {
        if (this.#tiles.size <= Math.max(TILES_KEPT, files.length)) break;
        this.#tiles.delete(oldest);
      }
      const heights = new Heights(tiles);
      return {
        cell: CELLS[level],
        at: (longitude, latitude) => heights.at(longitude, latitude),
      };
    };
    if (width > FINEST_WIDTH) return { ...(await field("240s")), coarser: false };
    try {
      return { ...(await field("60s")), coarser: false };
    } catch (error) {
      // As for the lines: the coarse ones are always there, the fine ones where
      // they were used before (docs/adr/0079).
      if (!(error instanceof MissingFile)) throw error;
      return { ...(await field("240s")), coarser: true };
    }
  }

  #tile(file: URL): Promise<HeightTile> {
    const known = this.#tiles.get(file.href);
    const tile =
      known ??
      this.#read(file).then(async (bytes) => {
        const result = await openHeights(bytes);
        if (!result.ok) throw new Error(`Map data ${file.href}: ${result.problem}`);
        return result.value;
      });
    // The last used is let go of last.
    this.#tiles.delete(file.href);
    this.#tiles.set(file.href, tile);
    if (known === undefined) tile.catch(() => this.#tiles.delete(file.href));
    return tile;
  }

  async #layers(
    { box, rank, languages }: LayerRequest,
    level: MapLevel,
  ): Promise<ReadonlyMap<string, readonly SourceItem[]>> {
    // The coarsest level does not have every layer.
    const there = PLAIN.filter((layer) => layerFile(layer, level) !== undefined);
    const [land, provinces, names, ...plain] = await Promise.all([
      this.#layer("land", level),
      layerFile("provinces", level) === undefined
        ? undefined
        : this.#layer("provinces", level),
      this.#names(level, languages),
      ...there.map((layer) => this.#layer(layer, level)),
    ]);
    const named = (id: string | undefined): Pick<SourceItem, "id" | "names"> =>
      id === undefined
        ? {}
        : languages.length === 0
          ? { id }
          : { id, names: namesOf(id, names, languages) };
    const itemOf = (layer: MapLayer, item: MapItem): SourceItem => ({
      ...named(item.id),
      ...(item.class === layer.layer ? {} : { class: item.class }),
      rank: item.rank,
      ...(item.between === undefined
        ? {}
        : { between: [item.between[0] ?? null, item.between[1] ?? null] }),
      ...(item.in === undefined ? {} : { in: item.in }),
      ...(item.tint === undefined ? {} : { tint: item.tint }),
      geometry: WIDE.includes(layer.layer)
        ? layer.geometry(item, box)
        : layer.geometry(item),
    });

    const layers = new Map<string, SourceItem[]>();
    const put = (layer: string, item: SourceItem): void => {
      const list = layers.get(layer);
      if (list === undefined) layers.set(layer, [item]);
      else list.push(item);
    };
    const { areas } = standings(land);
    const here = new Set<string>();
    const wanted = new Set<string>();
    for (const item of land.inside(box)) {
      if (item.kind === "area") {
        const standing =
          item.id !== undefined && Object.hasOwn(areas, item.id)
            ? areas[item.id]
            : undefined;
        if (item.id !== undefined) here.add(item.id);
        if (standing !== undefined) for (const id of partiesOf(standing)) wanted.add(id);
        put("land", { ...itemOf(land, item), ...standingOf(standing) });
      } else put(item.class === "coast" ? "coast" : "borders", itemOf(land, item));
    }
    // The countries an area here can be shown as part of, wherever they are;
    // also one that has no land but its disputed areas (Palestine).
    for (const id of [...wanted].sort()) {
      if (here.has(id) || !id.startsWith("c:")) continue;
      const tint = land.find(id)?.tint ?? freeTint(land, areas, id);
      put("land", {
        ...named(id),
        ...(tint === undefined ? {} : { tint }),
        geometry: null,
      });
    }
    if (provinces !== undefined)
      for (const item of provinces.inside(box)) put("provinces", itemOf(provinces, item));
    for (const layer of plain)
      for (const item of layer.inside(box))
        if (item.rank <= rank)
          put(layer.layer, {
            ...itemOf(layer, item),
            ...(NAMES_ONLY.includes(layer.layer) ? { nameOnly: true } : {}),
          });
    return layers;
  }

  /** Reads a file once; a file that could not be read is asked for again. */
  #open<T>(file: URL, open: (bytes: Uint8Array) => Promise<Result<T>>): Promise<T> {
    const known = this.#opened.get(file.href);
    if (known !== undefined) return known as Promise<T>;
    const opened = this.#read(file).then(async (bytes) => {
      const result = await open(bytes);
      if (!result.ok) throw new Error(`Map data ${file.href}: ${result.problem}`);
      return result.value;
    });
    this.#opened.set(file.href, opened);
    opened.catch(() => this.#opened.delete(file.href));
    return opened;
  }

  async #layer(layer: DataLayer, level: MapLevel): Promise<MapLayer> {
    const file = layerFile(layer, level);
    if (file === undefined) throw new Error(`No map data for ${layer} at 1:${level}`);
    return this.#open(file, openLayer);
  }

  async #names(level: MapLevel, languages: readonly string[]): Promise<Names> {
    if (languages.length === 0) return { names: [], languages: [] };
    const parts = level === "10m" ? (["50m", "10m"] as const) : (["50m"] as const);
    const others = languages.some((language) => !OWN_LANGUAGES.includes(language));
    const [names, more] = await Promise.all([
      Promise.all(parts.map((part) => this.#open(namesFile(part), openNames))),
      Promise.all(
        others ? parts.map((part) => this.#open(languagesFile(part), openLanguages)) : [],
      ),
    ]);
    return { names, languages: more };
  }
}

/**
 * A tint for a country that has no land of its own in the data, only areas that
 * are shown as it: the first that no neighbour of any of them has.
 */
function freeTint(
  land: MapLayer,
  areas: Readonly<Record<string, Standing>>,
  country: string,
): number | undefined {
  const own = new Set(Object.keys(areas).filter((id) => areas[id]!.country === country));
  if (own.size === 0) return undefined;
  const taken = new Set<number>();
  for (const { between } of land.items) {
    const [a, b] = between ?? [];
    for (const [one, other] of [
      [a, b],
      [b, a],
    ])
      if (one !== undefined && own.has(one) && other !== undefined && !own.has(other)) {
        const tint = land.find(other)?.tint;
        if (tint !== undefined) taken.add(tint);
      }
  }
  let tint = 0;
  while (taken.has(tint)) tint++;
  return tint;
}

/** A thing's names in the languages asked for; "" where it has none of its own. */
function namesOf(
  id: string,
  { names, languages: others }: Names,
  languages: readonly string[],
): string[] {
  const entry = names.map((file) => file.get(id)).find((found) => found !== undefined);
  return languages.map((language) => {
    if (OWN_LANGUAGES.includes(language))
      return entry === undefined ? "" : nameIn(entry, language as NameLanguage);
    return others.map((file) => file.get(id, language)).find((name) => name) ?? "";
  });
}

function partiesOf(standing: Standing): string[] {
  const placed = Object.values(standing.placements).flatMap((placing) =>
    placing.startsWith("of:") ? [placing.slice(3)] : [],
  );
  return [...placed, ...standing.controlledBy, ...standing.claimedBy].concat(
    standing.country ?? [],
  );
}

function standingOf(standing: Standing | undefined): Partial<SourceItem> {
  if (standing === undefined) return {};
  const { placements, country, controlledBy, claimedBy } = standing;
  return {
    placements,
    ...(country === undefined ? {} : { country }),
    controlledBy,
    claimedBy,
  };
}
