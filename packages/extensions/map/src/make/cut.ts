// SPDX-License-Identifier: GPL-3.0-or-later

// Makes a map's cut (../cut.ts): the world's data for a view, projected, cut
// at the view's edge, with the lines that areas share kept once. Runs in a
// worker (worker.ts) or, in the tests, in Node.

import { deepestPoint } from "@galatsa/core";
import { geoStream, type GeoStream } from "d3-geo";
import { breather } from "../breather.ts";
import {
  Arcs,
  CUT_VERSION,
  FIXED,
  GRID,
  cutOf,
  zoomOf,
  type ArcRef,
  type CutHeader,
  type CutItemData,
  type CutRecognition,
  type MapCut,
} from "../cut.ts";
import type { MapWindow } from "../model.ts";
import { Lines, shareArcs } from "./arcs.ts";
import { piecesOf } from "./pieces.ts";
import { boundsOf, kilometresAcross, projectionOf, type DegreeBox } from "./project.ts";
import type {
  MapSource,
  Position,
  SourceGeometry,
  SourceItem,
  SourceLevel,
} from "./source.ts";
import { writeCut } from "./write.ts";

export interface CutRequest {
  readonly view: MapWindow;
  /** The height of the map divided by its width. */
  readonly aspect: number;
  /** The languages the names are kept in, without repeats. */
  readonly languages: readonly string[];
  /** How fine the data is; default what the view's width asks for. */
  readonly level?: SourceLevel;
  /** Of details fetched from this service, where they are here (fetched-details.ts). */
  readonly details?: string;
  /** Which time they were fetched: what is asked for again then is something else. */
  readonly fetching?: string;
}

/**
 * How far outside the view the cut goes on, in widths of the map, so that the
 * ends of lines and the lines along its edge are outside what is seen.
 */
const MARGIN = 1 / 64;

/**
 * How much smaller things than those shown are in the cut: up to this many
 * doublings of the scale, for a user who asks for more roads and towns than the
 * program chooses (`rank` in ../model.ts) without a new cut.
 */
export const SPARE_RANKS = 3;

/** Layers that are whole or nothing: an area without its neighbour would be a hole in the land. */
const WHOLE: readonly string[] = ["land", "borders", "coast", "provinces"];

/** Layers whose areas can have thousands of rings: they are cut in pieces. */
const IN_PIECES: readonly string[] = ["forest"];

/** An item, and the lines its shape was made into. */
interface Drawn {
  readonly item: SourceItem;
  readonly kind: CutItemData["kind"];
  readonly lines: readonly number[];
  readonly at?: readonly [number, number];
  readonly room?: number;
}

/** The distance between the grid's lines in degrees, for a view of `width` radii: at least six across. */
export function gridStep(width: number): number {
  const across = Math.min(360, (width * 180) / Math.PI);
  const steps = [30, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];
  return steps.find((step) => across / step >= 6) ?? 0.01;
}

/** The meridians and parallels through a rectangle. */
function gridLines(box: DegreeBox, width: number): SourceItem[] {
  const step = gridStep(width);
  const [west, south, east, north] = box;
  const lines: SourceItem[] = [];
  const line = (kind: string, at: (t: number) => Position, from: number, to: number) => {
    // A point every degree at the least: a parallel is no straight line on the globe.
    const count = Math.max(8, Math.ceil(to - from));
    lines.push({
      class: kind,
      geometry: {
        type: "MultiLineString",
        coordinates: [
          Array.from({ length: count + 1 }, (_, i) =>
            at(from + ((to - from) * i) / count),
          ),
        ],
      },
    });
  };
  const whole = east - west >= 360;
  const first = Math.ceil(west / step);
  const last = whole ? first + Math.round(360 / step) - 1 : Math.floor(east / step);
  for (let i = first; i <= last; i++)
    line("meridian", (t) => [i * step, t], Math.max(south, -90), Math.min(north, 90));
  for (let i = Math.ceil(south / step); i <= Math.floor(north / step); i++) {
    const latitude = i * step;
    if (Math.abs(latitude) < 90) line("parallel", (t) => [t, latitude], west, east);
  }
  return lines;
}

/** Projects shapes and gathers them as lines of the grid's steps. */
class Projector {
  readonly lines = new Lines();
  /** The lines and points of the shape being projected. */
  #found: number[] = [];
  #points: [number, number][] = [];
  #rings: number[][] = [];
  #ring: number[] = [];
  #polygon = false;
  #line = false;
  /** Only the rings are wanted, not kept as lines. */
  #aside = false;
  readonly #stream: GeoStream;

  constructor(view: MapWindow, aspect: number, bend?: number) {
    const sink: GeoStream = {
      point: (x, y) => {
        if (!this.#line) this.#points.push([x * GRID, y * GRID]);
        else if (this.#aside) this.#ring.push(x * GRID, y * GRID);
        else this.lines.add(Math.round(x * GRID), Math.round(y * GRID));
      },
      lineStart: () => {
        this.#line = true;
        this.#ring = [];
      },
      lineEnd: () => {
        this.#line = false;
        if (this.#aside) {
          if (this.#ring.length >= 6) this.#rings.push(this.#ring);
          return;
        }
        const line = this.lines.end(this.#polygon);
        if (line !== null) this.#found.push(line);
      },
      polygonStart: () => {
        this.#polygon = true;
      },
      polygonEnd: () => {
        this.#polygon = false;
      },
      sphere: () => {},
    };
    this.#stream = projectionOf(view, aspect, MARGIN, bend).stream(sink);
  }

  /** The lines a shape becomes. */
  shape(geometry: SourceGeometry | { readonly type: "Sphere" }): number[] {
    this.#found = [];
    this.#aside = false;
    geoStream(geometry as Parameters<typeof geoStream>[0], this.#stream);
    return this.#found;
  }

  /** Where a point is; undefined when it is not in the view. */
  point(at: Position): [number, number] | undefined {
    this.#points = [];
    geoStream({ type: "Point", coordinates: at }, this.#stream);
    return this.#points[0];
  }

  /** Keeps a ring, x and y in turn. Its line; none where it is nothing at this grid. */
  keep(ring: readonly number[]): number[] {
    for (let i = 0; i < ring.length; i += 2)
      this.lines.add(Math.round(ring[i]!), Math.round(ring[i + 1]!));
    const line = this.lines.end(true);
    return line === null ? [] : [line];
  }

  /** The rings of an area, not kept. */
  rings(geometry: SourceGeometry): number[][] {
    this.#rings = [];
    this.#aside = true;
    geoStream(geometry as Parameters<typeof geoStream>[0], this.#stream);
    this.#aside = false;
    return this.#rings;
  }
}

const round = (value: number, steps: number): number => Math.round(value * steps) / steps;

/** One item projected; null when none of it is in the view. */
function draw(item: SourceItem, projector: Projector): Drawn | null {
  const { geometry } = item;
  if (geometry === null) return { item, kind: "area", lines: [] };
  if (geometry.type === "Point") {
    const at = projector.point(geometry.coordinates);
    return at === undefined ? null : { item, kind: "point", lines: [], at };
  }
  if (item.nameOnly) {
    const middle = deepestPoint(projector.rings(geometry));
    if (middle === null) return null;
    return {
      item,
      kind: "point",
      lines: [],
      at: [middle.x, middle.y],
      room: middle.room,
    };
  }
  const lines = projector.shape(geometry);
  const kind = geometry.type === "MultiPolygon" ? "area" : "line";
  return lines.length === 0 ? null : { item, kind, lines };
}

/** An area projected, in pieces. */
function drawInPieces(item: SourceItem, projector: Projector): Drawn[] {
  if (item.geometry === null) return [];
  return piecesOf(projector.rings(item.geometry))
    .map((rings) => rings.flatMap((ring) => projector.keep(ring)))
    .filter((lines) => lines.length > 0)
    .map((lines) => ({ item, kind: "area", lines }));
}

/** The countries an area's placements and parties name. */
export function* partiesOf(
  item: Pick<CutItemData, "placements" | "country" | "controlledBy" | "claimedBy">,
): Generator<string> {
  for (const placing of Object.values(item.placements ?? {}))
    if (placing.startsWith("of:")) yield placing.slice(3);
  if (item.country !== undefined) yield item.country;
  yield* item.controlledBy ?? [];
  yield* item.claimedBy ?? [];
}

/** How far a draft's lines may lie from their curves, in widths of the map: a pixel or two. */
const DRAFT_BEND = 0.001;

/** What a cut is made of: what the source has for the view. */
interface Found {
  readonly data: string;
  readonly sources: MapSource["sources"];
  readonly recognitions: readonly CutRecognition[];
  readonly layers: ReadonlyMap<string, readonly SourceItem[]>;
}

/** What a view shows, projected. `refs` are the arcs of each line. */
interface Projected {
  readonly lines: Lines;
  header(refs: readonly (readonly ArcRef[])[]): CutHeader;
}

/** Projects what was found. A generator, that can be left for a while, or for good, between the shapes. */
function* projected(
  { view, aspect, languages }: CutRequest,
  found: Found,
  box: DegreeBox,
  { bend, hasGrid = true }: { readonly bend?: number; readonly hasGrid?: boolean } = {},
): Generator<undefined, Projected> {
  const rank = zoomOf(view.width) + SPARE_RANKS;
  const projector = new Projector(view, aspect, bend);
  const kilometres = kilometresAcross(view, aspect);
  const layers = new Map<string, Drawn[]>();

  // The sea is the whole box, but for a view that goes past the edge of the world.
  const globe = projector.shape({ type: "Sphere" });
  if (!coversWindow(projector.lines, globe, aspect))
    layers.set("sea", [{ item: { geometry: null }, kind: "area", lines: globe }]);

  for (const [name, items] of [
    ...found.layers,
    ["grid", hasGrid ? gridLines(box, view.width) : []],
  ] as const) {
    const list: Drawn[] = [];
    const away = new Map<string, SourceItem>();
    const wanted = new Set<string>();
    for (const item of items) {
      if ((item.rank ?? 0) > rank && !WHOLE.includes(name)) continue;
      yield;
      if (IN_PIECES.includes(name)) {
        list.push(...drawInPieces(item, projector));
        continue;
      }
      const drawn = draw(item, projector);
      if (drawn !== null && item.geometry !== null) {
        list.push(drawn);
        for (const id of partiesOf(item)) wanted.add(id);
      } else if (item.id !== undefined) away.set(item.id, item);
    }
    // A country an area here can be shown as part of, though none of it is in view.
    for (const [id, item] of away)
      if (wanted.has(id)) list.push({ item, kind: "area", lines: [] });
    if (list.length > 0) layers.set(name, list);
  }

  return {
    lines: projector.lines,
    header: (refs) => ({
      v: CUT_VERSION,
      data: found.data,
      sources: found.sources,
      projection: {
        projection: view.projection,
        center: view.center,
        turn: view.turn,
        parallels: view.parallels,
        width: view.width,
        offset: view.offset,
      },
      aspect,
      ...(kilometres === null ? {} : { kilometres }),
      languages,
      recognitions: found.recognitions,
      layers: Object.fromEntries(
        [...layers].map(([name, list]) => [
          name,
          list.map(({ item, kind, lines, at, room }): CutItemData => {
            const { geometry: _, nameOnly: _only, rank: importance, ...facts } = item;
            return {
              ...facts,
              kind,
              ...(importance ? { rank: round(importance, 10) } : {}),
              ...(at === undefined
                ? { arcs: lines.map((line) => refs[line]!) }
                : { at: [Math.round(at[0]), Math.round(at[1])] }),
              ...(room === undefined ? {} : { room: Math.round(room) }),
            };
          }),
        ]),
      ),
    }),
  };
}

/**
 * Makes the bytes of a view's cut. Gives way between the shapes, and gives up
 * there when `signal` says so.
 */
export async function makeCut(
  request: CutRequest,
  source: MapSource,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const { view, aspect, languages, level } = request;
  const box = boundsOf(view, aspect);
  const rank = zoomOf(view.width) + SPARE_RANKS;
  const layers = await source.layers({
    box,
    width: view.width,
    rank,
    languages,
    ...(level === undefined ? {} : { level }),
  });
  signal?.throwIfAborted();
  const recognitions = await source.recognitions(languages);
  const { data, sources } = source;
  const steps = projected(request, { data, sources, recognitions, layers }, box);
  const pause = breather();
  let step = steps.next();
  while (step.done !== true) {
    const turn = pause();
    if (turn !== undefined) {
      await turn;
      signal?.throwIfAborted();
    }
    step = steps.next();
  }
  const { lines, header } = step.value;
  const { arcs, refs } = shareArcs(lines);
  return writeCut(header(refs), arcs);
}

/**
 * A view's cut in memory, at once, from what a source had for the rectangle
 * `box` of the globe: a draft (../drafts.ts). Each line is an arc of its own, with all its points:
 * finding what lines share takes longer than drawing them twice.
 */
export function draftCut(
  request: CutRequest,
  found: Found,
  box: DegreeBox,
  hasGrid: boolean,
): MapCut | null {
  const steps = projected(request, found, box, { bend: DRAFT_BEND, hasGrid });
  let step = steps.next();
  while (step.done !== true) step = steps.next();
  const { lines, header } = step.value;
  const weights = new Uint8Array(lines.size).fill(FIXED - 1);
  const start = Uint32Array.from(lines.start);
  for (let line = 0; line < lines.ring.length; line++) {
    weights[start[line]!] = FIXED;
    weights[start[line + 1]! - 1] = FIXED;
  }
  const arcs = new Arcs(lines.points.slice(0, 2 * lines.size), weights, start);
  return cutOf(header(lines.ring.map((_, line) => [line])), arcs);
}

/** Whether the outline of the globe, cut at the window, is the whole window. */
function coversWindow(lines: Lines, rings: readonly number[], aspect: number): boolean {
  let area = 0;
  for (const ring of rings) {
    const end = lines.start[ring + 1]! - 1;
    for (let i = lines.start[ring]!; i < end; i++)
      area +=
        lines.points[2 * i]! * lines.points[2 * i + 3]! -
        lines.points[2 * i + 2]! * lines.points[2 * i + 1]!;
  }
  const whole = (1 + 2 * MARGIN) * (aspect + 2 * MARGIN) * GRID * GRID;
  return Math.abs(area) / 2 > whole * (1 - 1e-5);
}
