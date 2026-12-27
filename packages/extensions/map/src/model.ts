// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The map's data and how it is read (docs/adr/0073-the-map-element.md). This
// is part of the file format.
//
// | Key           | Value                                                                  | Missing or wrong |
// | ------------- | ---------------------------------------------------------------------- | ---------------- |
// | `view`        | The part of the world shown (`MapView`), one value                     | The whole world  |
// | `cut`         | `{asset, for, aspect}`: the map's own piece of the data, the `view.id` it was made for and the shape of the box then (height by width); `language`: the one its names are in beside Bokmål, Nynorsk and English | null: no data yet |
// | `relief`      | `{asset, for, aspect, sources}`: shaded relief as a picture over the box, and where the heights come from (`DataSource`) | null |
// | `heights`     | `{asset, for, aspect, sources}`: height bands, a cut with one layer    | null             |
// | `theme`       | The name of a colour set                                               | `"atlas"`        |
// | `layers`      | Shared map of flat keys `"<layer>/<property>"`                         | The theme's      |
// | `areas`       | Shared map: area id -> `{fill}`                                        | The theme's      |
// | `recognition` | Which set of borders is followed: `"un"`, `"eu"` or a country's id; `"marked"`: none, every disputed area is marked | `"un"` |
// | `disputed`    | Shared map: area id -> `"marked"`, `"own"` or `"of:<country id>"`      | As the set has it |
// | `heightsFrom` | `{service, id}`: finer heights were fetched for the relief and the height bands, from which service (tiles/service.ts), and a random `id`, new each time | The program's own heights |
// | `detailsFrom` | `{service, id}`: details of the small area shown were fetched for the cut, as `heightsFrom` | The program's own data |
// | `names`       | Shared map of flat keys `"<id>/hide"`, `"<id>/move"`, `"<id>/text"` (`NameChoice`) | Shown, placed by the program |
// | `language`    | The language of the names                                              | `"en"`           |
//
// `relief` and `heights` made for a map with `heightsFrom` have its `id` as `fetch`, and
// as `cell` how long a cell of the heights is, in degrees; without `cell` the fetched
// heights were not to be had, and they are of the program's own
// (docs/adr/0088-finer-heights.md). A `cut` made for a map with `detailsFrom` has the
// `id` of that as `fetch`, and as `level` how fine the tiles were that it is made of;
// without `level` it is of the program's own data (docs/adr/0089-details-for-a-map.md).
// Such a map's relief and height bands end at its own shore: their `fetch` is then of
// both (`terrainOf`).
//
// `cut`, `relief` and `heights` also have `coarse: true` where they were made of
// coarser data than the view asks for, for want of the fine
// (docs/adr/0081-map-data-in-the-editions.md).
//
// Unknown keys, layers and properties are kept and read without a report, and
// so are a theme, a projection and a set of borders this version does not know
// (docs/adr/0005, section 3.2).

import {
  ASSET_ID_PATTERN,
  type AssetId,
  type DataValue,
  type ElementData,
} from "@galatsa/core";
import {
  isColorValue,
  isStrokeDash,
  readFill,
  type ColorValue,
  type DataReport,
  type Fill,
  type StrokeDash,
} from "@galatsa/extension-api";

export const MAP_EXTENSION = "galatsa.map";
export const MAP_TYPE = `${MAP_EXTENSION}/map`;

/** The media type of a cut: the map's own piece of the map data (cut.ts). */
export const CUT_MEDIA_TYPE = "application/vnd.galatsa.map-cut";
/**
 * The media type of a map's relief: a PNG picture, but one the program made for
 * the map, which stays in the file as its other data does
 * (docs/adr/0079-map-topography.md).
 */
export const RELIEF_MEDIA_TYPE = "application/vnd.galatsa.map-relief+png";

/**
 * Where each height band begins, in metres; the lowest is all the land, also
 * what lies below the sea. A theme has a colour for each. In `heights`, an area
 * is all that is at least as high as its `class`, so the bands lie on each other.
 */
export const HEIGHT_BANDS = [0, 200, 500, 1000, 1500, 2000, 3000, 4000] as const;

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

/** The projections there are, as `view.projection` names them. */
export const PROJECTIONS = [
  "equal-area",
  "world",
  "conformal",
  "mercator",
  "globe",
] as const;
export type ProjectionName = (typeof PROJECTIONS)[number];

/** How the globe is laid out flat: all of a view but its size and place. */
export interface MapProjection {
  /** One of PROJECTIONS, or one of a later version. */
  readonly projection: string;
  /** Longitude and latitude of the projection's centre, in degrees. */
  readonly center: readonly [longitude: number, latitude: number];
  /** How far the map is turned about that centre, in degrees clockwise. */
  readonly turn: number;
  /** The two latitudes `conformal` is true along; null for the others. */
  readonly parallels: readonly [number, number] | null;
}

/** A rectangle of the projection's plane, in radii of the globe. */
export interface MapWindow extends MapProjection {
  /** Its width. The height follows from the shape of the element's box. */
  readonly width: number;
  /** The way from the projection's centre to the rectangle's, right and down. */
  readonly offset: readonly [x: number, y: number];
}

export interface MapView extends MapWindow {
  /** Random, and new at every change: says which cut is made for which view. */
  readonly id: string;
  /** The program chooses projection and centre. */
  readonly auto: boolean;
}

/** The whole world: what a map without a view shows. */
export const WORLD_VIEW: MapView = {
  id: "world",
  projection: "world",
  auto: true,
  // The least land is cut in two along 169° W, in the Bering Strait.
  center: [11, 0],
  turn: 0,
  parallels: null,
  // Equal Earth is 5.41 radii wide; a little air at the sides.
  width: 5.6,
  offset: [0, 0],
};

/** The widest view read: Mercator's whole width is 6.3 radii. */
const MAX_WIDTH = 100;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** An id of the map data: a letter for what it is, a colon, a name. */
export const DATA_ID_PATTERN = /^[a-z]:[A-Za-z0-9_-]{1,64}$/;
const NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const LANGUAGE_PATTERN = /^[a-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/;

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

/** What a property of a layer may hold. */
interface LayerValues {
  readonly on: boolean;
  readonly fill: Fill;
  readonly color: ColorValue;
  /** Shares of the theme's own (1 is unchanged). */
  readonly width: number;
  readonly size: number;
  readonly dash: StrokeDash;
  /**
   * How minor ones are shown, beside what the map's scale has room for: 0 is
   * the theme's choice, 1 what a map at twice the scale would show too, -1
   * what one at half the scale would.
   */
  readonly rank: number;
  /** 0 to 1. */
  readonly strength: number;
  readonly by: "one" | "country";
  readonly capitals: boolean;
  readonly corner: Corner;
}

/** The corners of a map: top or bottom ("n", "s"), left or right ("w", "e"). */
export const CORNERS = ["se", "sw", "ne", "nw"] as const;
export type Corner = (typeof CORNERS)[number];

const LINE = ["on", "color", "width", "dash"] as const;
const AREA = ["on", "fill"] as const;
const NAMES = ["on", "size", "color"] as const;
const NOTE = ["on", "color", "corner"] as const;

/** Every layer, and the properties it has. */
export const LAYERS = {
  sea: ["fill"],
  land: ["fill", "by"],
  forest: AREA,
  urban: AREA,
  ice: AREA,
  lakes: AREA,
  rivers: [...LINE, "rank"],
  roads: [...LINE, "rank"],
  ferries: LINE,
  rail: [...LINE, "rank"],
  provinces: LINE,
  borders: LINE,
  coast: LINE,
  disputed: ["color", "dash"],
  relief: ["on", "strength"],
  heights: ["on", "strength"],
  places: ["on", "rank", "capitals", "size"],
  countryNames: NAMES,
  provinceNames: NAMES,
  seaNames: NAMES,
  regionNames: NAMES,
  riverNames: NAMES,
  lakeNames: NAMES,
  placeNames: NAMES,
  grid: ["on", "color"],
  scale: NOTE,
  credit: NOTE,
} as const satisfies { readonly [layer: string]: readonly (keyof LayerValues)[] };

export type LayerName = keyof typeof LAYERS;
type PropertyOf<L extends LayerName> = (typeof LAYERS)[L][number];

/** Every layer with all its properties, as a theme gives them. */
export type LayerSet = {
  readonly [L in LayerName]: { readonly [P in PropertyOf<L>]: LayerValues[P] };
};

/** The properties the user has set. */
export type LayerChoices = { readonly [L in LayerName]?: Partial<LayerSet[L]> };

/** The largest `width` and `size` read, times the theme's own. */
const MAX_SHARE = 100;
const MAX_RANK = 20;

function between(value: unknown, low: number, high: number): value is number {
  return typeof value === "number" && value >= low && value <= high;
}

/** Whether each property can hold a value. */
const FITS: { readonly [P in keyof LayerValues]: (value: unknown) => boolean } = {
  on: (v) => typeof v === "boolean",
  fill: (v) => readFill(v) !== undefined,
  color: isColorValue,
  width: (v) => between(v, 0, MAX_SHARE),
  size: (v) => between(v, 0, MAX_SHARE),
  dash: isStrokeDash,
  rank: (v) => between(v, -MAX_RANK, MAX_RANK),
  strength: (v) => between(v, 0, 1),
  by: (v) => v === "one" || v === "country",
  capitals: (v) => typeof v === "boolean",
  corner: (v) => (CORNERS as readonly unknown[]).includes(v),
};

/** Whether `value` can be stored under a layer's property. */
export function isLayerValue(layer: string, property: string, value: unknown): boolean {
  const properties: readonly string[] | undefined = Object.hasOwn(LAYERS, layer)
    ? LAYERS[layer as LayerName]
    : undefined;
  return (
    properties?.includes(property) === true && FITS[property as keyof LayerValues](value)
  );
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

/** Where some of a map's data comes from: who is named on a map, and why. */
export interface DataSource {
  readonly name: string;
  readonly license: string;
  /** What to write on a map that names its sources. */
  readonly credit: string;
  /**
   * The source asks to be named wherever the map is shown, so it is, unless the user
   * says otherwise (docs/adr/0087-drawing-fine-maps.md).
   */
  readonly required?: true;
}

/** Reads a list of sources; what is none is left out. */
export function readSources(value: unknown): DataSource[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((source: unknown) => {
    if (!isRecord(source)) return [];
    const { name, license, credit, required } = source;
    if (![name, license, credit].every((one) => typeof one === "string")) return [];
    return [
      { name, license, credit, ...(required === true ? { required } : {}) } as DataSource,
    ];
  });
}

/** An asset made from the map's view, and which view that was. */
export interface MadeFor {
  readonly asset: AssetId;
  /** The `id` of the view. */
  readonly for: string;
  /**
   * The height of the box divided by its width then. A view says how wide it
   * is, and the box how high: after two users changed one each, the view can
   * be the one this was made for and the box another. 0: not known.
   */
  readonly aspect: number;
  /** Of a cut: the language its names are in beside those every cut has them in. */
  readonly language?: string;
  /** Made of coarser data than the view asks for, since the fine was not to be had. */
  readonly coarse?: true;
  /** Of a relief and of height bands: where the heights come from. A cut says it itself. */
  readonly sources?: readonly DataSource[];
  /** The fetching it was made for (`terrainOf`; of a cut, `detailsFrom.id`); of the program's own data without. */
  readonly fetch?: string;
  /** Of a relief and height bands of fetched heights: how long a cell of them is, in degrees. */
  readonly cell?: number;
  /** Of a cut of fetched details: the level of their tiles. */
  readonly level?: number;
}

/**
 * Finer data than the program's own, fetched for a map when the user asked for it: its
 * heights, or the details of the small area it shows.
 */
export interface FetchedFrom {
  /** The word for who they were fetched from. */
  readonly service: string;
  /** Random, and new each time: says for which of them a relief was made. */
  readonly id: string;
}

/**
 * How an area that is disputed, or belongs to a state far away, is shown: with
 * the dispute marked, as an area of its own, or as part of a country.
 */
export type Placing = "marked" | "own" | `of:${string}`;

export interface NameChoice {
  readonly hide?: true;
  /**
   * In the size of the name, from where it is at home: a town's name to the
   * right of the town, any other about the middle of what it names. Not from
   * where the program put it, which follows what else is on the map: a name
   * the user has moved stays.
   */
  readonly move?: readonly [dx: number, dy: number];
  readonly text?: string;
}

export interface MapModel {
  readonly view: MapView;
  readonly cut: MadeFor | null;
  readonly relief: MadeFor | null;
  readonly heights: MadeFor | null;
  /** As stored: a theme this version does not have is drawn as `atlas`. */
  readonly theme: string;
  readonly layers: LayerChoices;
  readonly areas: ReadonlyMap<string, { readonly fill: Fill }>;
  /** As stored: a set the map's data does not have is drawn as `"un"`. */
  readonly recognition: string;
  readonly disputed: ReadonlyMap<string, Placing>;
  /** Null: the program's own heights. */
  readonly heightsFrom: FetchedFrom | null;
  /** Null: the program's own data. */
  readonly detailsFrom: FetchedFrom | null;
  readonly names: ReadonlyMap<string, NameChoice>;
  readonly language: string;
}

export const DEFAULT_THEME = "atlas";
/** The set of borders a map follows when it says nothing: the United Nations'. */
export const DEFAULT_RECOGNITION = "un";
/**
 * In place of a set: every disputed area is marked as such, whoever's it is
 * (docs/adr/0078-layers-colours-and-disputed-areas.md). Not an id a set can have.
 */
export const ALL_MARKED = "marked";
export const DEFAULT_LANGUAGE = "en";
/**
 * The languages every cut has names in, and that room is kept for on the map
 * (place-names.ts): a change between them makes no new data and moves no name.
 */
export const OWN_LANGUAGES = ["nb", "nn", "en"] as const;
export const isOwnLanguage = (language: string): boolean =>
  (OWN_LANGUAGES as readonly string[]).includes(language);
/** The longest name the user can write on the map (characters). */
export const MAX_NAME = 1000;

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

function own(data: Record<string, unknown>, key: string): DataValue | undefined {
  return Object.hasOwn(data, key) ? (data[key] as DataValue) : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPair(value: unknown, limit: number): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((n) => between(n, -limit, limit))
  );
}

/** Whether a value is a projection with its centre, as views and cuts have it. */
export function isWindow(value: unknown): value is MapWindow {
  if (!isRecord(value)) return false;
  const { projection, center, turn, parallels, width, offset } = value;
  return (
    typeof projection === "string" &&
    NAME_PATTERN.test(projection) &&
    isPair(center, 180) &&
    Math.abs(center[1]) <= 90 &&
    between(turn, -360, 360) &&
    (parallels === null || isPair(parallels, 90)) &&
    typeof width === "number" &&
    width > 0 &&
    width <= MAX_WIDTH &&
    isPair(offset, MAX_WIDTH)
  );
}

/** Whether a value is a view as stored. */
export function isView(value: unknown): value is MapView {
  return (
    isRecord(value) &&
    typeof value["id"] === "string" &&
    ID_PATTERN.test(value["id"]) &&
    typeof value["auto"] === "boolean" &&
    isWindow(value)
  );
}

/** Whether a value is a way of showing a disputed area, as stored. */
export function isPlacing(value: unknown): value is Placing {
  return (
    value === "marked" ||
    value === "own" ||
    (typeof value === "string" &&
      value.startsWith("of:") &&
      DATA_ID_PATTERN.test(value.slice(3)))
  );
}

/** Whether a value names a language, as maps have them: a code of two or three letters. */
export const isLanguage = (value: unknown): value is string =>
  typeof value === "string" && LANGUAGE_PATTERN.test(value);

/** Whether a string names a set of borders: `"un"`, `"eu"`, or a country's id. */
export function isRecognition(value: unknown): value is string {
  return (
    typeof value === "string" && (NAME_PATTERN.test(value) || DATA_ID_PATTERN.test(value))
  );
}

/** Whether a value says where something was fetched from, as stored. */
export function isFetchedFrom(value: unknown): value is FetchedFrom {
  return (
    isRecord(value) &&
    typeof value["service"] === "string" &&
    NAME_PATTERN.test(value["service"]) &&
    typeof value["id"] === "string" &&
    ID_PATTERN.test(value["id"])
  );
}

function readMade(value: unknown, key: string, report: DataReport): MadeFor | null {
  if (value === undefined || value === null) return null;
  if (
    isRecord(value) &&
    typeof value["asset"] === "string" &&
    ASSET_ID_PATTERN.test(value["asset"]) &&
    typeof value["for"] === "string"
  ) {
    const { aspect, language, fetch, cell, level } = value;
    const sources = readSources(value["sources"]);
    const known = typeof aspect === "number" && Number.isFinite(aspect) && aspect > 0;
    if (!known && aspect !== undefined)
      report(`${key}.aspect`, "must be a number above 0, read as not known");
    if (language !== undefined && !isLanguage(language))
      report(`${key}.language`, "must be a language, read as not there");
    return {
      asset: value["asset"] as AssetId,
      for: value["for"],
      aspect: known ? aspect : 0,
      ...(isLanguage(language) ? { language } : {}),
      ...(value["coarse"] === true ? { coarse: true as const } : {}),
      ...(sources.length > 0 ? { sources } : {}),
      ...(typeof fetch === "string" && ID_PATTERN.test(fetch) ? { fetch } : {}),
      ...(between(cell, 1e-9, 180) ? { cell } : {}),
      ...(between(level, 0, 30) ? { level } : {}),
    };
  }
  report(key, "must be an asset and the view it is for, or null; read as null");
  return null;
}

/** How far from each other two shapes may be and be the same: what is lost in the numbers. */
const SAME_SHAPE = 1e-6;

/** Whether what was made for a map (`cut`, `relief`, `heights`) is for what it shows now. */
export function isMadeFor(
  made: MadeFor | null,
  view: Pick<MapView, "id">,
  box: { readonly w: number; readonly h: number },
): made is MadeFor {
  return (
    made !== null &&
    made.for === view.id &&
    Math.abs(made.aspect * box.w - box.h) <= SAME_SHAPE * box.h
  );
}

/** The entries of a shared map in its JSON form; none, reported, for anything else. */
function entriesOf(
  data: Record<string, unknown>,
  key: string,
  report: DataReport,
): [string, unknown][] {
  const value = own(data, key);
  if (value === undefined || value === null) return [];
  if (isRecord(value) && value["$y"] === "map" && isRecord(value["entries"]))
    return Object.entries(value["entries"]);
  report(key, "must be a shared map, read as empty");
  return [];
}

function readLayers(data: Record<string, unknown>, report: DataReport): LayerChoices {
  const layers: Record<string, Record<string, unknown>> = {};
  for (const [key, value] of entriesOf(data, "layers", report)) {
    const [layer = "", property = "", more] = key.split("/");
    if (more !== undefined || !Object.hasOwn(LAYERS, layer)) continue;
    if (!(LAYERS[layer as LayerName] as readonly string[]).includes(property)) continue;
    if (!isLayerValue(layer, property, value)) {
      report(`layers.${key}`, "does not fit the property, read as the theme's");
      continue;
    }
    (layers[layer] ??= {})[property] = property === "fill" ? readFill(value) : value;
  }
  return layers as LayerChoices;
}

function readNames(
  data: Record<string, unknown>,
  report: DataReport,
): ReadonlyMap<string, NameChoice> {
  const names = new Map<string, NameChoice>();
  for (const [key, value] of entriesOf(data, "names", report)) {
    const [id = "", property = "", more] = key.split("/");
    if (more !== undefined || !DATA_ID_PATTERN.test(id)) continue;
    let choice: NameChoice | undefined;
    if (property === "hide") {
      if (value === true) choice = { hide: true };
    } else if (property === "move") {
      if (isPair(value, 1e6)) choice = { move: [value[0], value[1]] };
    } else if (property === "text") {
      if (typeof value === "string") choice = { text: value.slice(0, MAX_NAME) };
    } else continue;
    if (choice === undefined) report(`names.${key}`, "does not fit, read as not there");
    else names.set(id, { ...names.get(id), ...choice });
  }
  return names;
}

/** Reads a map's data. Total. */
export function readMap(input: ElementData, report: DataReport): MapModel {
  const data = input as Record<string, unknown>;
  const view = own(data, "view");
  if (view !== undefined && !isView(view))
    report("view", "is not a view of the world, read as the whole of it");
  const text = (
    key: string,
    fallback: string,
    fits: (value: string) => boolean,
  ): string => {
    const value = own(data, key);
    if (value === undefined) return fallback;
    if (typeof value === "string" && fits(value)) return value;
    report(key, `must be a name, read as "${fallback}"`);
    return fallback;
  };
  const areas = new Map<string, { readonly fill: Fill }>();
  for (const [id, value] of entriesOf(data, "areas", report)) {
    const fill = isRecord(value) ? readFill(value["fill"]) : undefined;
    if (fill === undefined) report(`areas.${id}`, "has no fill, read as the theme's");
    else areas.set(id, { fill });
  }
  const disputed = new Map<string, Placing>();
  for (const [id, value] of entriesOf(data, "disputed", report)) {
    if (isPlacing(value)) disputed.set(id, value);
    else report(`disputed.${id}`, "is no way to show an area, read as not there");
  }
  const fetched = (key: "heightsFrom" | "detailsFrom"): FetchedFrom | null => {
    const from = own(data, key) ?? null;
    if (from === null || isFetchedFrom(from)) return from;
    report(key, "does not say where from, read as the program's own");
    return null;
  };
  return {
    view: isView(view) ? view : WORLD_VIEW,
    cut: readMade(own(data, "cut"), "cut", report),
    relief: readMade(own(data, "relief"), "relief", report),
    heights: readMade(own(data, "heights"), "heights", report),
    theme: text("theme", DEFAULT_THEME, (v) => NAME_PATTERN.test(v)),
    layers: readLayers(data, report),
    areas,
    recognition: text("recognition", DEFAULT_RECOGNITION, isRecognition),
    disputed,
    heightsFrom: fetched("heightsFrom"),
    detailsFrom: fetched("detailsFrom"),
    names: readNames(data, report),
    language: text("language", DEFAULT_LANGUAGE, isLanguage),
  };
}
