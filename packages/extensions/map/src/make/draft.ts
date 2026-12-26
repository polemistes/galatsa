// SPDX-License-Identifier: GPL-3.0-or-later

// Draws up maps at once, in the page, from the coarsest map data
// (docs/adr/0074-inserting-a-map.md): what is shown while the user moves about
// in the world, before the data of the view they stop at is made in the
// worker. Loaded, with d3-geo and some 150 kB of data, when a map is first
// made or changed.

import type { MapCut } from "../cut.ts";
import type { MapWindow } from "../model.ts";
import { draftCut } from "./cut.ts";
import { boundsOf, type DegreeBox } from "./project.ts";
import type { Position, SourceGeometry, SourceItem } from "./source.ts";
import { WorldSource } from "./world.ts";

/** What a draft has: what is drawn of the coarsest level, and no names. */
const LAYERS: readonly string[] = ["land", "borders", "coast", "ice", "lakes", "rivers"];

/** Points looked at along each side of the view to find what is in it. */
const LOOKS = 10;

/** Views wider than this (a hemisphere) are drawn with fewer points: `thinned`. */
const WIDE = 2.8;
/** How far apart those points are at the least, in degrees: a pixel on a world a thousand wide. */
const APART = 0.35;

/**
 * A line without the points close to the one before; its ends stay, and a ring
 * keeps the four it needs. The same border may lose others on each side of it:
 * by less than can be seen on such a map.
 */
function thinned(line: readonly Position[]): Position[] {
  const kept: Position[] = [];
  for (const [i, point] of line.entries()) {
    const last = kept.at(-1);
    if (
      last === undefined ||
      i === line.length - 1 ||
      Math.abs(point[0] - last[0]) + Math.abs(point[1] - last[1]) >= APART
    )
      kept.push(point);
  }
  return kept.length >= 4 ? kept : [...line];
}

/** An item with fewer points. */
function coarser(item: SourceItem): SourceItem {
  const { geometry } = item;
  if (geometry === null || geometry.type === "Point") return item;
  if (geometry.type === "MultiLineString")
    return {
      ...item,
      geometry: { ...geometry, coordinates: geometry.coordinates.map(thinned) },
    };
  const coordinates = geometry.coordinates.map((polygon) => polygon.map(thinned));
  return { ...item, geometry: { ...geometry, coordinates } };
}

/** An item, with the pieces of its shape and the rectangle of the globe each is in. */
interface Prepared {
  readonly item: SourceItem;
  readonly pieces: readonly { readonly box: DegreeBox; readonly shape: unknown }[];
}

/** The rectangle of the globe a line or a ring is in; east is past 180 across the date line. */
function boxOf(line: readonly Position[]): DegreeBox {
  let [x, south] = line[0]!;
  let [west, east, north] = [x, x, south];
  for (let i = 1; i < line.length; i++) {
    const step = line[i]![0] - line[i - 1]![0];
    x += step > 180 ? step - 360 : step < -180 ? step + 360 : step;
    west = Math.min(west, x);
    east = Math.max(east, x);
    south = Math.min(south, line[i]![1]);
    north = Math.max(north, line[i]![1]);
  }
  // So wide that it may go round a pole: then it can be anywhere.
  return east - west >= 180 ? [-180, -90, 180, 90] : [west, south, east, north];
}

function meet(a: DegreeBox, b: DegreeBox): boolean {
  if (b[1] > a[3] || b[3] < a[1]) return false;
  const [wide, other] = [a[2] - a[0], b[2] - b[0]];
  const from = (((b[0] - a[0]) % 360) + 360) % 360;
  return from <= wide || 360 - from <= other;
}

function prepare(item: SourceItem): Prepared {
  const { geometry } = item;
  if (geometry === null || geometry.type === "Point") return { item, pieces: [] };
  const pieces =
    geometry.type === "MultiPolygon"
      ? geometry.coordinates.map((shape) => ({ box: boxOf(shape[0]!), shape }))
      : geometry.coordinates.map((shape) => ({ box: boxOf(shape), shape }));
  return { item, pieces };
}

export class Drafter {
  readonly #source: WorldSource;
  readonly #layers: ReadonlyMap<string, readonly Prepared[]>;
  /** The same for the widest views. */
  readonly #wide: ReadonlyMap<string, readonly Prepared[]>;

  private constructor(
    source: WorldSource,
    layers: ReadonlyMap<string, readonly Prepared[]>,
    wide: ReadonlyMap<string, readonly Prepared[]>,
  ) {
    this.#source = source;
    this.#layers = layers;
    this.#wide = wide;
  }

  /** `read` gives the bytes of a data file. */
  static async load(read: (file: URL) => Promise<Uint8Array>): Promise<Drafter> {
    const source = new WorldSource(read);
    const all = await source.layers({
      box: [-180, -90, 180, 90],
      width: Infinity,
      rank: Infinity,
      languages: [],
      level: "110m",
    });
    const layers = new Map<string, Prepared[]>();
    const wide = new Map<string, Prepared[]>();
    for (const [layer, items] of all)
      if (LAYERS.includes(layer)) {
        layers.set(layer, items.map(prepare));
        wide.set(
          layer,
          items.map((item) => prepare(coarser(item))),
        );
      }
    return new Drafter(source, layers, wide);
  }

  /**
   * The draft of a view, `hasGrid` for a map that shows the grid. Takes some
   * milliseconds, the most for the whole world.
   */
  draft(view: MapWindow, aspect: number, hasGrid = false): MapCut | null {
    const box = boundsOf(view, aspect, LOOKS);
    const layers = new Map<string, SourceItem[]>();
    for (const [layer, items] of view.width > WIDE ? this.#wide : this.#layers)
      layers.set(
        layer,
        items.map(({ item, pieces }) => {
          const seen = pieces.filter((piece) => meet(box, piece.box));
          // Not in view, but its colour may be wanted (`makeCut`).
          if (seen.length === 0) return { ...item, geometry: null };
          if (seen.length === pieces.length) return item;
          const geometry = {
            type: item.geometry!.type,
            coordinates: seen.map(({ shape }) => shape),
          } as SourceGeometry;
          return { ...item, geometry };
        }),
      );
    return draftCut(
      { view, aspect, languages: [] },
      {
        data: this.#source.data,
        sources: this.#source.sources,
        recognitions: [],
        layers,
      },
      box,
      hasGrid,
    );
  }
}
