// SPDX-License-Identifier: GPL-3.0-or-later

// One layer of the map at one level: its items (countries, borders, lakes, roads,
// places) with their boxes and properties, and the lines they are made of.
//
// Opening a layer reads the list of items and checks it. The lines, which are most of
// the data, are read when somebody asks for an item, so a map of one region does not
// pay for the whole world. Nothing here throws on damaged data.

import { type Header, type ItemKind, STEPS, unfold, wrapSteps } from "./format.ts";
import { failed, type Result, unpack } from "./unpack.ts";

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

  /** Use openLayer(). */
  constructor(parts: LayerParts) {
    this.data = parts.header.data;
    this.layer = parts.header.layer;
    this.level = parts.header.level;
    this.extra = parts.header.extra ?? {};
    this.items = parts.items;
    this.arcCount = parts.header.arcs;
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
    const scale = STEPS / 360;
    const west = box[0] * scale;
    const south = box[1] * scale;
    const width = (box[2] - box[0]) * scale;
    const north = box[3] * scale;
    if (!(width >= 0) || !(north >= south) || !Number.isFinite(west + width)) return [];
    return this.items.filter(({ index }) => {
      const at = index * 4;
      const y = this.#boxes[at + 1]!;
      if (y > north || y + this.#boxes[at + 3]! < south) return false;
      if (width >= STEPS) return true;
      // How far east of the asked box's west side this one's begins, the way round.
      const from = (((this.#boxes[at]! - west) % STEPS) + STEPS) % STEPS;
      return from <= width || STEPS - from <= this.#boxes[at + 2]!;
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
      x += unfold(numbers.next());
      y += unfold(numbers.next());
      line.push(toPosition(x, y));
    }
    return ref >= 0 ? line : line.reverse();
  }

  /** The whole shape of an item in degrees. */
  geometry(item: MapItem): MapGeometry {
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
        coordinates: this.lines(item).map((ref) => this.arc(ref)),
      };
    }
    return {
      type: "MultiPolygon",
      coordinates: this.polygons(item).map((polygon) =>
        polygon.map((ring) => {
          const points: Position[] = [];
          for (const ref of ring) {
            const arc = this.arc(ref);
            for (let i = points.length === 0 ? 0 : 1; i < arc.length; i++) {
              points.push(arc[i]!);
            }
          }
          return points;
        }),
      ),
    };
  }
}

const toPosition = (x: number, y: number): Position => [
  (wrapSteps(x) * 360) / STEPS,
  (Math.max(-STEPS / 4, Math.min(STEPS / 4, y)) * 360) / STEPS,
];

interface LayerParts {
  readonly header: Header;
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
  const { header, blocks } = unpacked.value;
  try {
    const parts = readParts(header, blocks);
    return parts ? { ok: true, value: new MapLayer(parts) } : failed("damaged");
  } catch {
    // Counts far beyond the data: the memory for them cannot be had.
    return failed("damaged");
  }
}

function readParts(
  header: Header,
  blocks: ReadonlyMap<string, Uint8Array>,
): LayerParts | undefined {
  const { items: count, arcs, classes, ids } = header;
  const refs = header.refs ?? ids;
  const block = (name: string): Numbers =>
    new Numbers(blocks.get(name) ?? new Uint8Array());
  // Every item has a class and every arc a length, of a byte at least.
  if (count > block("class").size || arcs > block("lengths").size) return undefined;

  const points = blocks.get("points") ?? new Uint8Array();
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
      x += unfold(numbers.shape.next());
      y += unfold(numbers.shape.next());
      shape.push(x, y);
      boxes.set([wrapSteps(x), y, 0, 0], index * 4);
    } else {
      west += unfold(numbers.box.next());
      south += unfold(numbers.box.next());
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
    header,
    items,
    shape: Float64Array.from(shape),
    shapeAt,
    points,
    arcAt,
    boxes,
  };
}

/** Whole numbers of a varying number of bytes. Past the end, zeros. */
class Numbers {
  readonly #bytes: Uint8Array;
  #at = 0;
  /** Whether more was asked for than there is. */
  short = false;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }

  get size(): number {
    return this.#bytes.length;
  }

  get left(): number {
    return this.#bytes.length - this.#at;
  }

  get more(): boolean {
    return this.#at < this.#bytes.length;
  }

  next(): number {
    let value = 0;
    let scale = 1;
    for (;;) {
      const byte = this.#bytes[this.#at];
      if (byte === undefined) {
        this.short = true;
        return 0;
      }
      this.#at++;
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      scale *= 128;
      if (scale > 2 ** 50) {
        this.short = true;
        return 0;
      }
    }
  }
}
