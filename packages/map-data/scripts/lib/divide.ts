// SPDX-License-Identifier: GPL-3.0-or-later

// Divides the large layers of the finest level into files by region, so that a map
// fetches those of the part of the world it shows and not all of it
// (docs/adr/0081-map-data-in-the-editions.md). Nothing is cut: each item, a wood or a
// province, is whole in one file, so no line shows where two files meet, and all of them
// together are the layer as it was. A file has a rectangle round what is in it, and a map
// needs those whose rectangle its own meets.

import { STEPS } from "../../src/format.ts";
import type { MapLayer } from "../../src/layer.ts";
import { type Box, joinBoxes } from "./boxes.ts";
import { type Item, type LayerFile, writeLayer } from "./write.ts";

/**
 * The layers that are divided, of the finest level. Not the land: a map can need a
 * country on the other side of the globe, to say who claims an area on it. Nor the lakes,
 * which the forest and the heights are made from; what is left is small.
 */
export const DIVIDED: ReadonlySet<string> = new Set([
  "forest",
  "ice",
  "provinces",
  "rail",
  "rivers",
  "roads",
  "urban",
]);

/** About how many bytes a file is to have. An item that is larger is a file by itself. */
const TARGET = 200_000;
/**
 * What a map shows, in degrees from west to east and from south to north: some 1 500 km.
 * Rectangles that many such maps would meet are the ones to avoid.
 */
const SHOWN = [20, 12] as const;

interface Weighed {
  readonly item: Item;
  /** Its place in the layer. */
  readonly index: number;
  /** About how many bytes it is. */
  readonly bytes: number;
}

/** West, south, east and north in steps; east can be past the date line. */
type Span = [west: number, south: number, east: number, north: number];

const NOWHERE: Span = [Infinity, Infinity, -Infinity, -Infinity];
const around = (span: Span, [west, south, width, height]: Box): Span => [
  Math.min(span[0], west),
  Math.min(span[1], south),
  Math.max(span[2], west + width),
  Math.max(span[3], south + height),
];

/** How much is fetched for nothing of a file, over all the maps that would meet it. */
const cost = ([west, south, east, north]: Span, bytes: number): number =>
  Math.min(STEPS, east - west + (SHOWN[0] * STEPS) / 360) *
  (north - south + (SHOWN[1] * STEPS) / 360) *
  bytes;

/** What a file is divided by: how far east or north its items are, or how large. */
const ORDERS: readonly ((box: Box) => number)[] = [
  ([west, , width]) => west + width / 2,
  ([, south, , height]) => south + height / 2,
  ([, , width, height]) => Math.max(width, height),
];

/** Divides items in two again and again, where it costs the least, until they are few enough. */
function split(items: readonly Weighed[], target: number): (readonly Weighed[])[] {
  const all = items.reduce((sum, { bytes }) => sum + bytes, 0);
  if (all <= target) return [items];
  let best:
    { readonly halves: (readonly Weighed[])[]; readonly cost: number } | undefined;
  for (const order of ORDERS) {
    const sorted = [...items].sort(
      (a, b) => order(a.item.box!) - order(b.item.box!) || a.index - b.index,
    );
    // The rectangle round each item and all after it.
    const after: Span[] = [];
    let span = NOWHERE;
    for (let i = sorted.length - 1; i > 0; i--) {
      span = around(span, sorted[i]!.item.box!);
      after[i] = span;
    }
    span = NOWHERE;
    let bytes = 0;
    for (let i = 0; i < sorted.length - 1; i++) {
      const { item, bytes: own } = sorted[i]!;
      span = around(span, item.box!);
      bytes += own;
      // Not files of a few kilobytes, which cost a request each.
      if (Math.min(bytes, all - bytes) < target / 4) continue;
      const total = cost(span, bytes) + cost(after[i + 1]!, all - bytes);
      if (best === undefined || total < best.cost)
        best = { halves: [sorted.slice(0, i + 1), sorted.slice(i + 1)], cost: total };
    }
  }
  return best === undefined
    ? [items]
    : best.halves.flatMap((half) => split(half, target));
}

/**
 * The files of a layer, each of about `target` bytes at the most, in an order that
 * depends on nothing but what is in it.
 */
export function divide(file: LayerFile, target = TARGET): Uint8Array[] {
  const pointsOf = (item: Item): number => {
    const refs = [...(item.lines ?? []), ...(item.polygons ?? []).flat(2)];
    return refs.reduce(
      // A few bytes for the item and each of its lines, beside the points.
      (sum, ref) => sum + 2 + file.arcs[ref >= 0 ? ref : ~ref]!.length,
      4,
    );
  };
  const points = file.items.map(pointsOf);
  const perPoint =
    writeLayer(file).length / points.reduce((sum, count) => sum + count, 0);
  return split(
    file.items.map((item, index) => ({ item, index, bytes: points[index]! * perPoint })),
    target,
  ).map((part) => {
    const items = [...part].sort((a, b) => a.index - b.index).map(({ item }) => item);
    const used = new Set(items.flatMap((item) => [item.in, ...(item.between ?? [])]));
    return writeLayer({
      ...file,
      items,
      ...(file.refs ? { refs: file.refs.filter((id) => used.has(id)) } : {}),
    });
  });
}

/** Puts the files of a layer among the others: one, or those it is divided into. */
export function putLayer(files: Map<string, Uint8Array>, file: LayerFile): void {
  const name = `${file.layer}-${file.level}`;
  if (file.level !== "10m" || !DIVIDED.has(file.layer)) {
    files.set(`${name}.gmd`, writeLayer(file));
    return;
  }
  for (const [index, bytes] of divide(file).entries())
    files.set(`${name}/${String(index + 1).padStart(2, "0")}.gmd`, bytes);
}

/** The rectangle round a file of a divided layer, in degrees; a little too large. */
export function boxAround({ items }: MapLayer): Box {
  const [west, south, width, height] = joinBoxes(
    items.map(({ box: [w, s, e, n] }) => [w, s, e - w, n - s].map(inSteps) as Span),
  );
  const outwards = (steps: number, round: (value: number) => number): number =>
    round((steps * 3600) / STEPS) / 10;
  return [
    outwards(west, Math.floor),
    outwards(south, Math.floor),
    outwards(west + width, Math.ceil),
    outwards(south + height, Math.ceil),
  ];
}

const inSteps = (degrees: number): number => Math.round((degrees * STEPS) / 360);

/** src/layer-parts.ts: the files of the divided layers, written out for the bundler. */
export function partAddresses(boxes: ReadonlyMap<string, Box>): string {
  const layers = new Map<string, string[]>();
  for (const name of [...boxes.keys()].sort()) {
    const layer = name.slice(0, name.indexOf("/"));
    const lines = layers.get(layer) ?? [];
    layers.set(layer, lines);
    lines.push(
      `    { file: new URL("../data/${name}?no-inline", import.meta.url), box: [${boxes.get(name)!.join(", ")}] },`,
    );
  }
  return [
    "// SPDX-License-Identifier: GPL-3.0-or-later",
    "",
    "// Written by scripts/build-data.ts. The layers that are divided into files by region,",
    "// each file with the rectangle round what is in it: west, south, east and north. See",
    "// files.ts, and height-files.ts for the words after the question mark.",
    "",
    'import type { DegreeBox } from "./layer.ts";',
    "",
    "export interface LayerPart {",
    "  readonly file: URL;",
    "  readonly box: DegreeBox;",
    "}",
    "",
    "// prettier-ignore",
    "export const LAYER_PARTS = {",
    ...[...layers].flatMap(([layer, lines]) => [`  "${layer}": [`, ...lines, "  ],"]),
    "} as const satisfies Readonly<Record<string, readonly LayerPart[]>>;",
    "",
  ].join("\n");
}
