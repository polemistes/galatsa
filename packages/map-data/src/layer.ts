// SPDX-License-Identifier: GPL-3.0-or-later

// One layer of the map at one level: its items (countries, borders, lakes, roads,
// places) with their boxes and properties, and the lines they are made of.
//
// Opening a layer reads the list of items and checks it. The lines, which are most of
// the data, are read when somebody asks for an item, so a map of one region does not
// pay for the whole world. Nothing here throws on damaged data.

import { type ItemKind, STEPS, unfold, wrapSteps } from "./format.ts";
import {
  failed,
  isCount,
  isPairs,
  isRecord,
  isTexts,
  Numbers,
  type Result,
  type Unpacked,
  unpack,
} from "./unpack.ts";

/**
 * West, south, east and north in degrees. When the box reaches across the date line,
 * east is more than 180: Fiji is about [177, -20, 182, -12].
 */
export type DegreeBox = readonly [
  west: number,
  south: number,
  east: number,
  north: number,
];

/** Longitude and latitude in degrees, longitude in [-180, 180). */
export type Position = [longitude: number, latitude: number];

export interface MapItem {
  /** Its place in the layer. */
  readonly index: number;
  /** Lasting id; borders, coasts, roads and other nameless things have none. */
  readonly id: string | undefined;
  readonly kind: ItemKind;
  /** For example "country", "ceasefire", "river" or "capital". */
  readonly class: string;
  /** The zoom of a web map from which it is shown: the lower, the more important. */
  readonly rank: number;
  readonly box: DegreeBox;
  /** On a border, the ids of the areas left and right of it; undefined is the sea. */
  readonly between: readonly [string | undefined, string | undefined] | undefined;
  /** The country or disputed area it lies in. */
  readonly in: string | undefined;
  readonly population: number | undefined;
  /** A number from 0 that no two neighbours share, for a colour per country. */
  readonly tint: number | undefined;
}

/** An arc as it is used in a ring or a line: `n` as it runs, `~n` backwards. */
export type ArcRef = number;

/** GeoJSON, rings the way round that d3-geo wants: outer ones clockwise. */
export type MapGeometry =
  | { readonly type: "MultiPolygon"; readonly coordinates: Position[][][] }
  | { readonly type: "MultiLineString"; readonly coordinates: Position[][] }
  | { readonly type: "Point"; readonly coordinates: Position };

export class MapLayer {
  /** Name of the data set, for example "ne5.1.2-1". */
  readonly data: string;
  readonly layer: string;
  readonly level: string;
  /** What the layer has beside its items; see standings(). */
  readonly extra: Readonly<Record<string, unknown>>;
  readonly items: readonly MapItem[];
  readonly arcCount: number;

  readonly #byId = new Map<string, number>();
  readonly #shape: Float64Array;
  readonly #shapeAt: Uint32Array;
  readonly #points: Uint8Array;
  readonly #arcAt: Uint32Array;
  readonly #boxes: Float64Array;
  /** West, south, width and height of the arcs asked for so far, in steps. */
  readonly #arcBoxes: (readonly [number, number, number, number] | undefined)[] = [];

  /** Use openLayer(). */
  constructor(parts: LayerParts) {
    this.data = parts.file.data;
    this.layer = parts.file.layer;
    this.level = parts.file.level;
    this.extra = parts.extra;
    this.items = parts.items;
    this.arcCount = parts.arcAt.length - 1;
    this.#shape = parts.shape;
    this.#shapeAt = parts.shapeAt;
    this.#points = parts.points;
    this.#arcAt = parts.arcAt;
    this.#boxes = parts.boxes;
    for (const item of this.items) {
      if (item.id !== undefined && !this.#byId.has(item.id)) {
        this.#byId.set(item.id, item.index);
      }
    }
  }

  /** The item with an id. Of a river in several parts, the most important. */
  find(id: string): MapItem | undefined {
    const index = this.#byId.get(id);
    return index === undefined ? undefined : this.items[index];
  }

  /** The items whose box meets another, also across the date line. */
  inside(box: DegreeBox): MapItem[] {
    const asked = toStepBox(box);
    if (!asked) return [];
    return this.items.filter(({ index }) => {
      const at = index * 4;
      const [west, south, width, height] = this.#boxes.subarray(at, at + 4);
      return meet(asked, [west!, south!, width!, height!]);
    });
  }

  /**
   * The polygons of an area: for each, its rings (the outer one first), for each ring
   * its arcs. Two areas that share a border use the same arc, one of them backwards.
   */
  polygons(item: MapItem): ArcRef[][][] {
    if (item.kind !== "area") return [];
    let at = this.#shapeAt[item.index]!;
    const next = (): number => this.#shape[at++]!;
    const polygons: ArcRef[][][] = [];
    for (let p = next(); p > 0; p--) {
      const rings: ArcRef[][] = [];
      for (let r = next(); r > 0; r--) {
        const arcs: ArcRef[] = [];
        for (let a = next(); a > 0; a--) arcs.push(next());
        rings.push(arcs);
      }
      polygons.push(rings);
    }
    return polygons;
  }

  /** The arcs of a line; each is a line by itself. */
  lines(item: MapItem): ArcRef[] {
    if (item.kind !== "line") return [];
    const at = this.#shapeAt[item.index]!;
    return [...this.#shape.subarray(at + 1, at + 1 + this.#shape[at]!)];
  }

  /** The points of an arc in degrees, in the order it runs, or backwards for `~n`. */
  arc(ref: ArcRef): Position[] {
    const index = ref >= 0 ? ref : ~ref;
    if (!Number.isInteger(ref) || index >= this.arcCount) return [];
    const numbers = new Numbers(
      this.#points.subarray(this.#arcAt[index]!, this.#arcAt[index + 1]!),
    );
    const line: Position[] = [];
    let x = 0;
    let y = 0;
    while (numbers.more) {
      x += numbers.folded();
      y += numbers.folded();
      line.push(toPosition(x, y));
    }
    return ref >= 0 ? line : line.reverse();
  }

  /**
   * The shape of an item in degrees. With a box, only the polygons, holes and lines that
   * meet it: Norway without Svalbard and the Antarctic islands. Inside the box they are
   * as they are without one; outside it, polygons have only as many points as it takes
   * for that, since the forest of Siberia is one polygon of ninety thousand.
   */
  geometry(item: MapItem, box?: DegreeBox): MapGeometry {
    const asked = box && toStepBox(box);
    const isAsked = (refs: readonly ArcRef[]): boolean =>
      !box || (asked !== undefined && meet(asked, this.#boxAround(refs)));
    if (item.kind === "point") {
      const at = this.#shapeAt[item.index]!;
      return {
        type: "Point",
        coordinates: toPosition(this.#shape[at]!, this.#shape[at + 1]!),
      };
    }
    if (item.kind === "line") {
      return {
        type: "MultiLineString",
        coordinates: this.lines(item)
          .filter((ref) => isAsked([ref]))
          .map((ref) => this.arc(ref)),
      };
    }
    return {
      type: "MultiPolygon",
      coordinates: this.polygons(item)
        .filter(([outer]) => isAsked(outer ?? []))
        .map((polygon) =>
          polygon
            .filter((ring, i) => i === 0 || isAsked(ring))
            .map((ring) => {
              const points: Position[] = [];
              for (const ref of ring) {
                const arc = this.arc(ref);
                for (let i = points.length === 0 ? 0 : 1; i < arc.length; i++) {
                  points.push(arc[i]!);
                }
              }
              return box && points.length > 4 ? nearBox(points, box) : points;
            }),
        ),
    };
  }

  /** A box round arcs that follow each other, or a larger one. */
  #boxAround(refs: readonly ArcRef[]): StepBox {
    let [west, south, width, height] = this.#arcBox(refs[0] ?? 0);
    for (const ref of refs.slice(1)) {
      const [x, y, arcWidth, arcHeight] = this.#arcBox(ref);
      const from = wrapSteps(x - west);
      const north = Math.max(south + height, y + arcHeight);
      width = Math.max(width, from + arcWidth) - Math.min(0, from);
      west += Math.min(0, from);
      south = Math.min(south, y);
      height = north - south;
    }
    // So wide that it may go round a pole: then it can be anywhere.
    if (width >= STEPS / 2) return [-STEPS / 2, -STEPS / 4, STEPS, STEPS / 2];
    return [wrapSteps(west), south, width, height];
  }

  #arcBox(ref: ArcRef): StepBox {
    const index = ref >= 0 ? ref : ~ref;
    const known = this.#arcBoxes[index];
    if (known) return known;
    const numbers = new Numbers(
      this.#points.subarray(this.#arcAt[index] ?? 0, this.#arcAt[index + 1] ?? 0),
    );
    const start = numbers.folded();
    let y = numbers.folded();
    let x = 0;
    let west = 0;
    let east = 0;
    let south = y;
    let north = y;
    while (numbers.more) {
      x += numbers.folded();
      y += numbers.folded();
      west = Math.min(west, x);
      east = Math.max(east, x);
      south = Math.min(south, y);
      north = Math.max(north, y);
    }
    const box = [wrapSteps(start + west), south, east - west, north - south] as const;
    this.#arcBoxes[index] = box;
    return box;
  }
}

/** West, south, width and height in steps. */
type StepBox = readonly [west: number, south: number, width: number, height: number];

/** A box in degrees in steps; undefined when it is not one. */
function toStepBox([west, south, east, north]: DegreeBox): StepBox | undefined {
  const scale = STEPS / 360;
  const box = [west, south, east - west, north - south].map((value) => value * scale);
  const [x, y, width, height] = box as [number, number, number, number];
  if (!box.every(Number.isFinite) || width < 0 || height < 0) return undefined;
  return [x, y, width, height];
}

/** Whether two rectangles of the globe have a place in common. */
export function boxesMeet(a: DegreeBox, b: DegreeBox): boolean {
  const [one, other] = [toStepBox(a), toStepBox(b)];
  return one !== undefined && other !== undefined && meet(one, other);
}

/** Whether two boxes have a place in common, whichever way round the globe. */
function meet(a: StepBox, b: StepBox): boolean {
  if (b[1] > a[1] + a[3] || b[1] + b[3] < a[1]) return false;
  if (a[2] >= STEPS || b[2] >= STEPS) return true;
  // How far east of the one's west side the other begins, going round.
  const from = (((b[0] - a[0]) % STEPS) + STEPS) % STEPS;
  return from <= a[2] || STEPS - from <= b[2];
}

/** How far outside a box, in degrees, points are kept as if they were in it. */
const BESIDE = 0.1;
/** No longer step along a parallel is made: the globe bends it less than BESIDE. */
const LONGEST = 5;

/**
 * A ring without the points outside a box that make no difference inside it: a point
 * goes when the ones before and after it are on the same side of the box as it is.
 */
function nearBox(ring: readonly Position[], box: DegreeBox): Position[] {
  const [west, south, east, north] = box;
  const width = east - west + 2 * BESIDE;
  // One bit for each side of the box that a point is on; none when it is in it.
  const sides = ([x, y]: Position): number => {
    const from = (((x - west + BESIDE) % 360) + 360) % 360;
    const across = from <= width ? 0 : from < (360 + width) / 2 ? 1 : 2;
    return across | (y < south - BESIDE ? 4 : y > north + BESIDE ? 8 : 0);
  };
  const kept: Position[] = [];
  let last = 0;
  let here = sides(ring[0]!);
  for (const [i, point] of ring.entries()) {
    const next = ring[i + 1];
    const after = next ? sides(next) : 0;
    const before = kept.at(-1);
    const isIdle =
      before !== undefined &&
      next !== undefined &&
      (last & here & after) !== 0 &&
      Math.abs(next[0] - before[0]) <= LONGEST;
    // Four points are the least that make a ring.
    if (!isIdle || kept.length + ring.length - i <= 4) {
      kept.push(point);
      last = here;
    }
    here = after;
  }
  return kept;
}

const toPosition = (x: number, y: number): Position => [
  (wrapSteps(x) * 360) / STEPS,
  (Math.max(-STEPS / 4, Math.min(STEPS / 4, y)) * 360) / STEPS,
];

interface LayerParts {
  readonly file: Unpacked;
  readonly extra: Readonly<Record<string, unknown>>;
  readonly items: readonly MapItem[];
  readonly shape: Float64Array;
  readonly shapeAt: Uint32Array;
  readonly points: Uint8Array;
  readonly arcAt: Uint32Array;
  /** West, south, width and height of each item in steps. */
  readonly boxes: Float64Array;
}

/** Reads a layer from the bytes of its file. */
export async function openLayer(file: Uint8Array): Promise<Result<MapLayer>> {
  const unpacked = await unpack(file);
  if (!unpacked.ok) return unpacked;
  try {
    const parts = readParts(unpacked.value);
    return parts ? { ok: true, value: new MapLayer(parts) } : failed("damaged");
  } catch {
    // Counts far beyond the data: the memory for them cannot be had.
    return failed("damaged");
  }
}

const isKind = (value: unknown): value is ItemKind =>
  value === "area" || value === "line" || value === "point";

function readParts(file: Unpacked): LayerParts | undefined {
  const { header, ids, block } = file;
  const { items: count, arcs, classes, refs = ids, extra = {} } = header;
  if (!isCount(count) || !isCount(arcs) || !isTexts(refs) || !isRecord(extra)) {
    return undefined;
  }
  if (!isPairs(classes, isKind)) return undefined;
  // Every item has a class and every arc a length, of a byte at least.
  if (count > block("class").size || arcs > block("lengths").size) return undefined;

  const points = file.bytes("points");
  const arcAt = new Uint32Array(arcs + 1);
  const lengths = block("lengths");
  for (let i = 0; i < arcs; i++) {
    const end = arcAt[i]! + lengths.next();
    if (end > points.length) return undefined;
    arcAt[i + 1] = end;
  }

  const numbers = {
    class: block("class"),
    rank: block("rank"),
    box: block("box"),
    shape: block("shape"),
    between: block("between"),
    in: block("in"),
    population: block("population"),
    tint: block("tint"),
  };
  // A place in the list of ids plus one; 0 is none. Undefined for one beyond the list.
  const readRef = (from: Numbers): { readonly id: string | undefined } | undefined => {
    const place = from.next();
    if (place === 0) return { id: undefined };
    const id = refs[place - 1];
    return id === undefined ? undefined : { id };
  };
  const items: MapItem[] = [];
  const shape: number[] = [];
  const shapeAt = new Uint32Array(count);
  const boxes = new Float64Array(count * 4);
  let west = 0;
  let south = 0;
  let x = 0;
  let y = 0;
  let previous = 0;
  /** Reads a count, and that many arcs with it. */
  const readArcs = (): boolean => {
    const length = numbers.shape.next();
    if (length > numbers.shape.left) return false;
    shape.push(length);
    for (let i = 0; i < length; i++) {
      const value = numbers.shape.next();
      const index = previous + unfold(Math.floor(value / 2));
      if (!(index >= 0 && index < arcs)) return false;
      shape.push(value % 2 === 0 ? index : ~index);
      previous = index;
    }
    return true;
  };
  for (let index = 0; index < count; index++) {
    const known = classes[numbers.class.next()];
    if (!known) return undefined;
    const [name, kind] = known;
    const rank = numbers.rank.next() / 10;
    shapeAt[index] = shape.length;
    previous = 0;
    let between: MapItem["between"];
    if (kind === "point") {
      x += numbers.shape.folded();
      y += numbers.shape.folded();
      shape.push(x, y);
      boxes.set([wrapSteps(x), y, 0, 0], index * 4);
    } else {
      west += numbers.box.folded();
      south += numbers.box.folded();
      boxes.set([west, south, numbers.box.next(), numbers.box.next()], index * 4);
      if (kind === "line") {
        if (!readArcs()) return undefined;
        if (numbers.between.size > 0) {
          const left = readRef(numbers.between);
          const right = readRef(numbers.between);
          if (!left || !right) return undefined;
          between = [left.id, right.id];
        }
      } else {
        const polygons = numbers.shape.next();
        if (polygons > numbers.shape.left) return undefined;
        shape.push(polygons);
        for (let p = 0; p < polygons; p++) {
          const rings = numbers.shape.next();
          if (rings > numbers.shape.left) return undefined;
          shape.push(rings);
          for (let r = 0; r < rings; r++) if (!readArcs()) return undefined;
        }
      }
    }
    const lies = numbers.in.size > 0 ? readRef(numbers.in) : { id: undefined };
    if (!lies) return undefined;
    const [boxWest, boxSouth, width, height] = boxes.subarray(index * 4, index * 4 + 4);
    items.push({
      index,
      id: ids[index],
      kind,
      class: name,
      rank,
      box: [
        (boxWest! * 360) / STEPS,
        (boxSouth! * 360) / STEPS,
        ((boxWest! + width!) * 360) / STEPS,
        ((boxSouth! + height!) * 360) / STEPS,
      ],
      between,
      in: lies.id,
      population: numbers.population.size > 0 ? numbers.population.next() : undefined,
      tint: kind === "area" && numbers.tint.size > 0 ? numbers.tint.next() : undefined,
    });
  }
  // A block that ended too early read as zeros, and one with something left over does
  // not belong to this list: either way the file is not what was written.
  for (const block of Object.values(numbers)) {
    if (block.short || block.more) return undefined;
  }
  return {
    file,
    extra,
    items,
    shape: Float64Array.from(shape),
    shapeAt,
    points,
    arcAt,
    boxes,
  };
}
