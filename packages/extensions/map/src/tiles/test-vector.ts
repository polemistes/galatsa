// SPDX-License-Identifier: GPL-3.0-or-later

// Vector tiles for tests, written as the services write them
// (docs/adr/0089-details-for-a-map.md): any layers and features, and a small country made
// up here, cut into tiles. Nothing in it is from anybody's map. Not part of the program.

import { lineWithin, within, type Box, type Line } from "../make/plane.ts";
import { tileDown, type Tile } from "./grid.ts";
import type { FeatureType, TagValue } from "./mvt.ts";

export interface TestFeature {
  readonly type: FeatureType;
  readonly id?: number;
  readonly tags?: Readonly<Record<string, TagValue>>;
  readonly parts: readonly Line[];
}
export interface TestLayer {
  readonly name: string;
  readonly features: readonly TestFeature[];
}

const EXTENT = 4096;

const varint = (value: number): number[] => {
  const out: number[] = [];
  let left = value;
  for (; left >= 128; left = Math.floor(left / 128)) out.push((left % 128) | 128);
  return [...out, left];
};
const folded = (value: number): number => (value < 0 ? -2 * value - 1 : 2 * value);
const key = (field: number, kind: number): number[] => varint(field * 8 + kind);
const piece = (field: number, bytes: readonly number[]): number[] => {
  const out = [...key(field, 2), ...varint(bytes.length)];
  // Not spread: there can be too many for one call.
  for (const byte of bytes) out.push(byte);
  return out;
};
const text = (field: number, value: string): number[] =>
  piece(field, [...new TextEncoder().encode(value)]);

function valueBytes(value: TagValue): number[] {
  if (typeof value === "string") return text(1, value);
  if (typeof value === "boolean") return [...key(7, 0), value ? 1 : 0];
  if (Number.isInteger(value)) return [...key(6, 0), ...varint(folded(value))];
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, value, true);
  return [...key(3, 1), ...bytes];
}

function shapeOf({ type, parts }: TestFeature): number[] {
  const out: number[] = [];
  let [x, y] = [0, 0];
  const to = (part: Line, i: number): void => {
    out.push(...varint(folded(part[i]! - x)), ...varint(folded(part[i + 1]! - y)));
    [x, y] = [part[i]!, part[i + 1]!];
  };
  for (const part of parts) {
    out.push(...varint(8 + 1));
    to(part, 0);
    if (part.length > 2) out.push(...varint((part.length / 2 - 1) * 8 + 2));
    for (let i = 2; i < part.length; i += 2) to(part, i);
    if (type === "area") out.push(...varint(8 + 7));
  }
  return out;
}

/** The bytes of a tile with these layers. */
export function vectorTile(layers: readonly TestLayer[]): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  for (const { name, features } of layers) {
    const keys: string[] = [];
    const values: TagValue[] = [];
    const numberOf = <T>(list: T[], one: T): number => {
      const at = list.indexOf(one);
      return at < 0 ? list.push(one) - 1 : at;
    };
    const own: number[] = [];
    for (const feature of features) {
      const tags = Object.entries(feature.tags ?? {}).flatMap(([word, value]) => [
        ...varint(numberOf(keys, word)),
        ...varint(numberOf(values, value)),
      ]);
      const kind = { point: 1, line: 2, area: 3 }[feature.type];
      const bytes = piece(2, [
        ...(feature.id === undefined ? [] : [...key(1, 0), ...varint(feature.id)]),
        ...piece(2, tags),
        ...key(3, 0),
        kind,
        ...piece(4, shapeOf(feature)),
      ]);
      for (const byte of bytes) own.push(byte);
    }
    const all = piece(3, [
      ...key(15, 0),
      2,
      ...text(1, name),
      ...own,
      ...keys.flatMap((word) => text(3, word)),
      ...values.flatMap((value) => piece(4, valueBytes(value))),
      ...key(5, 0),
      ...varint(EXTENT),
    ]);
    for (const byte of all) out.push(byte);
  }
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------------------
// A small country
// ---------------------------------------------------------------------------

/** Something in a layer, by places on the globe: longitude and latitude in turn. */
export interface TestThing extends TestFeature {
  readonly layer: string;
}

/** How far outside a tile its features go on, as the services have it. */
const BUFFER = 64;

/** What there is of some things in a tile. */
export function tileOf(
  { z, x, y }: Tile,
  things: readonly TestThing[],
): Uint8Array<ArrayBuffer> {
  const count = 2 ** z;
  const box: Box = [-BUFFER, -BUFFER, EXTENT + BUFFER, EXTENT + BUFFER];
  const layers = new Map<string, TestFeature[]>();
  for (const { layer, parts, ...rest } of things) {
    const flat = parts.map((part) =>
      Array.from(part, (value, i) =>
        i % 2 === 0
          ? ((value / 360 + 0.5) * count - x) * EXTENT
          : (tileDown(value) * count - y) * EXTENT,
      ),
    );
    const cut =
      rest.type === "area"
        ? within(flat, box)
        : rest.type === "line"
          ? flat.flatMap((part) => lineWithin(part, box))
          : flat.filter(
              ([px, py]) =>
                px! >= box[0] && py! >= box[1] && px! < box[2] && py! < box[3],
            );
    if (cut.length === 0) continue;
    const list = layers.get(layer) ?? [];
    layers.set(layer, list);
    list.push({ ...rest, parts: cut.map((part) => part.map(Math.round)) });
  }
  return vectorTile([...layers].map(([name, features]) => ({ name, features })));
}

/**
 * A coast that runs from north to south, with a town by it, a river with a lake that
 * runs out there, a wood with a clearing, a motorway along the coast, streets and
 * villages: some 40 kilometres about a place.
 */
export function smallCountry([longitude, latitude]: readonly [
  number,
  number,
]): TestThing[] {
  const wide = 1 / Math.cos((latitude * Math.PI) / 180) / 111.2;
  const at = (east: number, north: number): [number, number] => [
    longitude + east * wide,
    latitude + north / 111.2,
  ];
  const line = (...places: (readonly [number, number])[]): number[] =>
    places.flatMap(([east, north]) => at(east, north));
  /** Round a place, clockwise as seen on a map; `turn` -1 for a hole. */
  const round = (
    east: number,
    north: number,
    radius: number,
    turn: 1 | -1 = 1,
  ): number[] =>
    Array.from({ length: 48 }, (_, i) => {
      const angle = (turn * i * Math.PI) / 24;
      return at(east + radius * Math.sin(angle), north + radius * Math.cos(angle));
    }).flat();
  /** The coast, some kilometres west of the middle, with bays. */
  const coast = Array.from({ length: 121 }, (_, i): [number, number] => {
    const north = 30 - i / 2;
    return [-8 + 1.5 * Math.sin(north / 2), north];
  });
  const name = (word: string, english = word) => ({
    name: word,
    "name:latin": word,
    "name:en": english,
  });
  return [
    {
      layer: "water",
      type: "area",
      tags: { class: "ocean" },
      parts: [line([-60, 30], ...coast, [-60, -30])],
    },
    { layer: "water", type: "area", tags: { class: "lake" }, parts: [round(6, 4, 1.5)] },
    {
      layer: "waterway",
      type: "line",
      tags: { class: "river", ...name("Storelva", "Big River") },
      parts: [line([25, 8], [12, 5], [6, 4], [0, 1], [-8, 0])],
    },
    {
      layer: "landcover",
      type: "area",
      tags: { class: "wood" },
      parts: [round(8, -7, 5), round(8, -7, 1.5, -1)],
    },
    {
      layer: "landuse",
      type: "area",
      tags: { class: "residential" },
      parts: [round(-3, 1, 2.5)],
    },
    {
      layer: "transportation",
      type: "line",
      tags: { class: "motorway" },
      parts: [line([-3, 30], [-4, 8], [-3, 1], [-4, -8], [-3, -30])],
    },
    {
      layer: "transportation",
      type: "line",
      tags: { class: "secondary" },
      parts: [line([-3, 1], [4, -1], [16, 1], [30, 2])],
    },
    ...Array.from({ length: 9 }, (_, i): TestThing => ({
      layer: "transportation",
      type: "line",
      tags: { class: "minor" },
      parts: [line([-5, i / 2 - 1], [-1, i / 2 - 1.2])],
    })),
    {
      layer: "place",
      type: "point",
      id: 11,
      tags: { class: "city", rank: 5, ...name("Storby", "Big Town") },
      parts: [line([-3, 1])],
    },
    {
      layer: "place",
      type: "point",
      id: 21,
      tags: { class: "village", rank: 12, ...name("Skogen") },
      parts: [line([14, -7])],
    },
    {
      layer: "place",
      type: "point",
      id: 31,
      tags: { class: "hamlet", rank: 15, ...name("Lia") },
      parts: [line([15, 7])],
    },
    {
      layer: "water_name",
      type: "point",
      id: 41,
      tags: { class: "bay", ...name("Vestfjorden", "West Fjord") },
      parts: [line([-15, 3])],
    },
    {
      layer: "water_name",
      type: "point",
      id: 51,
      tags: { class: "lake", ...name("Storvatnet", "Big Lake") },
      parts: [line([6, 4])],
    },
  ];
}
