// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// A map's own piece of the map data, its cut: the layers inside its view,
// projected, in a file of its own (an asset, CUT_MEDIA_TYPE). This is part of
// the file format (docs/adr/0073-the-map-element.md):
//
//   bytes 0-3   "GMC1"
//   the rest    raw deflate of: the header's length (32 bits, little endian),
//               the header (JSON, UTF-8) and the arcs
//
// The arcs are whole numbers of seven bits a byte, the lowest first, the top
// bit set on all but the last: how many arcs there are; for each arc how many
// points it has, then each point's step from the one before (the first from
// 0, 0), x and y, folded so that the sign is the lowest bit (0, -1, 1, -2 ...).
// Then one byte a point, in the same order: how much the point matters
// (`weightOf`).
//
// The reader is total: bytes that are not a cut give null, never an error. An
// item it cannot use is left out; an arc that is not there makes the whole cut
// unreadable, since then the arcs are not those the header was written for.

import type { AssetDecoder } from "@galatsa/extension-api";
import { breather } from "./breather.ts";
import {
  isWindow,
  isPlacing,
  readSources,
  type DataSource,
  type MapWindow,
  type Placing,
} from "./model.ts";

export const CUT_MAGIC = "GMC1";
export const CUT_VERSION = 1;

/** Steps across the map's width in a cut. */
export const GRID = 2 ** 20;

/**
 * A cut may be of any size. But one that unpacks to more than a hundred times
 * its packed size (and more than a megabyte, so that a small one is always
 * read) is not a map: it was made to fill the memory. The cuts the program
 * makes unpack to 1.5 to 4 times theirs, and the part that packs best, the
 * header, to 8 times (docs/adr/0073-the-map-element.md).
 */
const MOST_PACKED = 100;
const SMALL = 2 ** 20;
/** Packed bytes unpacked at a time: at the very most 16 MB of bytes, deflate's 1 032 for each. */
const PIECE = 2 ** 14;

/** The weight of a point that is never left out: the ends of an arc. */
export const FIXED = 255;
/** The level (`Arcs.at`) at which an arc is nothing but its ends. */
export const ENDS_ONLY = FIXED - 1;

/**
 * How much a point matters, in one byte, from the area it spans with its
 * neighbours (squares of the grid's steps): 0 for less than one, else one more
 * than the whole part of its base-2 logarithm.
 */
export function weightOf(area: number): number {
  return area >= 1 ? Math.min(FIXED - 1, 1 + Math.floor(Math.log2(area))) : 0;
}

/** How wide the map is taken to be in pixels to tell how much it has room for: full HD. */
const USUAL_WIDTH = 1920;

/**
 * The scale of a map `width` radii of the globe wide, as the zoom of a web map
 * (256 pixels round the world at 0, twice as many at each): what the ranks of
 * the map data are in.
 */
export function zoomOf(width: number): number {
  return Math.log2(((USUAL_WIDTH / 256) * 2 * Math.PI) / width);
}

/**
 * From this scale on (a map about 290 km wide) a map shows a small area: a region, a
 * valley, a town.
 */
export const NEAR = 10;

/** Whether a view shows one: with room for more than the program's own data has (docs/adr/0089-details-for-a-map.md). */
export const isSmallArea = ({ width }: { readonly width: number }): boolean =>
  zoomOf(width) >= NEAR;

/** An arc as a ring or a line uses it: `n` as it runs, `~n` backwards. */
export type ArcRef = number;

/** Where a cut's data comes from. */
export type CutSource = DataSource;

/** A set of borders, after who recognizes them. */
export interface CutRecognition {
  readonly id: string;
  /** In the order of the cut's `languages`; "" where there is none. */
  readonly names: readonly string[];
}

/** An item of a layer, as the header has it. */
export interface CutItemData {
  /** The map data's lasting id, where the item has one. */
  readonly id?: string;
  readonly kind: "area" | "line" | "point";
  /** What sort of thing it is within its layer ("capital", "ceasefire"). */
  readonly class?: string;
  /** The zoom of a web map from which it is shown: the lower, the more important. Missing: 0. */
  readonly rank?: number;
  /**
   * An area's rings, outer ones and holes the opposite way round, or a line's
   * pieces: each a list of arcs. Empty for an area that only a placement
   * refers to, and that is not in view.
   */
  readonly arcs?: readonly (readonly ArcRef[])[];
  /** A point's place, in the grid's steps. */
  readonly at?: readonly [x: number, y: number];
  /**
   * A point that stands for an area whose shape is not in the cut (a sea):
   * the radius of the largest circle about it that is inside the area, in the
   * grid's steps.
   */
  readonly room?: number;
  /** In the order of the cut's `languages`; "" where there is none. */
  readonly names?: readonly string[];
  /** On a border, the ids of the two areas it lies between; null is the sea. */
  readonly between?: readonly [string | null, string | null];
  /** The country or disputed area it lies in. */
  readonly in?: string;
  /** A small number no two neighbouring countries share, for a colour each. */
  readonly tint?: number;
  /**
   * For an area that is disputed or belongs to a state far away: how each set
   * of borders has it, by the set's id. Always there for `"un"`; a set
   * without a value has the same.
   */
  readonly placements?: { readonly [recognition: string]: Placing };
  /** The country it is when it stands alone; missing: itself. */
  readonly country?: string;
  /** Who holds it and who claims it: countries' ids, or `"self"`. */
  readonly controlledBy?: readonly string[];
  readonly claimedBy?: readonly string[];
}

/** The header of a cut. */
export interface CutHeader {
  readonly v: typeof CUT_VERSION;
  /** The name of the data set it was made from. */
  readonly data: string;
  readonly sources: readonly CutSource[];
  /** The view as it was when the cut was made. */
  readonly projection: MapWindow;
  /** The height of the view divided by its width. */
  readonly aspect: number;
  /**
   * How many kilometres the whole width of the map would be at the largest and at
   * the smallest scale there is anywhere on it: no projection has the same scale all
   * over (../make/project.ts). Missing where it goes past the edge of the world.
   */
  readonly kilometres?: readonly [least: number, most: number];
  /** The languages the names are in. */
  readonly languages: readonly string[];
  /** The sets of borders its areas are placed in, the default one first. */
  readonly recognitions: readonly CutRecognition[];
  readonly layers: { readonly [layer: string]: readonly CutItemData[] };
}

/** The bounds of something in the grid's steps: west, north, east, south. */
export type GridBox = readonly [x0: number, y0: number, x1: number, y1: number];

/** An item as it is drawn from. */
export interface CutItem extends CutItemData {
  readonly rank: number;
  /** Its rings or pieces, each with its bounds. */
  readonly parts: readonly CutPart[];
  /** Of all its parts, or its point; null for an area that is not in view. */
  readonly box: GridBox | null;
}

export interface CutPart {
  readonly arcs: readonly ArcRef[];
  readonly box: GridBox;
}

export interface MapCut extends Omit<CutHeader, "layers"> {
  readonly layers: ReadonlyMap<string, readonly CutItem[]>;
  readonly arcs: Arcs;
  /** About how much memory it takes. */
  readonly bytes: number;
}

/**
 * An item's name in a language: its own there, else in the other Norwegian for
 * Norwegian, else in English, else the first it has; "" where it has none.
 */
export function nameIn(
  names: readonly string[] | undefined,
  languages: readonly string[],
  language: string,
): string {
  const norwegian = language === "nn" ? ["nb"] : language === "nb" ? ["nn"] : [];
  for (const wanted of [language, ...norwegian, "en"]) {
    const name = names?.[languages.indexOf(wanted)];
    if (name) return name;
  }
  return names?.find((name) => name !== "") ?? "";
}

// ---------------------------------------------------------------------------
// Arcs
// ---------------------------------------------------------------------------

/** One level of detail: each arc without the points that matter too little. */
interface Level {
  /** Where each arc starts in `points`, or -1 before it was asked for. */
  readonly start: Int32Array;
  readonly count: Int32Array;
  points: Int32Array;
  used: number;
}

/** The arcs of a cut, in the grid's steps, at the levels of detail they are drawn in. */
export class Arcs {
  /** x and y of every point, arc after arc. */
  readonly #points: Int32Array;
  readonly #weights: Uint8Array;
  /** The place of each arc's first point, and of the end of the last. */
  readonly #start: Uint32Array;
  readonly #levels = new Map<number, Level>();
  /** The bounds of each arc: west, north, east and south, arc after arc. */
  readonly boxes: Int32Array;

  constructor(points: Int32Array, weights: Uint8Array, start: Uint32Array) {
    this.#points = points;
    this.#weights = weights;
    this.#start = start;
    this.boxes = new Int32Array(4 * this.length);
    for (let arc = 0; arc < this.length; arc++) {
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = start[arc]!; i < start[arc + 1]!; i++) {
        const x = points[2 * i]!;
        const y = points[2 * i + 1]!;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      this.boxes.set([x0, y0, x1, y1], 4 * arc);
    }
  }

  get length(): number {
    return this.#start.length - 1;
  }

  /** How many points all arcs have. */
  get size(): number {
    return this.#weights.length;
  }

  /** The bounds of some arcs together. */
  bounds(refs: readonly ArcRef[]): GridBox {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ref of refs) {
      const at = 4 * (ref < 0 ? ~ref : ref);
      x0 = Math.min(x0, this.boxes[at]!);
      y0 = Math.min(y0, this.boxes[at + 1]!);
      x1 = Math.max(x1, this.boxes[at + 2]!);
      y1 = Math.max(y1, this.boxes[at + 3]!);
    }
    return [x0, y0, x1, y1];
  }

  /**
   * Which way round a ring runs: more than 0 for an outer one (clockwise as it
   * is seen), less for a hole.
   */
  turn(refs: readonly ArcRef[]): number {
    let sum = 0;
    for (const ref of refs) {
      const arc = ref < 0 ? ~ref : ref;
      let along = 0;
      const end = 2 * (this.#start[arc + 1]! - 1);
      for (let i = 2 * this.#start[arc]!; i < end; i += 2)
        along +=
          this.#points[i]! * this.#points[i + 3]! -
          this.#points[i + 2]! * this.#points[i + 1]!;
      sum += ref < 0 ? -along : along;
    }
    return sum;
  }

  /**
   * An arc without the points that span less than 2^`level` squares of the
   * grid's steps with their neighbours: with a pixel's area for that, those
   * that matter less than a pixel. Two areas that share an arc leave out the
   * same points. At -1 every point is there. The numbers x and y are at
   * `points[2 * i]`, for `i` from `start` on; they are good until the next call.
   */
  at(level: number, arc: number): { points: Int32Array; start: number; count: number } {
    let kept = this.#levels.get(level);
    if (kept === undefined) {
      kept = {
        start: new Int32Array(this.length).fill(-1),
        count: new Int32Array(this.length),
        points: new Int32Array(1024),
        used: 0,
      };
      this.#levels.set(level, kept);
    }
    if (kept.start[arc]! < 0) this.#thin(kept, level, arc);
    return { points: kept.points, start: kept.start[arc]!, count: kept.count[arc]! };
  }

  #thin(kept: Level, level: number, arc: number): void {
    const from = this.#start[arc]!;
    const end = this.#start[arc + 1]!;
    if (2 * (kept.used + end - from) > kept.points.length) {
      const larger = new Int32Array(
        Math.max(2 * kept.points.length, 2 * (kept.used + end - from)),
      );
      larger.set(kept.points);
      kept.points = larger;
    }
    kept.start[arc] = kept.used;
    for (let i = from; i < end; i++)
      if (this.#weights[i]! > level || i === from || i === end - 1) {
        kept.points[2 * kept.used] = this.#points[2 * i]!;
        kept.points[2 * kept.used + 1] = this.#points[2 * i + 1]!;
        kept.used++;
      }
    kept.count[arc] = kept.used - kept.start[arc]!;
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** Folds a whole number so that small ones of either sign stay small. */
export const fold = (value: number): number => (value < 0 ? -2 * value - 1 : 2 * value);
const unfold = (value: number): number =>
  value % 2 === 0 ? value / 2 : -(value + 1) / 2;

/**
 * The bytes unpacked; null when they are far too many for what they were packed
 * in, and an error when they are damaged. They are given in small pieces: what
 * one piece unpacks to is there before it can be stopped.
 */
async function inflate(packed: Uint8Array): Promise<Uint8Array | null> {
  const most = SMALL + MOST_PACKED * packed.length;
  let given = 0;
  const reader = new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      pull(controller) {
        if (given >= packed.length) controller.close();
        // A copy: the stream wants a buffer that is not shared.
        else controller.enqueue(packed.slice(given, (given += PIECE)));
      },
    },
    { highWaterMark: 0 },
  )
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    length += value.length;
    if (length > most) {
      // Not waited for: there is nothing more to know.
      reader.cancel().catch(() => {});
      return null;
    }
  }
  const plain = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    plain.set(part, at);
    at += part.length;
  }
  return plain;
}

/** Reads the arcs at the end of an unpacked cut; null when they do not fit together. */
async function readArcs(
  bytes: Uint8Array,
  pause: () => Promise<void> | undefined,
): Promise<Arcs | null> {
  let at = 0;
  /** The next number; -1 past the end or for one too large. */
  const next = (): number => {
    let value = 0;
    let scale = 1;
    for (;;) {
      const byte = bytes[at];
      if (byte === undefined || scale > 2 ** 28) return -1;
      at++;
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      scale *= 128;
    }
  };
  const count = next();
  // An arc has two points or more, of three bytes each, and its length.
  if (count < 0 || 7 * count > bytes.length) return null;
  const start = new Uint32Array(count + 1);
  let points = new Int32Array(Math.max(16, Math.floor(bytes.length / 2)));
  let used = 0;
  for (let arc = 0; arc < count; arc++) {
    const length = next();
    if (length < 2 || 3 * length > bytes.length - at) return null;
    if (2 * (used + length) > points.length) {
      const larger = new Int32Array(2 * Math.max(points.length, used + length));
      larger.set(points);
      points = larger;
    }
    let x = 0;
    let y = 0;
    for (let i = 0; i < length; i++) {
      const dx = next();
      const dy = next();
      if (dx < 0 || dy < 0) return null;
      x += unfold(dx);
      y += unfold(dy);
      if (Math.abs(x) >= 2 ** 30 || Math.abs(y) >= 2 ** 30) return null;
      points[2 * used] = x;
      points[2 * used + 1] = y;
      used++;
    }
    start[arc + 1] = used;
    if (arc % 256 === 0) await pause();
  }
  if (bytes.length - at !== used) return null;
  return new Arcs(points.slice(0, 2 * used), bytes.slice(at), start);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const isText = (value: unknown): value is string => typeof value === "string";
const isTexts = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isText);
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** The keys of an item that do not hold a shape, as they are read; one that does not fit is left out. */
function facts(raw: Record<string, unknown>): Omit<CutItemData, "kind" | "arcs" | "at"> {
  const { id, names, between, tint, placements, country, room } = raw;
  const read: Record<string, unknown> = {};
  if (isText(id)) read["id"] = id;
  if (isText(raw["class"])) read["class"] = raw["class"];
  if (isText(raw["in"])) read["in"] = raw["in"];
  if (isTexts(names)) read["names"] = names;
  if (isNumber(room) && room > 0) read["room"] = room;
  if (Number.isInteger(tint) && (tint as number) >= 0) read["tint"] = tint;
  if (isText(country)) read["country"] = country;
  if (
    Array.isArray(between) &&
    between.length === 2 &&
    between.every((side) => side === null || isText(side))
  )
    read["between"] = between;
  if (isRecord(placements)) {
    const kept = Object.entries(placements).filter(([, value]) => isPlacing(value));
    // Object.fromEntries makes own keys, "__proto__" too.
    if (kept.length > 0) read["placements"] = Object.fromEntries(kept);
  }
  for (const key of ["controlledBy", "claimedBy"])
    if (isTexts(raw[key])) read[key] = raw[key];
  return read as Omit<CutItemData, "kind" | "arcs" | "at">;
}

/**
 * An item with its bounds; null for one this version cannot use (of a later
 * kind, or without a shape), and undefined when it names an arc that is not
 * there.
 */
function readItem(raw: unknown, arcs: Arcs): CutItem | null | undefined {
  if (!isRecord(raw)) return null;
  const rank = isNumber(raw["rank"]) ? raw["rank"] : 0;
  const { kind, at } = raw;
  if (kind === "point") {
    if (!Array.isArray(at) || at.length !== 2 || !at.every(isNumber)) return null;
    const [x, y] = at as [number, number];
    return { ...facts(raw), kind, rank, at: [x, y], parts: [], box: [x, y, x, y] };
  }
  if ((kind !== "area" && kind !== "line") || !Array.isArray(raw["arcs"])) return null;
  const parts: CutPart[] = [];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const refs of raw["arcs"] as unknown[]) {
    if (!Array.isArray(refs)) return null;
    for (const ref of refs as unknown[])
      if (
        !Number.isInteger(ref) ||
        (ref as number) >= arcs.length ||
        (ref as number) < -arcs.length
      )
        return undefined;
    const box = arcs.bounds(refs as ArcRef[]);
    if (!(box[0] <= box[2])) continue;
    parts.push({ arcs: refs as ArcRef[], box });
    x0 = Math.min(x0, box[0]);
    y0 = Math.min(y0, box[1]);
    x1 = Math.max(x1, box[2]);
    y1 = Math.max(y1, box[3]);
  }
  const box: GridBox | null = parts.length > 0 ? [x0, y0, x1, y1] : null;
  return { ...facts(raw), kind, rank, parts, box };
}

function readKilometres(value: unknown): Pick<CutHeader, "kilometres"> {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(isNumber)) return {};
  const [least, most] = value as [number, number];
  // A map is no wider than the widest view, and no narrower than a hand.
  const fits = least >= 1e-4 && most >= least && most <= 1e6;
  return fits ? { kilometres: [least, most] } : {};
}

function readRecognitions(value: unknown): CutRecognition[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((set: unknown) =>
    isRecord(set) && isText(set["id"]) && isTexts(set["names"])
      ? [{ id: set["id"], names: set["names"] }]
      : [],
  );
}

/** Reads a cut's bytes. Null when they are not a cut this version reads. Never throws. */
export async function readCut(bytes: Uint8Array): Promise<MapCut | null> {
  try {
    for (let i = 0; i < CUT_MAGIC.length; i++)
      if (bytes[i] !== CUT_MAGIC.charCodeAt(i)) return null;
    const plain = await inflate(bytes.subarray(CUT_MAGIC.length));
    if (plain === null || plain.length < 4) return null;
    const size = new DataView(plain.buffer, plain.byteOffset).getUint32(0, true);
    if (size > plain.length - 4) return null;
    const header: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(plain.subarray(4, 4 + size)),
    );
    if (!isRecord(header) || header["v"] !== CUT_VERSION) return null;
    const { data, projection, aspect, languages, layers } = header;
    if (!isWindow(projection) || !isRecord(layers)) return null;
    if (!isNumber(aspect) || !(aspect > 0)) return null;
    const pause = breather();
    await pause();
    const arcs = await readArcs(plain.subarray(4 + size), pause);
    if (arcs === null) return null;
    const read = new Map<string, CutItem[]>();
    for (const [name, list] of Object.entries(layers)) {
      if (!Array.isArray(list)) continue;
      const items: CutItem[] = [];
      for (const raw of list as unknown[]) {
        const item = readItem(raw, arcs);
        if (item === undefined) return null;
        if (item !== null) items.push(item);
        if (items.length % 256 === 0) await pause();
      }
      read.set(name, items);
    }
    return {
      v: CUT_VERSION,
      data: isText(data) ? data : "",
      sources: readSources(header["sources"]),
      projection,
      aspect,
      ...readKilometres(header["kilometres"]),
      languages: isTexts(languages) ? languages : [],
      recognitions: readRecognitions(header["recognitions"]),
      layers: read,
      arcs,
      // The header's objects take about ten times its text; the arcs are kept
      // whole, and once or twice more thinned.
      bytes: 10 * size + 24 * arcs.size,
    };
  } catch {
    return null;
  }
}

/**
 * A cut as it is drawn from, of a header and arcs that were just made and
 * never written: a draft (drafts.ts). Null when they do not fit together.
 */
export function cutOf(header: CutHeader, arcs: Arcs): MapCut | null {
  const layers = new Map<string, CutItem[]>();
  for (const [name, list] of Object.entries(header.layers)) {
    const items: CutItem[] = [];
    for (const raw of list) {
      const item = readItem(raw, arcs);
      if (item === undefined) return null;
      if (item !== null) items.push(item);
    }
    layers.set(name, items);
  }
  return { ...header, layers, arcs, bytes: 24 * arcs.size };
}

/** Reads a cut for `DrawContext.decoded`. */
export const cutDecoder: AssetDecoder<MapCut> = {
  decode: readCut,
  bytes: (cut) => cut.bytes,
};
