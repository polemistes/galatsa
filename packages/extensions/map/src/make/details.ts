// SPDX-License-Identifier: GPL-3.0-or-later

// Makes the cut of a map of a small area from vector tiles (../tiles/mvt.ts) with the
// layers of OpenMapTiles (https://openmaptiles.org/schema/): "What the data must be" in
// docs/adr/0087-drawing-fine-maps.md says how, and why so. The tiles are somebody else's
// files: what makes no sense in them is left out.

import { breather } from "../breather.ts";
import {
  CUT_VERSION,
  GRID,
  zoomOf,
  type CutItemData,
  type CutRecognition,
  type CutSource,
} from "../cut.ts";
import type { MapWindow } from "../model.ts";
import type { RoadClass } from "../theme.ts";
import { TILE_EDGE, latitudeAt, type Tile } from "../tiles/grid.ts";
import {
  readVectorTile,
  type TagValue,
  type VectorFeature,
  type VectorLayer,
} from "../tiles/mvt.ts";
import { Lines, shareArcs } from "./arcs.ts";
import { areasOf, ringsOf } from "./contour.ts";
import { CountryLines, type Countries, type CountrySource } from "./countries.ts";
import { Coverage } from "./coverage.ts";
import { SPARE_RANKS, partiesOf } from "./cut.ts";
import { TooTangled } from "./faces.ts";
import {
  joined,
  lengthOf,
  lineWithin,
  ringWithin,
  sizeOf,
  within,
  type Box,
  type Line,
} from "./plane.ts";
import { kilometresAcross, projectionOf } from "./project.ts";
import type { Position } from "./source.ts";
import { writeCut } from "./write.ts";

export interface DetailsRequest {
  readonly view: MapWindow;
  /** The height of the map divided by its width. */
  readonly aspect: number;
  /** The languages the names are kept in, without repeats. */
  readonly languages: readonly string[];
}

/** What a cut is made of. */
export interface DetailTiles {
  /** All of one level, with their files; null for one with nothing in it. */
  readonly tiles: readonly (readonly [Tile, Uint8Array | null])[];
  /** What the data is called ("osm-20261220"). */
  readonly data: string;
  readonly sources: readonly CutSource[];
  /** The land about the view and its fine outlines; null where they are not to be had. */
  readonly countries: CountrySource | null;
  /** The sets of borders its areas are placed in. */
  readonly recognitions: readonly CutRecognition[];
  /** The disputed areas in view that the map cannot have right (`disputed` in the cut's layers), with the land as `CountrySource` has it or without. */
  disputed(hasCountries: boolean): readonly CutItemData[];
  /** The seas and fjords of the program's own data, on the flat map: the tiles do not name them all. */
  readonly seas: readonly NamedArea[];
}

/** Something with a name, and the rings it lies in. */
export interface NamedArea {
  readonly item: Omit<CutItemData, "kind" | "arcs">;
  readonly rings: readonly Line[];
}

// ---------------------------------------------------------------------------
// Sizes
// ---------------------------------------------------------------------------

/** A pixel of a map 1 920 wide, in widths of the map. */
const PIXEL = 1 / 1920;
/** The cut goes on so far outside the view, as every cut does (cut.ts). */
const MARGIN = 1 / 64;
/** Areas and clearings smaller than this each way are left out. */
const LEAST = 2.5 * PIXEL;
/** Pieces of small roads and streams shorter than this are left out. */
const LEAST_LINE = 5 * PIXEL;
/** Large areas are cut in pieces this wide, which lie so far over each other. */
const PIECE = 1 / 6;
const OVER = 4 * PIXEL;
/** Woods are drawn anew round squares this wide, and those of fewer squares are left out. */
const SQUARE = 2.5 * PIXEL;
const LEAST_WOOD = 9;
/** But there are no more squares than this, on a map many times as tall as it is wide. */
const MOST_SQUARES = 1_500_000;
/** A tile's areas go on this share of its side outside it, and its own maker cut them no nearer. */
const SPARE = 1 / 128;
/** Water with less room than this to each side of its name has none. */
const LEAST_ROOM = 12 * PIXEL;
/** Ends this share of a tile's side from each other meet. */
const MEETS = 1 / 1024;

// ---------------------------------------------------------------------------
// What is what
// ---------------------------------------------------------------------------

export const DETAIL_LAYERS: ReadonlySet<string> = new Set([
  "water",
  "waterway",
  "landcover",
  "landuse",
  "transportation",
  "boundary",
  "place",
  "water_name",
]);

/** What a road is drawn as, and from which zoom it is shown. */
const ROADS: Readonly<
  Record<string, readonly [name: RoadClass | "track", rank: number]>
> = {
  motorway: ["motorway", 5],
  trunk: ["motorway", 6],
  primary: ["major-road", 8],
  secondary: ["secondary-road", 9],
  tertiary: ["road", 10.5],
  minor: ["street", 12.5],
  busway: ["street", 12.5],
  raceway: ["street", 13.5],
  service: ["street", 14.5],
  track: ["track", 14.5],
};
/** A slip road is one class below the road it leads to. */
const SLIP: Readonly<Record<string, RoadClass>> = {
  motorway: "major-road",
  "major-road": "secondary-road",
  "secondary-road": "road",
  road: "street",
};
const URBAN: ReadonlySet<string> = new Set([
  "residential",
  "suburb",
  "neighbourhood",
  "quarter",
  "commercial",
  "retail",
  "industrial",
  "railway",
]);
/** From which zoom places of a kind are shown; each a little later the less important it is. */
const PLACES: Readonly<Record<string, number>> = {
  city: 5,
  town: 9,
  village: 11,
  island: 11,
  suburb: 12,
  hamlet: 13,
  quarter: 13.5,
  neighbourhood: 14.5,
  isolated_dwelling: 15,
};
/** Those that are places of their own, and not parts of one. */
const APART: ReadonlySet<string> = new Set(["town", "village", "hamlet", "island"]);
/** The kinds of water whose names stand on it: lakes have theirs in a layer of their own. */
const OPEN_WATER: ReadonlySet<string> = new Set(["ocean", "sea", "bay", "strait"]);
/** Bays, sounds and lakes are named after the seas and fjords every map knows. */
const WATER_RANK = 9;
/** What is short is left out of these; a gap in a larger road would be seen. */
const SMALL: ReadonlySet<string | undefined> = new Set([
  "street",
  "track",
  "stream",
  "intermittent-river",
]);

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** The letters of the languages that are not written with Latin ones. */
const LETTERS: readonly (readonly [languages: readonly string[], letters: RegExp])[] = [
  [["ru", "uk", "be", "bg", "sr", "mk", "kk"], /\p{Script=Cyrillic}/u],
  [["el"], /\p{Script=Greek}/u],
  [["ar", "fa", "ur"], /\p{Script=Arabic}/u],
  [["he"], /\p{Script=Hebrew}/u],
  [["hi"], /\p{Script=Devanagari}/u],
  [["bn"], /\p{Script=Bengali}/u],
  [["ja", "zh"], /\p{Script=Han}/u],
  [["ko"], /\p{Script=Hangul}/u],
];
/** The longest name that is one (characters). */
const LONGEST_NAME = 100;

const textIn = (value: TagValue | undefined): string =>
  typeof value === "string"
    ? value
        .replace(/\p{Cc}+/gu, " ")
        .trim()
        .slice(0, LONGEST_NAME)
    : "";

/**
 * The names of a thing: in each language its own, else the one in use on the spot if it
 * is in letters that language is read in, else that in Latin letters. Null without any.
 */
export function namesOf(
  tag: VectorFeature["tag"],
  languages: readonly string[],
): string[] | null {
  const local = textIn(tag("name"));
  const latin = textIn(tag("name:latin")) || textIn(tag("name:en")) || local;
  if (latin === "") return null;
  return languages.map((language) => {
    const [code = language] = language.split("-");
    const own = textIn(tag(`name:${code === "nb" || code === "nn" ? "no" : code}`));
    if (own !== "") return own;
    const letters = LETTERS.find(([codes]) => codes.includes(code))?.[1];
    return letters?.test(local) === true ? local : latin;
  });
}

/** A country as the tiles write it: three capital letters. */
const codeIn = (value: TagValue | undefined): string | null =>
  typeof value === "string" && /^[A-Z]{3}$/.test(value) ? value : null;

// ---------------------------------------------------------------------------
// Gathering
// ---------------------------------------------------------------------------

interface LineGroup {
  readonly layer: string;
  readonly facts: Omit<CutItemData, "kind" | "arcs">;
  readonly lines: number[][];
}

interface NamedPlace {
  readonly id: string;
  readonly kind: string;
  readonly isCapital: boolean;
  rank: number;
  readonly at: readonly [x: number, y: number];
  readonly names: readonly string[];
}

/** What there is of the tiles, on the flat map: 0 to 1 across, and down from 0. */
class Gathered {
  readonly areas = new Map<string, (readonly Line[])[]>();
  readonly lines = new Map<string, LineGroup>();
  readonly places = new Map<string, NamedPlace>();
  readonly waters = new Map<string, NamedPlace>();
  readonly woods: Coverage;
  readonly square: number;
  readonly #request: DetailsRequest;
  readonly #project: (place: [number, number]) => [number, number] | null;
  readonly #most: number;
  readonly #countries: CountryLines | null;

  /** `countries` gets the shores and borders as well, as the tiles have them. */
  constructor(request: DetailsRequest, countries: CountryLines | null = null) {
    this.#request = request;
    this.#countries = countries;
    const { view, aspect } = request;
    this.#project = projectionOf(view, aspect, Infinity);
    this.#most = zoomOf(view.width) + SPARE_RANKS;
    this.square = Math.max(SQUARE, Math.sqrt(aspect / MOST_SQUARES));
    // Two squares more on each side, so that no wood ends at the edge of the map.
    this.woods = new Coverage(
      Math.ceil(1 / this.square) + 4,
      Math.ceil(aspect / this.square) + 4,
    );
  }

  /** Places in degrees, on the flat map. */
  plane(places: readonly Position[]): number[] {
    return places.flatMap((place) => this.#project([...place]) ?? []);
  }

  tile(tile: Tile, layers: readonly VectorLayer[]): void {
    const { z, x, y } = tile;
    const count = 2 ** z;
    for (const { name, extent, features } of layers) {
      const plane = (points: Line): number[] => {
        const out: number[] = [];
        for (let i = 0; i < points.length; i += 2) {
          const longitude = ((x + points[i]! / extent) / count) * 360 - 180;
          const down = (y + points[i + 1]! / extent) / count;
          const at = this.#project([longitude, latitudeAt(down)]);
          if (at !== null) out.push(at[0], at[1]);
        }
        return out;
      };
      this.#layer(tile, name, extent, features, plane);
    }
  }

  #layer(
    tile: Tile,
    name: string,
    extent: number,
    features: readonly VectorFeature[],
    plane: (points: Line) => number[],
  ): void {
    const square: Box = [0, 0, extent, extent];
    const spare = extent * SPARE;
    // A little over the tile's edge, so that nothing shows between two; but inside the
    // edge the tile's own maker cut at, where rings run back over themselves.
    const wide: Box = [-spare, -spare, extent + spare, extent + spare];
    const area = (layer: string, rings: readonly Line[]): void => {
      const list = this.areas.get(layer);
      const found = within(rings, wide).map(plane);
      if (list === undefined) this.areas.set(layer, [found]);
      else list.push(found);
    };
    const line = (
      layer: string,
      facts: LineGroup["facts"],
      parts: readonly Line[],
      key = "",
    ): void => {
      if ((facts.rank ?? 0) > this.#most) return;
      const word = [layer, facts.class, facts.rank, key].join(" ");
      let group = this.lines.get(word);
      if (group === undefined)
        this.lines.set(word, (group = { layer, facts, lines: [] }));
      for (const part of parts) group.lines.push(plane(part));
    };
    /** The rest of a line outside the square is in the tile beside. */
    const inside = (feature: VectorFeature): number[][] =>
      feature.parts().flatMap((part) => lineWithin(part, square));

    for (const feature of features) {
      const { type } = feature;
      const tag = (key: string): TagValue | undefined => feature.tag(key);
      const kind = String(tag("class") ?? "");
      if (name === "water" && type === "area") {
        if (kind === "swimming_pool") continue;
        const rings = feature.parts();
        const isSea = kind === "ocean";
        area(isSea ? "ocean" : "lakes", rings);
        if (isSea) this.#countries?.sea(tile, extent, within(rings, square));
        // The line along the shore, to be followed (docs/adr/0085): in the square only,
        // where no edge of the area is one that a tile was cut at.
        const shore = rings.flatMap((ring) => ringWithin(ring, square));
        line("shores", { class: isSea ? "coast" : "lake" }, shore);
      } else if (name === "waterway" && type === "line") {
        const isRiver = kind === "river" || kind === "canal";
        const names = isRiver ? namesOf(tag, this.#request.languages) : null;
        line(
          "rivers",
          {
            class:
              tag("intermittent") === 1
                ? "intermittent-river"
                : isRiver
                  ? "river"
                  : "stream",
            rank: isRiver ? 6 : 13,
            ...(names === null ? {} : { id: `w:r-${hashOf(names[0]!)}`, names }),
          },
          inside(feature),
          names?.[0],
        );
      } else if (name === "landcover" && type === "area") {
        if (kind === "ice") area("ice", feature.parts());
        if (kind === "wood")
          for (const ring of within(feature.parts(), square)) {
            const at = plane(ring).map((value) => value / this.square + 2);
            if (at.length >= 6) this.woods.add(at, 1);
          }
      } else if (name === "landuse" && type === "area") {
        if (URBAN.has(kind)) area("urban", feature.parts());
      } else if (name === "transportation" && type === "line") {
        const road = Object.hasOwn(ROADS, kind) ? ROADS[kind] : undefined;
        if (road !== undefined)
          line(
            "roads",
            {
              class: tag("ramp") === 1 ? (SLIP[road[0]] ?? road[0]) : road[0],
              rank: road[1],
            },
            inside(feature),
          );
        else if (kind === "ferry")
          line("ferries", { class: "ferry", rank: 9 }, inside(feature));
        else if ((kind === "rail" || kind === "transit") && tag("service") === undefined)
          line("rail", { rank: 9 }, inside(feature));
      } else if (name === "boundary" && type === "line") {
        const level = tag("admin_level");
        if (typeof level !== "number" || level > 4) continue;
        const parts = inside(feature);
        const isAtSea = tag("maritime") === 1;
        const isDisputed = tag("disputed") === 1;
        if (level <= 2) {
          const [left, right] = [codeIn(tag("adm0_l")), codeIn(tag("adm0_r"))];
          for (const part of parts)
            this.#countries?.border(tile, extent, part, {
              left,
              right,
              isAtSea,
              isDisputed,
            });
        } else for (const part of parts) this.#countries?.province(tile, extent, part);
        if (isAtSea) continue;
        if (level <= 2)
          line("borders", { class: isDisputed ? "unsettled" : "border" }, parts);
        else line("provinces", {}, parts);
      } else if (name === "place" && type === "point")
        this.#place(feature, kind, extent, plane);
      else if (name === "water_name") this.#water(feature, kind, extent, plane);
    }
  }

  #place(
    feature: VectorFeature,
    kind: string,
    extent: number,
    plane: (points: Line) => number[],
  ): void {
    const from = Object.hasOwn(PLACES, kind) ? PLACES[kind]! : undefined;
    if (from === undefined) return;
    const order = feature.tag("rank");
    const rank =
      from + (typeof order === "number" ? Math.max(0, Math.min(40, order)) : 20) / 20;
    this.#name(this.places, "p", feature, kind, rank, extent, plane);
  }

  #water(
    feature: VectorFeature,
    kind: string,
    extent: number,
    plane: (points: Line) => number[],
  ): void {
    this.#name(this.waters, "w", feature, kind, 0, extent, plane);
  }

  /** Keeps something that has a name and a place; the first of those with the same number. */
  #name(
    list: Map<string, NamedPlace>,
    letter: string,
    feature: VectorFeature,
    kind: string,
    rank: number,
    extent: number,
    plane: (points: Line) => number[],
  ): void {
    const [part] = feature.parts();
    if (part === undefined) return;
    // The name of a long lake goes along a line: it is about the middle of it.
    const middle = 2 * Math.floor(part.length / 4);
    const [px, py] = [part[middle]!, part[middle + 1]!];
    // Tiles have the places a little outside them too.
    if (px < 0 || py < 0 || px >= extent || py >= extent) return;
    const names = namesOf((key) => feature.tag(key), this.#request.languages);
    const [x, y] = plane([px, py]);
    if (names === null || x === undefined || y === undefined) return;
    if (x < 0 || y < 0 || x > 1 || y > this.#request.aspect) return;
    const id = `${letter}:o${feature.id ?? hashOf(`${names[0]} ${kind} ${x.toFixed(4)} ${y.toFixed(4)}`)}`;
    if (list.has(id)) return;
    const isCapital = feature.tag("capital") === 2;
    list.set(id, { id, kind, rank, at: [x, y], names, isCapital });
  }
}

/** A number for a word, the same every time. */
function hashOf(word: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < word.length; i++)
    hash = Math.imul(hash ^ word.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(36);
}

// ---------------------------------------------------------------------------
// Which places are shown
// ---------------------------------------------------------------------------

/** How many squares there are across the map that each show a place, if there is one in them. */
const PLACES_ACROSS = 6;
/** What a map shows unless the user says otherwise, beside its zoom (`ranks.places` in ../theme.ts). */
const SHOWN = -0.5;

/**
 * Where a part of the map has no place large enough to be shown, the largest there is
 * comes to be: a valley with nothing but villages is not without names. Any smaller ones
 * stay as they are.
 */
export function fillGaps(
  places: Iterable<Pick<NamedPlace, "at" | "kind" | "isCapital"> & { rank: number }>,
  zoom: number,
): void {
  const least = Math.floor(10 * (zoom + SHOWN)) / 10;
  const largest = new Map<string, { rank: number; readonly kind: string }>();
  for (const place of places) {
    const square = place.at.map((v) => Math.floor(v * PLACES_ACROSS)).join(" ");
    const known = largest.get(square);
    if (place.rank > least && !APART.has(place.kind)) continue;
    if (known === undefined || place.rank < known.rank) largest.set(square, place);
  }
  for (const place of largest.values()) place.rank = Math.min(place.rank, least);
}

// ---------------------------------------------------------------------------
// How much room there is on water
// ---------------------------------------------------------------------------

/** How many squares across the room for the names of waters is measured in. */
const ROOM_SQUARES = 320;

/** How far each square of a grid of `wide` columns is from the nearest that is not wet, in squares. */
function farIn(wet: Float32Array, wide: number): Float32Array {
  const tall = wet.length / wide;
  const far = wet.map((share) => (share >= 0.5 ? Infinity : 0));
  // Down and then up again, each square from those beside it that are done.
  for (const step of [1, -1] as const)
    for (let n = 0; n < far.length; n++) {
      const at = step === 1 ? n : far.length - 1 - n;
      const x = at % wide;
      const y = (at - x) / wide;
      let least = far[at]!;
      for (const [dx, dy, more] of [
        [-step, 0, 1],
        [0, -step, 1],
        [-step, -step, Math.SQRT2],
        [step, -step, Math.SQRT2],
      ] as const) {
        const [ox, oy] = [x + dx, y + dy];
        if (ox >= 0 && oy >= 0 && ox < wide && oy < tall)
          least = Math.min(least, far[oy * wide + ox]! + more);
      }
      far[at] = least;
    }
  return far;
}

/** Where there is room for a name on water, in widths of the map. */
export class Room {
  readonly #tall: number;
  readonly #water: Float32Array;
  readonly #far: Float32Array;

  constructor(areas: readonly (readonly Line[])[], aspect: number) {
    this.#tall = Math.max(
      1,
      Math.min(4 * ROOM_SQUARES, Math.ceil(aspect * ROOM_SQUARES)),
    );
    this.#water = this.#covered(areas.flat());
    this.#far = farIn(this.#water, ROOM_SQUARES);
  }

  #covered(rings: readonly Line[]): Float32Array {
    const cover = new Coverage(ROOM_SQUARES, this.#tall);
    for (const ring of rings) if (ring.length >= 6) cover.add(ring, ROOM_SQUARES);
    return cover.done();
  }

  /** How far it is to the shore, or to the edge of the map. */
  #to(far: Float32Array, square: number, x: number, y: number): number {
    const edge = Math.min(x, 1 - x, y, this.#tall / ROOM_SQUARES - y);
    return Math.max(0, Math.min((far[square] ?? 0) / ROOM_SQUARES, edge));
  }

  at(x: number, y: number): number {
    const [column, row] = [Math.floor(x * ROOM_SQUARES), Math.floor(y * ROOM_SQUARES)];
    return this.#to(this.#far, row * ROOM_SQUARES + column, x, y);
  }

  /** The place on the water of an area that is farthest from the end of either; null where there is none. */
  most(
    rings: readonly Line[],
  ): { readonly at: readonly [x: number, y: number]; readonly room: number } | null {
    const inside = this.#covered(rings);
    const far = farIn(
      inside.map((share, i) => Math.min(share, this.#water[i]!)),
      ROOM_SQUARES,
    );
    let best: { at: readonly [number, number]; room: number } | null = null;
    for (let i = 0; i < far.length; i++) {
      if (far[i] === 0) continue;
      const x = ((i % ROOM_SQUARES) + 0.5) / ROOM_SQUARES;
      const y = (Math.floor(i / ROOM_SQUARES) + 0.5) / ROOM_SQUARES;
      const room = this.#to(far, i, x, y);
      if (room > (best?.room ?? 0)) best = { at: [x, y], room };
    }
    return best;
  }
}

// ---------------------------------------------------------------------------
// The cut
// ---------------------------------------------------------------------------

/** The areas of a layer of some tiles, on the flat map: for how much of each pixel is sea. */
export async function areasOn(
  { view, aspect }: Pick<DetailsRequest, "view" | "aspect">,
  { tiles }: Pick<DetailTiles, "tiles">,
  layer: "ocean" | "lakes",
): Promise<readonly (readonly Line[])[]> {
  const found = new Gathered({ view, aspect, languages: [] });
  const pause = breather();
  for (const [tile, file] of tiles) {
    if (file !== null) found.tile(tile, readVectorTile(file, new Set(["water"])) ?? []);
    await pause();
  }
  return found.areas.get(layer) ?? [];
}

const round = (value: number): number => Math.round(10 * value) / 10;

/** Makes the bytes of a view's cut. Gives way now and then, and gives up there when `signal` says so. */
export async function makeDetails(
  request: DetailsRequest,
  from: DetailTiles,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const { view, aspect, languages } = request;
  const pause = breather();
  const breathe = async (): Promise<void> => {
    const turn = pause();
    if (turn === undefined) return;
    await turn;
    signal?.throwIfAborted();
  };
  const window: Box = [-MARGIN, -MARGIN, 1 + MARGIN, aspect + MARGIN];
  const borders =
    from.countries === null ? null : new CountryLines(from.tiles.map(([tile]) => tile));
  const found = new Gathered(request, borders);
  for (const [tile, file] of from.tiles) {
    if (file !== null) found.tile(tile, readVectorTile(file, DETAIL_LAYERS) ?? []);
    await breathe();
  }
  const countries = borders === null ? null : countriesOf(borders, from.countries!);
  await breathe();

  const lines = new Lines();
  const add = (points: Line, isRing: boolean): number[] => {
    for (let i = 0; i < points.length; i += 2)
      lines.add(Math.round(points[i]! * GRID), Math.round(points[i + 1]! * GRID));
    const line = lines.end(isRing);
    return line === null ? [] : [line];
  };
  const layers = new Map<string, CutItemData[]>();
  /** Countries that are not in view. */
  const away: CutItemData[] = [];
  /** The items with lines, whose arcs are known at the end. */
  const drawn: {
    readonly layer: string;
    readonly item: CutItemData;
    readonly lines: readonly number[];
  }[] = [];
  const keep = (layer: string, item: CutItemData, own: readonly number[]): void => {
    if (own.length > 0) drawn.push({ layer, item, lines: own });
  };

  if (countries === null) {
    // The land is all of the map, and the sea lies over it.
    const [x0, y0, x1, y1] = window;
    keep("land", { kind: "area" }, add([x0, y0, x1, y0, x1, y1, x0, y1], true));
  } else {
    found.lines.forEach(({ layer }, word) => {
      if (layer === "borders") found.lines.delete(word);
    });
    for (const [item, rings] of landOf(countries, from.countries!)) {
      const own = within(
        rings.map((ring) => found.plane(ring)),
        window,
      ).filter((ring) => Math.abs(sizeOf(ring)) >= LEAST * LEAST);
      const drawn = own.flatMap((ring) => add(ring, true));
      if (drawn.length > 0) keep("land", item, drawn);
      else away.push(item);
      await breathe();
    }
    for (const { between, isDisputed, line } of countries.borders)
      keep(
        "borders",
        {
          kind: "line",
          class: isDisputed ? "unsettled" : "border",
          ...(between[0] === null && between[1] === null ? {} : { between }),
        },
        lineWithin(found.plane(line), window).flatMap((piece) => add(piece, false)),
      );
  }

  const rows = Math.ceil(aspect / PIECE);
  const inPieces = async (layer: string, rings: readonly Line[]): Promise<void> => {
    let [west, north, east, south] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ring of rings)
      for (let i = 0; i < ring.length; i += 2) {
        west = Math.min(west, ring[i]!);
        east = Math.max(east, ring[i]!);
        north = Math.min(north, ring[i + 1]!);
        south = Math.max(south, ring[i + 1]!);
      }
    const cell = (value: number, count: number): number =>
      Math.max(0, Math.min(count - 1, Math.floor(value / PIECE)));
    const columns = Math.ceil(1 / PIECE);
    // One more each way: they lie over each other.
    for (let row = cell(north - OVER, rows); row <= cell(south + OVER, rows); row++)
      for (
        let column = cell(west - OVER, columns);
        column <= cell(east + OVER, columns);
        column++
      ) {
        const piece: Box = [
          column === 0 ? window[0] : column * PIECE - OVER,
          row === 0 ? window[1] : row * PIECE - OVER,
          column === columns - 1 ? window[2] : (column + 1) * PIECE + OVER,
          row === rows - 1 ? window[3] : (row + 1) * PIECE + OVER,
        ];
        const here = within(rings, piece);
        keep(
          layer,
          { kind: "area" },
          here.flatMap((ring) => add(ring, true)),
        );
        await breathe();
      }
  };
  for (const [layer, areas] of found.areas)
    for (const rings of areas) {
      const kept = within(rings, window).filter(
        (ring) => Math.abs(sizeOf(ring)) >= LEAST * LEAST,
      );
      if (kept.some((ring) => sizeOf(ring) > 0)) await inPieces(layer, kept);
    }
  for (const rings of woodsOf(found)) await inPieces("forest", rings);

  // Two tiles can put the place where a line goes over their edge a step apart.
  const side =
    ((2 * Math.PI) / 2 ** (from.tiles[0]?.[0].z ?? 0) / view.width) *
    Math.cos((Math.min(Math.abs(view.center[1]), TILE_EDGE) * Math.PI) / 180);
  for (const { layer, facts, lines: apart } of found.lines.values()) {
    const all = joined(
      apart.filter((line) => line.length >= 4),
      MEETS * side,
    );
    await breathe();
    const own: number[] = [];
    for (const line of all) {
      const isShort =
        layer === "shores"
          ? boxOf(line) < LEAST
          : SMALL.has(facts.class) && lengthOf(line) < LEAST_LINE;
      if (isShort) continue;
      const pieces = lineWithin(line, window).flatMap((piece) => add(piece, false));
      // A river with a name is one thing, all of it.
      if (facts.names !== undefined) own.push(...pieces);
      else keep(layer, { kind: "line", ...facts }, pieces);
    }
    keep(layer, { kind: "line", ...facts }, own);
    await breathe();
  }

  const at = ([x, y]: readonly [number, number]): readonly [number, number] => [
    Math.round(x * GRID),
    Math.round(y * GRID),
  ];
  const places = [...found.places.values()];
  fillGaps(places, zoomOf(view.width));
  const most = zoomOf(view.width) + SPARE_RANKS;
  layers.set(
    "places",
    places
      .filter(({ rank }) => rank <= most)
      .sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1))
      .map(({ id, kind, isCapital, rank, at: place, names }) => ({
        id,
        kind: "point",
        class: isCapital ? "capital" : kind,
        rank: round(rank),
        at: at(place),
        names,
      })),
  );
  const rooms = {
    seas: new Room(found.areas.get("ocean") ?? [], aspect),
    lakes: new Room(found.areas.get("lakes") ?? [], aspect),
  };
  const waters = { seas: [] as CutItemData[], lakes: [] as CutItemData[] };
  for (const { id, kind, at: place, names } of found.waters.values()) {
    const layer = OPEN_WATER.has(kind) ? "seas" : kind === "lake" ? "lakes" : null;
    if (layer === null) continue;
    const room = rooms[layer].at(...place);
    // The name of a sound between two rocks would be all over them.
    if (room < LEAST_ROOM) continue;
    waters[layer].push({
      id,
      kind: "point",
      rank: WATER_RANK,
      at: at(place),
      room: Math.round(room * GRID),
      names,
    });
  }
  await breathe();
  const named = new Set(waters.seas.map(({ names }) => names?.[0]));
  for (const { item, rings } of from.seas) {
    if (named.has(item.names?.[0])) continue;
    const spot = rooms.seas.most(rings);
    if (spot === null || spot.room < LEAST_ROOM) continue;
    const room = Math.round(spot.room * GRID);
    waters.seas.push({ ...item, kind: "point", at: at(spot.at), room });
  }
  for (const [layer, items] of Object.entries(waters))
    if (items.length > 0) layers.set(layer, items);
  const disputed = from.disputed(countries !== null);
  if (disputed.length > 0) layers.set("disputed", [...disputed]);
  await breathe();

  const { arcs, refs } = shareArcs(lines);
  for (const { layer, item, lines: own } of drawn) {
    const list = layers.get(layer) ?? [];
    layers.set(layer, list);
    list.push({ ...item, arcs: own.map((line) => refs[line]!) });
  }
  // The countries that an area here can be shown as part of, though none of them is in view.
  const land = layers.get("land") ?? [];
  const inView = new Set(land.map(({ id }) => id));
  const wanted = new Set([...land, ...disputed].flatMap((item) => [...partiesOf(item)]));
  const others = away.filter(
    ({ id }) => id !== undefined && wanted.has(id) && !inView.has(id),
  );
  if (others.length > 0)
    layers.set("land", [...land, ...others.map((item) => ({ ...item, arcs: [] }))]);
  const kilometres = kilometresAcross(view, aspect);
  const { projection, center, turn, parallels, width, offset } = view;
  return writeCut(
    {
      v: CUT_VERSION,
      data: from.data,
      sources: from.sources,
      projection: { projection, center, turn, parallels, width, offset },
      aspect,
      ...(kilometres === null ? {} : { kilometres }),
      languages,
      recognitions: from.recognitions,
      layers: Object.fromEntries(layers),
    },
    arcs,
  );
}

/** The countries on a map; null where its borders are more than can be told apart. */
function countriesOf(borders: CountryLines, source: CountrySource): Countries | null {
  try {
    return borders.solve(source);
  } catch (error) {
    if (!(error instanceof TooTangled)) throw error;
    console.warn(error.message);
    return null;
  }
}

/** What a cut says of each piece of land, with its rings; without any for a country that is elsewhere. */
function* landOf(
  { land }: Countries,
  source: CountrySource,
): Generator<readonly [CutItemData, readonly (readonly Position[])[]]> {
  const here = new Map(land.map(({ id, rings }) => [id, rings]));
  for (const item of source.land) {
    const { geometry: _, hasLandBorder: _on, rank: _rank, ...facts } = item;
    if (item.id !== undefined)
      yield [{ ...facts, kind: "area" }, here.get(item.id) ?? []];
  }
  // Nobody can tell whose this is.
  const rest = here.get(null);
  if (rest !== undefined) yield [{ kind: "area" }, rest];
}

/** The longer side of the rectangle round a line. */
function boxOf(line: Line): number {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < line.length; i += 2) {
    x0 = Math.min(x0, line[i]!);
    x1 = Math.max(x1, line[i]!);
    y0 = Math.min(y0, line[i + 1]!);
    y1 = Math.max(y1, line[i + 1]!);
  }
  return Math.max(x1 - x0, y1 - y0);
}

/**
 * The woods drawn anew, round where half of each square or more is wood, evened out over
 * the squares beside it: whole over the edges of tiles, and without the lines between two
 * woods that touch.
 */
function* woodsOf({ woods, square }: Gathered): Generator<readonly Line[]> {
  const { width: columns } = woods;
  const evened = (from: Float32Array, step: number): Float32Array =>
    from.map(
      (value, i) =>
        ((from[i - step] ?? value) + 2 * value + (from[i + step] ?? value)) / 4,
    );
  const share = evened(evened(woods.done(), 1), columns);
  for (const { outer, holes } of areasOf(ringsOf(share, columns, 0.5, LEAST_WOOD)))
    yield [outer, ...holes].map((ring) =>
      ring.map((value) => (value + 0.5 - 2) * square),
    );
}
