// SPDX-License-Identifier: GPL-3.0-or-later

// What a map file has in it (docs/adr/0086-importing-map-files.md), whatever its
// format: things with a place on Earth, each with what the file says about it. The
// readers of GeoJSON and TopoJSON, which are total: anything can stand where a place
// or a shape should be, and it is then left out.

import type { Position } from "../make/source.ts";
import { FileError, readJson } from "./json.ts";

/** Longitude and latitude in turn, in degrees. */
export type Line = Float64Array;

/** One feature of a file: a country, a road, a town. */
export interface Thing {
  /** What the file says about it, as it stands there. */
  readonly properties: Readonly<Record<string, unknown>>;
  /** Areas, each an outline and then its holes. */
  readonly polygons: readonly (readonly Line[])[];
  readonly lines: readonly Line[];
  readonly points: readonly Position[];
}

/** What a reader finds in a file. */
export interface Contents {
  readonly things: Thing[];
  /** What the file says of itself: its name, its source, its coordinate system. */
  readonly about: Map<string, unknown>;
  /** Features that say nothing of where they are, or whose shape cannot be read. */
  nowhere: number;
  /** The file ends in the middle of something. */
  isCut: boolean;
  /** The one of its layers that was read, where it has several. */
  layer?: string;
}

export const newContents = (): Contents => ({
  things: [],
  about: new Map(),
  nowhere: 0,
  isCut: false,
});

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const listOf = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? (value as readonly unknown[]) : [];
/** What is in an object of a file under a name, and not what every object has. */
export const own = (record: Readonly<Record<string, unknown>>, key: string): unknown =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** The shapes of a thing while it is read. */
export class Shapes {
  readonly polygons: Line[][] = [];
  readonly lines: Line[] = [];
  readonly points: Position[] = [];

  get isEmpty(): boolean {
    return this.polygons.length + this.lines.length + this.points.length === 0;
  }

  polygon(rings: readonly Line[]): void {
    // Three corners, and the first again; some files leave that out.
    const [outline, ...holes] = rings;
    if (outline === undefined || outline.length < 6) return;
    this.polygons.push([outline, ...holes.filter(({ length }) => length >= 6)]);
  }

  line(line: Line): void {
    if (line.length >= 4) this.lines.push(line);
  }

  thing(properties: unknown): Thing {
    const { polygons, lines, points } = this;
    return {
      properties: isRecord(properties) ? properties : {},
      polygons,
      lines,
      points,
    };
  }
}

/** Puts a thing among what a file has; one without a place is only counted. */
export function put(contents: Contents, shapes: Shapes, properties: unknown): void {
  if (shapes.isEmpty) contents.nowhere++;
  else contents.things.push(shapes.thing(properties));
}

function placeOf(value: unknown): Position | null {
  if (!Array.isArray(value)) return null;
  const [x, y] = value as readonly unknown[];
  return typeof x === "number" &&
    typeof y === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y)
    ? [x, y]
    : null;
}

/** The places of a list one after another, without what is no place. */
function lineOf(value: unknown): Line {
  const list = listOf(value);
  const line = new Float64Array(2 * list.length);
  let n = 0;
  for (const one of list) {
    const place = placeOf(one);
    if (place === null) continue;
    line[n++] = place[0];
    line[n++] = place[1];
  }
  return n === line.length ? line : line.slice(0, n);
}

/** Adds the shapes of a GeoJSON geometry (RFC 7946, section 3.1). */
export function addGeometry(shapes: Shapes, geometry: unknown): void {
  if (!isRecord(geometry)) return;
  const at = own(geometry, "coordinates");
  switch (own(geometry, "type")) {
    case "Point": {
      const place = placeOf(at);
      if (place !== null) shapes.points.push(place);
      break;
    }
    case "MultiPoint":
      for (const one of listOf(at)) {
        const place = placeOf(one);
        if (place !== null) shapes.points.push(place);
      }
      break;
    case "LineString":
      shapes.line(lineOf(at));
      break;
    case "MultiLineString":
      for (const line of listOf(at)) shapes.line(lineOf(line));
      break;
    case "Polygon":
      shapes.polygon(listOf(at).map(lineOf));
      break;
    case "MultiPolygon":
      for (const polygon of listOf(at)) shapes.polygon(listOf(polygon).map(lineOf));
      break;
    case "GeometryCollection":
      // No deeper than the reader of the file went (json.ts).
      for (const one of listOf(own(geometry, "geometries"))) addGeometry(shapes, one);
      break;
  }
}

const GEOMETRIES = new Set<unknown>([
  "Point",
  "MultiPoint",
  "LineString",
  "MultiLineString",
  "Polygon",
  "MultiPolygon",
  "GeometryCollection",
]);

/** Adds a GeoJSON feature. */
function addFeature(contents: Contents, feature: unknown): void {
  const shapes = new Shapes();
  if (isRecord(feature)) addGeometry(shapes, own(feature, "geometry") ?? feature);
  put(contents, shapes, isRecord(feature) ? own(feature, "properties") : null);
}

/** Reads a file of JSON: GeoJSON, a line or a list of features, or TopoJSON. */
export function readJsonMap(
  bytes: Uint8Array,
  progress: (fraction: number) => void,
): Contents {
  const contents = newContents();
  const { about } = contents;
  let isMap = false;
  contents.isCut = !readJson(bytes, {
    progress,
    feature: (value) => addFeature(contents, value),
    root(members) {
      const type = members.get("type");
      if (type === "FeatureCollection") {
        isMap = true;
        for (const [key, value] of members) if (key !== "type") about.set(key, value);
      } else if (type === "Feature" || GEOMETRIES.has(type)) {
        isMap = true;
        addFeature(contents, Object.fromEntries(members));
        if (members.has("crs")) about.set("crs", members.get("crs"));
      } else if (type === "Topology") {
        isMap = true;
        addTopology(contents, members);
      }
    },
  });
  // A list of features that is all of the file, or one that lacks its type.
  if (!isMap && contents.things.length === 0)
    throw new FileError(contents.isCut ? "damaged" : "not-map");
  return contents;
}

// ---------------------------------------------------------------------------
// TopoJSON
// ---------------------------------------------------------------------------

/** The arcs of a topology, in degrees (https://github.com/topojson/topojson-specification). */
function arcsOf(members: ReadonlyMap<string, unknown>): {
  readonly arcs: readonly Line[];
  place(at: unknown): Position | null;
} {
  const transform = members.get("transform");
  const pair = (key: string, none: Position): Position =>
    isRecord(transform) ? (placeOf(own(transform, key)) ?? none) : none;
  const [scale, by] = [pair("scale", [1, 1]), pair("translate", [0, 0])];
  const isPacked = isRecord(transform);
  const place = (at: unknown): Position | null => {
    const found = placeOf(at);
    return found && [found[0] * scale[0] + by[0], found[1] * scale[1] + by[1]];
  };
  const arcs = listOf(members.get("arcs")).map((arc): Line => {
    const line = lineOf(arc);
    let [x, y] = [0, 0];
    for (let i = 0; i < line.length; i += 2) {
      // Each is how far it is from the one before, where the file is packed.
      [x, y] = isPacked ? [x + line[i]!, y + line[i + 1]!] : [line[i]!, line[i + 1]!];
      line[i] = x * scale[0] + by[0];
      line[i + 1] = y * scale[1] + by[1];
    }
    return line;
  });
  return { arcs, place };
}

/** Adds the features of a topology: of its largest object, since the others mostly have the same in them. */
function addTopology(contents: Contents, members: ReadonlyMap<string, unknown>): void {
  const { arcs, place } = arcsOf(members);
  /** How many places may be put together in all: each arc is in few shapes in any real file. */
  let room = 100 + 64 * arcs.reduce((sum, { length }) => sum + length, 0);
  const joined = (value: unknown): Line => {
    const line: number[] = [];
    for (const n of listOf(value)) {
      if (typeof n !== "number" || !Number.isInteger(n)) continue;
      const arc = arcs[n < 0 ? ~n : n];
      if (arc === undefined) continue;
      room -= arc.length;
      if (room < 0) throw new FileError("damaged");
      const count = arc.length / 2;
      // The first place of an arc is the last of the one before.
      for (let i = line.length === 0 ? 0 : 1; i < count; i++) {
        const at = 2 * (n < 0 ? count - 1 - i : i);
        line.push(arc[at]!, arc[at + 1]!);
      }
    }
    return Float64Array.from(line);
  };
  const add = (shapes: Shapes, geometry: unknown): void => {
    if (!isRecord(geometry)) return;
    const at = own(geometry, "arcs");
    const points = own(geometry, "coordinates");
    switch (own(geometry, "type")) {
      case "Point":
      case "MultiPoint": {
        const all = own(geometry, "type") === "Point" ? [points] : listOf(points);
        for (const one of all) {
          const found = place(one);
          if (found !== null) shapes.points.push(found);
        }
        break;
      }
      case "LineString":
        shapes.line(joined(at));
        break;
      case "MultiLineString":
        for (const line of listOf(at)) shapes.line(joined(line));
        break;
      case "Polygon":
        shapes.polygon(listOf(at).map(joined));
        break;
      case "MultiPolygon":
        for (const polygon of listOf(at)) shapes.polygon(listOf(polygon).map(joined));
        break;
      case "GeometryCollection":
        for (const one of listOf(own(geometry, "geometries"))) add(shapes, one);
        break;
    }
  };
  const objects = members.get("objects");
  const layers = (isRecord(objects) ? Object.entries(objects) : []).map(
    ([name, value]) => {
      const list = isRecord(value) ? own(value, "geometries") : undefined;
      return { name, geometries: Array.isArray(list) ? listOf(list) : [value] };
    },
  );
  const largest = layers.reduce<(typeof layers)[number] | null>(
    (best, one) =>
      best !== null && best.geometries.length >= one.geometries.length ? best : one,
    null,
  );
  if (largest === null) return;
  if (layers.length > 1) contents.layer = largest.name;
  for (const geometry of largest.geometries) {
    const shapes = new Shapes();
    add(shapes, geometry);
    put(contents, shapes, isRecord(geometry) ? own(geometry, "properties") : null);
  }
}
