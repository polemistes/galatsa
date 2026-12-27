// SPDX-License-Identifier: GPL-3.0-or-later

// Reads a Shapefile (docs/adr/0086-importing-map-files.md), by ESRI's own description of
// it (https://www.esri.com/content/dam/esrisites/sitecore-archive/Files/Pdfs/library/whitepapers/pdfs/shapefile.pdf).
// It is several files that belong together and come in a zip file: the shapes (.shp),
// what is said about each of them (.dbf, a dBASE table), and the coordinate system
// (.prj). Every number of them is foreign: nothing is read outside the bytes there are.

import { textOf } from "./json.ts";
import type { Position } from "../make/source.ts";
import { Shapes, newContents, put, type Contents, type Line } from "./things.ts";

/** What is about each shape, or what is measured beside it: the first of the kind's numbers says no more. */
const kindOf = (type: number): "point" | "points" | "line" | "area" | null => {
  switch (type % 10) {
    case 1:
      // 31 is a surface in three dimensions.
      return type < 30 ? "point" : null;
    case 8:
      return "points";
    case 3:
      return "line";
    case 5:
      return "area";
    default:
      return null;
  }
};

/** Twice the area of a ring on the sheet; positive for one that goes with the clock, as outlines do. */
function clockwise(ring: Line): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    sum += ring[j + 1]! * ring[i]! - ring[j]! * ring[i + 1]!;
  return sum;
}

function holds(ring: Line, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ay, by] = [ring[i + 1]!, ring[j + 1]!];
    if (ay > y === by > y) continue;
    if (x < ((ring[j]! - ring[i]!) * (y - ay)) / (by - ay) + ring[i]!) inside = !inside;
  }
  return inside;
}

/** The rings of an area as outlines, each with the holes that are in it. */
function addArea(shapes: Shapes, rings: readonly Line[]): void {
  const outlines = rings
    .map((ring) => ({ ring, size: clockwise(ring), holes: [] as Line[] }))
    .filter(({ size }) => size > 0)
    .sort((a, b) => a.size - b.size);
  for (const ring of rings) {
    if (clockwise(ring) > 0) continue;
    // The smallest it lies in; one that is in none is an outline that was turned.
    const [x, y] = [ring[0]!, ring[1]!];
    const round = outlines.find((one) => holds(one.ring, x, y));
    if (round === undefined) shapes.polygon([ring]);
    else round.holes.push(ring);
  }
  for (const { ring, holes } of outlines) shapes.polygon([ring, ...holes]);
}

/** Reads the shape in a record; what does not fit in it is left out. */
function addShape(shapes: Shapes, record: DataView): void {
  const { byteLength: end } = record;
  if (end < 4) return;
  const kind = kindOf(record.getInt32(0, true));
  /** Places one after another from a byte on. */
  const places = (from: number, count: number): Line => {
    const line = new Float64Array(2 * count);
    for (let i = 0; i < line.length; i++) line[i] = record.getFloat64(from + 8 * i, true);
    return line.every(Number.isFinite) ? line : new Float64Array(0);
  };
  const point = (line: Line, i: number): Position => [line[2 * i]!, line[2 * i + 1]!];
  const BOX = 4 + 32;
  if (kind === "point" && end >= 20) {
    const at = places(4, 1);
    if (at.length > 0) shapes.points.push(point(at, 0));
  } else if (kind === "points" && end >= BOX + 4) {
    const count = record.getInt32(BOX, true);
    if (count < 0 || BOX + 4 + 16 * count > end) return;
    const all = places(BOX + 4, count);
    for (let i = 0; i < all.length / 2; i++) shapes.points.push(point(all, i));
  } else if ((kind === "line" || kind === "area") && end >= BOX + 8) {
    const [parts, count] = [record.getInt32(BOX, true), record.getInt32(BOX + 4, true)];
    const from = BOX + 8 + 4 * parts;
    if (parts < 0 || count < 0 || from + 16 * count > end) return;
    const starts = Array.from({ length: parts }, (_, i) =>
      record.getInt32(BOX + 8 + 4 * i, true),
    );
    const lines = starts.flatMap((start, i): Line[] => {
      const last = starts[i + 1] ?? count;
      return start >= 0 && start < last && last <= count
        ? [places(from + 16 * start, last - start)]
        : [];
    });
    if (kind === "area")
      addArea(shapes, lines.filter(({ length }) => length >= 6)); // prettier-ignore
    else for (const line of lines) shapes.line(line);
  }
}

/** What a table says about each shape, by the names of its fields. */
function rowsOf(table: Uint8Array): (Record<string, unknown> | null)[] {
  if (table.length < 33) return [];
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const [first, wide] = [view.getUint16(8, true), view.getUint16(10, true)];
  const fields: { key: string; type: string; from: number; to: number }[] = [];
  let from = 1;
  for (let at = 32; at + 32 <= Math.min(first, table.length); at += 32) {
    if (table[at] === 0x0d) break;
    const name = table.subarray(at, at + 11);
    const end = name.indexOf(0);
    const to = from + table[at + 16]!;
    fields.push({
      key: textOf(end < 0 ? name : name.subarray(0, end)).trim(),
      type: String.fromCharCode(table[at + 11]!),
      from,
      to,
    });
    from = to;
  }
  const rows: (Record<string, unknown> | null)[] = [];
  if (wide === 0 || from > wide) return rows;
  const count = Math.min(
    view.getUint32(4, true),
    Math.floor((table.length - first) / wide),
  );
  for (let i = 0; i < count; i++) {
    const row = table.subarray(first + i * wide, first + (i + 1) * wide);
    const said = fields.map(({ key, type, from: a, to }): [string, unknown] => {
      const text = textOf(row.subarray(a, to)).replaceAll("\0", " ").trim();
      const number = Number(text);
      const isNumber =
        (type === "N" || type === "F") && text !== "" && !Number.isNaN(number);
      return [key, isNumber ? number : text];
    });
    rows.push(Object.fromEntries(said));
  }
  return rows;
}

/**
 * Reads the parts of a Shapefile. Without its table, nothing is known of the shapes but
 * where they are.
 */
export function readShapefile(
  {
    shapes: bytes,
    table,
    system,
  }: {
    readonly shapes: Uint8Array;
    readonly table: Uint8Array | null;
    readonly system: Uint8Array | null;
  },
  progress: (fraction: number) => void,
): Contents {
  const contents = newContents();
  const rows = table === null ? [] : rowsOf(table);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 100;
  for (let i = 0; at + 8 <= bytes.length; i++) {
    // The numbers round the shapes have their largest byte first, and count in pairs of bytes.
    const length = 2 * view.getInt32(at + 4, false);
    if (length < 0) break;
    const from = at + 8;
    at = from + length;
    if (at > bytes.length) break;
    const found = new Shapes();
    addShape(found, new DataView(bytes.buffer, bytes.byteOffset + from, length));
    put(contents, found, rows[i] ?? {});
    if (i % 1000 === 0) progress(at / bytes.length);
  }
  contents.isCut = at !== bytes.length;
  // As the older GeoJSON names a system: one that is laid out on a plane has a name of its own.
  const plane = system === null ? null : /^\s*PROJC(?:R)?S\s*\[\s*"([^"]{0,80})/i.exec(textOf(system)); // prettier-ignore
  if (plane !== null)
    contents.about.set("crs", { type: "plane", properties: { name: plane[1] } });
  return contents;
}
