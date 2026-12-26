// SPDX-License-Identifier: GPL-3.0-or-later

// Forest as areas, from the land cover (land-cover.ts): how much of the land round each
// place is forest, and lines where that is one half (docs/adr/0075-forest-and-heights.md).

import { DATA_SET } from "../../src/format.ts";
import type { MapLayer } from "../../src/layer.ts";
import { boxOf } from "./boxes.ts";
import { type Edge, edgesWhere, polygonsWithHoles } from "./clip.ts";
import { Contour, type Rings } from "./contour.ts";
import { Points, toSteps } from "./grid.ts";
import {
  type CoverCollection,
  coverRow,
  type CoverRow,
  COVER_ROWS,
  COVER_WIDTH,
  PICTURE,
  UNKNOWN,
  WATER,
} from "./land-cover.ts";
import type { Downloads } from "./download.ts";
import { ringSize } from "./shapes.ts";
import { thin } from "./thin.ts";
import { ringPoints } from "./topology.ts";
import { type Item, writeLayer } from "./write.ts";

/**
 * Evergreen and deciduous, needles and leaves, and mixed; and "woody savannas", which
 * have trees on 30 to 60 % of the ground: without them much of what people call forest
 * is missing, such as most of the forest in the north.
 */
const FOREST = [1, 2, 3, 4, 5, 8];

/**
 * What the rows and columns round a place count for, out of 16: 1, 4, 6, 4 and 1. The
 * middle one is REACH rows from either end.
 */
const evenly = (a: number, b: number, c: number, d: number, e: number): number =>
  a + e + 4 * (b + d) + 6 * c;
const REACH = 2;

/**
 * The share of forest in cells of several pixels, evened out over the cells round each,
 * and the lines round where it is over one half. Water does not count: a wood by a lake
 * reaches as far as the kernel over it, and is cut along the shore afterwards.
 */
export class ForestGrid {
  readonly #size: number;
  readonly #width: number;
  readonly #contour: Contour;
  /** The last rows of cells: forest and land, evened out from west to east. */
  readonly #rows: Row[] = [];

  /** `size`: pixels along the side of a cell. `first`: the first row of pictures. */
  constructor(size: number, first: number) {
    this.#size = size;
    this.#width = COVER_WIDTH / size;
    this.#contour = new Contour(this.#width, (first * PICTURE) / size - REACH);
    for (let i = 0; i < 2 * REACH; i++) this.#rows.push(this.#emptyRow());
  }

  /** One row of pictures, from the north. Undefined is water. */
  push(cover: Uint8Array | undefined): void {
    const size = this.#size;
    for (let y = 0; y < PICTURE; y += size) {
      const forest = new Float32Array(this.#width);
      const land = new Float32Array(this.#width);
      for (let line = y; cover && line < y + size; line++) {
        let at = line * COVER_WIDTH;
        for (let cell = 0; cell < this.#width; cell++) {
          for (const end = at + size; at < end; at++) {
            const found = cover[at]!;
            land[cell]! += IS_LAND[found]!;
            forest[cell]! += IS_FOREST[found]!;
          }
        }
      }
      this.#rows.push({ forest: evened(forest), land: evened(land) });
      this.#pushMiddle();
    }
  }

  finish(): Rings {
    for (let i = 0; i < 2 * REACH; i++) {
      this.#rows.push(this.#emptyRow());
      this.#pushMiddle();
    }
    return this.#contour.finish();
  }

  /** Gives on the row that has enough rows on both sides now. */
  #pushMiddle(): void {
    const share = new Float32Array(this.#width);
    const [a, b, c, d, e] = this.#rows as [Row, Row, Row, Row, Row];
    for (let i = 0; i < share.length; i++) {
      const land = evenly(a.land[i]!, b.land[i]!, c.land[i]!, d.land[i]!, e.land[i]!);
      if (land === 0) continue;
      share[i] =
        evenly(a.forest[i]!, b.forest[i]!, c.forest[i]!, d.forest[i]!, e.forest[i]!) /
        land;
    }
    this.#contour.push(share);
    this.#rows.shift();
  }

  #emptyRow(): Row {
    return { forest: new Float32Array(this.#width), land: new Float32Array(this.#width) };
  }
}

interface Row {
  readonly forest: Float32Array;
  readonly land: Float32Array;
}

const IS_FOREST = new Uint8Array(256);
for (const found of FOREST) IS_FOREST[found] = 1;
const IS_LAND = new Uint8Array(256).fill(1);
IS_LAND[WATER] = 0;
IS_LAND[UNKNOWN] = 0;

/** A row evened out from west to east, round the globe. */
function evened(row: Float32Array): Float32Array {
  const { length } = row;
  const wide = new Float32Array(length + 2 * REACH);
  wide.set(row.subarray(length - REACH));
  wide.set(row, REACH);
  wide.set(row.subarray(0, REACH), REACH + length);
  for (let i = 0; i < length; i++) {
    row[i] = evenly(wide[i]!, wide[i + 1]!, wide[i + 2]!, wide[i + 3]!, wide[i + 4]!);
  }
  return row;
}

interface ForestLevel {
  readonly name: "10m" | "50m";
  /** Pixels of the land cover along the side of a cell: half a kilometre each. */
  readonly size: number;
  /** Points whose triangle is under this many square kilometres go. */
  readonly points: number;
  /** Woods and clearings under this many square kilometres go, */
  readonly pieces: number;
  /** and pieces under this many that the shores have cut off. */
  readonly shreds: number;
}

/** Cells of one and of four kilometres. A wood is at least four of them. */
const LEVELS: readonly ForestLevel[] = [
  { name: "10m", size: 2, points: 0.35, pieces: 4, shreds: 1 },
  { name: "50m", size: 8, points: 6, pieces: 60, shreds: 15 },
];

export interface ForestSources {
  readonly downloads: Downloads<CoverRow>;
  readonly cover: CoverCollection;
  readonly classes: ReadonlyMap<number, number>;
  /** A finished layer of the map data, for example "land-10m". */
  readonly layer: (name: string) => Promise<MapLayer>;
}

/** The files of the forest. */
export async function buildForest(
  sources: ForestSources,
): Promise<Map<string, Uint8Array>> {
  const { downloads, cover, classes } = sources;
  const grids = LEVELS.map((level) => new ForestGrid(level.size, 0));
  for (let row = 0; row < COVER_ROWS; row++) {
    const pictures = await coverRow(downloads, cover, classes, row);
    for (const grid of grids) grid.push(pictures);
  }
  const files = new Map<string, Uint8Array>();
  for (const [index, level] of LEVELS.entries()) {
    const land = await sources.layer(`land-${level.name}`);
    const lakes = await sources.layer(`lakes-${level.name}`);
    const file = forestFile(level, grids[index]!.finish(), land, lakes);
    files.set(`forest-${level.name}.gmd`, file);
  }
  return files;
}

function forestFile(
  level: ForestLevel,
  rings: Rings,
  land: MapLayer,
  lakes: MapLayer,
): Uint8Array {
  const { points, arcs } = edgesWhere(
    [coastOf(land), shoresOf(lakes), thinned(rings, level)],
    ([isLand, isLake, isForest]) => isLand! && !isLake! && isForest!,
  );
  const items: Item[] = [];
  for (const polygon of polygonsWithHoles(points, arcs)) {
    const outer = ringPoints(arcs, polygon[0]!);
    const size = ringSize(points, outer);
    if (size < level.shreds) continue;
    items.push({
      class: "forest",
      rank: rankOfSize(size),
      polygons: [polygon],
      box: boxOf(points, outer),
    });
  }
  items.sort((a, b) => a.rank - b.rank);
  return writeLayer({
    data: DATA_SET,
    layer: "forest",
    level: level.name,
    classes: [["forest", "area"]],
    items,
    arcs: arcs.map((arc) => arc.points),
    points,
  });
}

/**
 * The zoom at which an area is about two and a half pixels across, where one pixel at
 * zoom 0 is 156 kilometres.
 */
const rankOfSize = (size: number): number =>
  Math.max(0, Math.log2((156 * 2.5) / Math.sqrt(size)));

/** The lines round the forest with fewer points, and without the smallest. */
function* thinned({ xs, ys, starts }: Rings, level: ForestLevel): Generator<Edge> {
  const points = new Points(0);
  const kept: number[][] = [];
  for (let i = 1; i < starts.length; i++) {
    const ring: number[] = [];
    for (let at = starts[i - 1]!; at < starts[i]!; at++) {
      ring.push(points.add(xs[at]!, ys[at]!));
    }
    if (Math.abs(ringSize(points, ring)) >= level.pieces) kept.push(ring);
  }
  for (const ring of thin(points, kept, level.points)) {
    yield ring.map((point) => [points.xs[point]!, points.ys[point]!] as const);
  }
}

type Position = readonly [longitude: number, latitude: number];
const inSteps = (line: readonly Position[]): Edge =>
  line.map(([longitude, latitude]) => [toSteps(longitude), toSteps(latitude)] as const);

/** The coast, with the land on its right. */
function* coastOf(land: MapLayer): Generator<Edge> {
  for (const item of land.items) {
    if (item.class !== "coast") continue;
    const isRight = item.between![1] !== undefined;
    for (const ref of land.lines(item)) yield inSteps(land.arc(isRight ? ref : ~ref));
  }
}

/** The shores of the lakes, with the lake on their right. */
function* shoresOf(lakes: MapLayer): Generator<Edge> {
  for (const item of lakes.items) {
    for (const ref of lakes.polygons(item).flat(2)) yield inSteps(lakes.arc(ref));
  }
}
