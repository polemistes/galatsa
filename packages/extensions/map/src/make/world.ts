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
  type DegreeBox,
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
  layerFiles,
  namesFile,
  OUTLINES_FILE,
  type HeightLevel,
  type LayerName as DataLayer,
  type MapLevel,
} from "@galatsa/map-data/files";
import type { CutRecognition, CutSource } from "../cut.ts";
import type { PlaceIn } from "../tiles/credits.ts";
import { Lakes } from "./lines.ts";
import { shownAs } from "../draw.ts";
import type {
  AreaShape,
  AreaShapes,
  AreaSource,
  BesideDetails,
  FineOutline,
  HeightField,
  HeightSource,
  LayerRequest,
  LinesRequest,
  LineSource,
  MapSource,
  MissingData,
  NearbyLand,
  Position,
  SourceGeometry,
  SourceItem,
  SourceLine,
  TerrainArea,
} from "./source.ts";

/** A data file that is not to be had, or cannot be read. */
export class MissingFile extends Error {
  readonly why: MissingData;

  constructor(message: string, why: MissingData = "offline") {
    super(message);
    this.why = why;
  }
}

/** What a server says of a file it does not have. */
const NOT_THERE = [404, 410];

/** Reads a data file in a page or a worker. */
export async function readFile(file: URL): Promise<Uint8Array> {
  try {
    const response = await fetch(file);
    if (response.ok) return new Uint8Array(await response.arrayBuffer());
    const why = NOT_THERE.includes(response.status) ? "absent" : "offline";
    throw new MissingFile(`${file.href}: ${response.status}`, why);
  } catch (error) {
    // Also a network that went while the file came.
    if (error instanceof MissingFile) throw error;
    throw new MissingFile(`${file.href}: ${String(error)}`);
  }
}

/**
 * What a data file has. One that is something else, or damaged, is as good as
 * not there: the desktop app gives its page in place of a file it lacks
 * (docs/adr/0081).
 */
function valueOf<T>(file: URL, result: Result<T>): T {
  if (result.ok) return result.value;
  throw new MissingFile(`Map data ${file.href}: ${result.problem}`, "absent");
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

/** Roads shown from this zoom of a web map on are the main ones of their country. */
const MAIN_ROADS = 5;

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

export class WorldSource
  implements MapSource, HeightSource, AreaSource, LineSource, BesideDetails
{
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

  /**
   * The names there are to search in: all, or those of the coarser levels, and
   * then why. That also tells, before a map is made, that the fine data is
   * hardly to be had.
   */
  async names(): Promise<{
    readonly files: readonly MapNames[];
    readonly coarser: MissingData | false;
  }> {
    const own = await this.#open(namesFile("50m"), openNames);
    try {
      const rest = await this.#open(namesFile("10m"), openNames);
      return { files: [own, rest], coarser: false };
    } catch (error) {
      if (!(error instanceof MissingFile)) throw error;
      return { files: [own], coarser: error.why };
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
    readonly coarser: MissingData | false;
  }> {
    const level = request.level ?? (request.width <= FINEST_WIDTH ? "10m" : "50m");
    try {
      return { layers: await this.#layers(request, level), coarser: false };
    } catch (error) {
      // Without a network the web edition has the finest level only where it
      // was used before, and on Linux it is a package of its own; the next one
      // is always there (docs/adr/0074, docs/adr/0081).
      if (!(error instanceof MissingFile) || level !== "10m") throw error;
      return { layers: await this.#layers(request, "50m"), coarser: error.why };
    }
  }

  async land({ box, width }: TerrainArea): Promise<readonly SourceGeometry[]> {
    const land = await this.#finestLand(width);
    const areas = land.inside(box).filter(({ kind }) => kind === "area");
    return areas.map((item) => land.geometry(item, box));
  }

  /** The land as fine as a cut of a view `width` wide has it. */
  async #finestLand(width: number): Promise<MapLayer> {
    if (width > FINEST_WIDTH) return this.#layer("land", "50m");
    try {
      return await this.#layer("land", "10m");
    } catch (error) {
      if (!(error instanceof MissingFile)) throw error;
      return this.#layer("land", "50m");
    }
  }

  /** Those of some places that are on land, with the country or disputed area each is in. */
  async areasAt(
    places: readonly (readonly [longitude: number, latitude: number])[],
    { box, width }: TerrainArea,
  ): Promise<readonly PlaceIn[]> {
    const land = await this.#finestLand(width);
    const areas = land.inside(box).flatMap((item) => {
      if (item.kind !== "area" || item.id === undefined) return [];
      return [{ area: item.id, rings: ringsOf(land.geometry(item, box)).map(ringOf) }];
    });
    return places.flatMap(([longitude, latitude]) => {
      const found = areas.find(({ rings }) => isWithin(rings, longitude, latitude));
      return found === undefined ? [] : [{ longitude, latitude, area: found.area }];
    });
  }

  async landIn(
    { box, width }: TerrainArea,
    languages: readonly string[],
    also: ReadonlySet<string>,
  ): Promise<NearbyLand> {
    const land = await this.#finestLand(width);
    // The coarser levels name the countries and the areas already.
    const names = await this.#names("50m", languages);
    const onLand = new Set(
      land.items.flatMap(({ between: [a, b] = [undefined, undefined] }) =>
        a === undefined || b === undefined ? [] : [a, b],
      ),
    );
    const named = (id: string) => namesOf(id, names, languages);
    return {
      land: landItems(land, box, named, { also }).map((item) => ({
        ...item,
        hasLandBorder: item.id !== undefined && onLand.has(item.id),
      })),
      borders: land.inside(box).flatMap((item): SourceItem[] => {
        const { kind, class: name, between: [a, b] = [undefined, undefined] } = item;
        if (kind !== "line" || a === undefined || b === undefined) return [];
        return [{ class: name, between: [a, b], geometry: land.geometry(item, box) }];
      }),
    };
  }

  async outlinesIn({ box }: TerrainArea): Promise<{
    readonly outlines: readonly FineOutline[];
    readonly ids: ReadonlySet<string>;
  }> {
    const layer = await this.#open(OUTLINES_FILE, openLayer);
    return {
      ids: new Set(layer.items.flatMap(({ id }) => id ?? [])),
      outlines: layer.inside(box).flatMap((item) => {
        const { coordinates } = layer.geometry(item, box);
        return item.id === undefined
          ? []
          : [{ id: item.id, polygons: coordinates as Position[][][] }];
      }),
    };
  }

  async seasIn(
    { box }: TerrainArea,
    languages: readonly string[],
  ): Promise<readonly SourceItem[]> {
    const read = async (level: MapLevel): Promise<SourceItem[]> => {
      const [files, names] = await Promise.all([
        this.#parts("seas", level, box),
        this.#names(level, languages),
      ]);
      return files.flatMap((layer) =>
        layer.inside(box).flatMap((item) => {
          const { id, rank, class: kind } = item;
          if (id === undefined) return [];
          const geometry = layer.geometry(item, box);
          return [
            { id, class: kind, rank, names: namesOf(id, names, languages), geometry },
          ];
        }),
      );
    };
    try {
      return await read("10m");
    } catch (error) {
      if (!(error instanceof MissingFile)) throw error;
      return read("50m");
    }
  }

  async shapes(ids: readonly string[]): Promise<AreaShapes> {
    try {
      return { ...(await this.#shapes(ids, "10m")), coarser: false };
    } catch (error) {
      // As for a map: of the next level, which is always there.
      if (!(error instanceof MissingFile)) throw error;
      return { ...(await this.#shapes(ids, "50m")), coarser: error.why };
    }
  }

  async #shapes(
    ids: readonly string[],
    level: MapLevel,
  ): Promise<Omit<AreaShapes, "coarser">> {
    const asked = (before: string): string[] => ids.filter((id) => id.startsWith(before));
    const [land, provinces, lakes] = await Promise.all([
      this.#layer("land", level),
      this.#having("provinces", level, asked("s:")),
      this.#having("lakes", level, asked("l:")),
    ]);
    const { areas } = standings(land);
    const shape = (layer: MapLayer, item: MapItem): AreaShape => ({
      ...(item.id === undefined ? {} : { id: item.id }),
      ...(item.class === layer.layer ? {} : { class: item.class }),
      ...(item.in === undefined ? {} : { in: item.in }),
      ...(item.id !== undefined && Object.hasOwn(areas, item.id)
        ? standingOf(areas[item.id])
        : {}),
      rings: () => ringsOf(layer.geometry(item)),
    });
    return {
      land: land.items.filter(({ kind }) => kind === "area").map((i) => shape(land, i)),
      provinces: provinces.map(([layer, item]) => shape(layer, item)),
      lakes: lakes.map(([layer, item]) => shape(layer, item)),
    };
  }

  async lines(request: LinesRequest): Promise<{
    readonly lines: readonly SourceLine[];
    readonly coarser: MissingData | false;
  }> {
    try {
      return { lines: await this.#lines(request, "10m"), coarser: false };
    } catch (error) {
      // As for an area: of the next level, which is always there.
      if (!(error instanceof MissingFile)) throw error;
      return { lines: await this.#lines(request, "50m"), coarser: error.why };
    }
  }

  async #lines(request: LinesRequest, level: MapLevel): Promise<SourceLine[]> {
    const { box, recognition, disputed, borders } = request;
    const parts = (layer: DataLayer, isAsked: boolean): Promise<MapLayer[]> =>
      isAsked ? this.#parts(layer, level, box) : Promise.resolve([]);
    const [land, provinces, lakes, rivers] = await Promise.all([
      this.#layer("land", level),
      parts("provinces", request.provinces),
      parts("lakes", request.lakes !== null),
      parts("rivers", request.rivers !== null),
    ]);
    const { areas } = standings(land);
    const model = { recognition, disputed: new Map(disputed) };
    const shows = new Map(
      land.items.flatMap(({ kind, id, class: name }) =>
        kind !== "area" || id === undefined
          ? []
          : [
              [
                id,
                shownAs(model, {
                  id,
                  class: name,
                  ...(Object.hasOwn(areas, id) ? standingOf(areas[id]) : {}),
                }).as,
              ] as const,
            ],
      ),
    );
    const as = (id: string | undefined): string | undefined =>
      id === undefined ? undefined : (shows.get(id) ?? id);
    /** Not a border between two areas that the map shows as one. */
    const isDrawn = ({ between: [a, b] = [undefined, undefined] }: MapItem): boolean =>
      borders && (a === undefined || b === undefined || as(a) !== as(b));
    const out: SourceLine[] = [];
    const add = (layer: MapLayer, item: MapItem, line: Omit<SourceLine, "places">) => {
      for (const ref of layer.lines(item)) out.push({ ...line, places: layer.arc(ref) });
    };
    for (const item of land.items)
      if (item.kind !== "line") continue;
      else if (item.class === "coast") add(land, item, { kind: "coast" });
      else if (isDrawn(item)) add(land, item, { kind: "border" });
    for (const layer of provinces)
      for (const item of layer.items) add(layer, item, { kind: "province" });
    const water = new Lakes();
    for (const layer of lakes)
      for (const item of layer.items)
        if (item.rank <= request.lakes!) {
          const rings = (layer.geometry(item).coordinates as Position[][][]).flat();
          water.add(rings);
          for (const places of rings) out.push({ kind: "lake", places });
        }
    for (const layer of rivers)
      for (const item of layer.items) {
        if (item.rank > request.rivers!) continue;
        // Under the lake it runs through, where lakes are shown: also what is not
        // marked as such, since a map draws lakes over all rivers.
        if (item.class === "lake-centerline" && request.lakes !== null)
          add(layer, item, { kind: "river", isHidden: true });
        else
          for (const ref of layer.lines(item))
            for (const part of water.parts(layer.arc(ref)))
              out.push({ kind: "river", ...part });
      }
    return out;
  }

  /** The items of a layer with some ids, where the level has them. Only the files they are in are read. */
  async #having(
    layer: DataLayer,
    level: MapLevel,
    ids: readonly string[],
  ): Promise<(readonly [MapLayer, MapItem])[]> {
    if (ids.length === 0) return [];
    const { names } = await this.#names(level, ["en"]);
    const found = new Map<string, readonly [MapLayer, MapItem]>();
    for (const id of ids) {
      if (found.has(id)) continue;
      const box = names.map((file) => file.get(id)?.box).find((one) => one !== undefined);
      const files = layerFiles(layer, level, box);
      for (const file of await Promise.all(files.map((f) => this.#open(f, openLayer)))) {
        const item = file.find(id);
        if (item !== undefined) found.set(id, [file, item]);
      }
    }
    return [...found.values()];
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
      return { ...(await field("240s")), coarser: error.why };
    }
  }

  #tile(file: URL): Promise<HeightTile> {
    const known = this.#tiles.get(file.href);
    const tile =
      known ??
      this.#read(file).then(async (bytes) => valueOf(file, await openHeights(bytes)));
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
    // The coarsest level does not have every layer; of the finest, the large
    // ones are in files by region (docs/adr/0081).
    const [land, provinces, names, ...plain] = await Promise.all([
      this.#layer("land", level),
      this.#parts("provinces", level, box),
      this.#names(level, languages),
      ...PLAIN.map((layer) => this.#parts(layer, level, box)),
    ]);
    const named = (id: string | undefined): Pick<SourceItem, "id" | "names"> =>
      id === undefined
        ? {}
        : languages.length === 0
          ? { id }
          : { id, names: namesOf(id, names, languages) };
    const itemOf = (layer: MapLayer, item: MapItem): SourceItem => ({
      ...named(item.id),
      ...(item.class === layer.layer ? {} : { class: classOf(layer, item) }),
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
    for (const item of landItems(land, box, (id) => named(id).names))
      put("land", item);
    for (const item of land.inside(box))
      if (item.kind !== "area")
        put(item.class === "coast" ? "coast" : "borders", itemOf(land, item));
    for (const layer of provinces)
      for (const item of layer.inside(box)) put("provinces", itemOf(layer, item));
    for (const layer of plain.flat())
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
    const opened = this.#read(file).then(async (bytes) =>
      valueOf(file, await open(bytes)),
    );
    this.#opened.set(file.href, opened);
    opened.catch(() => this.#opened.delete(file.href));
    return opened;
  }

  /** The files of a layer with what is in a rectangle. */
  #parts(layer: DataLayer, level: MapLevel, box: DegreeBox): Promise<MapLayer[]> {
    const files = layerFiles(layer, level, box);
    return Promise.all(files.map((file) => this.#open(file, openLayer)));
  }

  /** The land, which is one file at every level. */
  async #layer(layer: "land", level: MapLevel): Promise<MapLayer> {
    const [file] = layerFiles(layer, level);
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
 * The countries and disputed areas in a rectangle, and the countries one of them can be
 * shown as part of, wherever they are; also one that has no land but its disputed areas
 * (Palestine). `near`: of the shapes only what is near the rectangle, and all that is
 * `also` asked for.
 */
function landItems(
  land: MapLayer,
  box: DegreeBox,
  names: (id: string) => readonly string[] | undefined,
  near?: { readonly also: ReadonlySet<string> },
): SourceItem[] {
  const { areas } = standings(land);
  const here = new Set<string>();
  const wanted = new Set<string>();
  const named = (id: string | undefined): Pick<SourceItem, "id" | "names"> => {
    const own = id === undefined ? undefined : names(id);
    return {
      ...(id === undefined ? {} : { id }),
      ...(own === undefined ? {} : { names: own }),
    };
  };
  const tinted = (tint: number | undefined): Pick<SourceItem, "tint"> =>
    tint === undefined ? {} : { tint };
  const found = new Set(land.inside(box));
  for (const id of near?.also ?? []) {
    const item = land.find(id);
    if (item !== undefined) found.add(item);
  }
  const out = [...found].flatMap((item): SourceItem[] => {
    const { id, kind, class: name, rank, tint } = item;
    if (kind !== "area") return [];
    const standing =
      id !== undefined && Object.hasOwn(areas, id) ? areas[id] : undefined;
    if (id !== undefined) here.add(id);
    if (standing !== undefined) for (const one of partiesOf(standing)) wanted.add(one);
    return [
      {
        ...named(id),
        ...(name === land.layer ? {} : { class: name }),
        rank,
        ...tinted(tint),
        geometry: near === undefined ? land.geometry(item) : land.geometry(item, box),
        ...standingOf(standing),
      },
    ];
  });
  for (const id of [...wanted].sort()) {
    if (here.has(id) || !id.startsWith("c:")) continue;
    out.push({
      ...named(id),
      ...tinted(land.find(id)?.tint ?? freeTint(land, areas, id)),
      geometry: null,
    });
  }
  return out;
}

/**
 * What sort of thing an item is. Where Natural Earth calls the highways of a country
 * nothing but roads (all of the Caucasus), those it has on a map of a continent
 * are main roads all the same (docs/adr/0087-drawing-fine-maps.md).
 */
function classOf({ layer }: MapLayer, { class: kind, rank }: MapItem): string {
  return layer === "roads" && kind === "road" && rank <= MAIN_ROADS
    ? "secondary-road"
    : kind;
}

/** The rings of an area as they are, but for the place that is there twice. */
function ringsOf(geometry: SourceGeometry): Position[][] {
  if (geometry.type !== "MultiPolygon") return [];
  return geometry.coordinates.flat().map((ring) => ring.slice(0, -1));
}

/** A ring, and how far west and east of its first point it goes, in degrees. */
interface Ring {
  readonly line: readonly Position[];
  readonly from: number;
  readonly west: number;
  readonly east: number;
}

/** The shortest way round the globe, in degrees: the date line is no edge. */
const shortest = (degrees: number): number => degrees - 360 * Math.round(degrees / 360);

function ringOf(line: readonly Position[]): Ring {
  const from = line[0]?.[0] ?? 0;
  let [west, east] = [0, 0];
  for (const [x] of line) {
    const away = shortest(x - from);
    west = Math.min(west, away);
    east = Math.max(east, away);
  }
  // One that goes far round the globe can be anywhere.
  if (east - west > 170) [west, east] = [-Infinity, Infinity];
  return { line, from, west, east };
}

/** Whether a place is inside some rings: an odd number of their lines are north of it. */
function isWithin(rings: readonly Ring[], longitude: number, latitude: number): boolean {
  let isInside = false;
  for (const { line, from, west, east } of rings) {
    const away = shortest(longitude - from);
    let before = line[line.length - 1];
    if (before === undefined || away < west || away > east) continue;
    // From the place's own meridian.
    let x0 = shortest(before[0] - longitude);
    for (const here of line) {
      const x1 = shortest(here[0] - longitude);
      if (x0 < 0 !== x1 < 0 && Math.abs(x1 - x0) < 180) {
        const at = before[1] + ((here[1] - before[1]) * -x0) / (x1 - x0);
        if (at > latitude) isInside = !isInside;
      }
      before = here;
      x0 = x1;
    }
  }
  return isInside;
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
