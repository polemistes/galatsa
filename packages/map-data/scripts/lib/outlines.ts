// SPDX-License-Identifier: GPL-3.0-or-later

// The fine outlines of the disputed areas that have a border on land, for maps of small
// areas (docs/adr/0090-fine-borders.md). They are made of OpenStreetMap's lines, and
// are therefore under its licence, the ODbL: they lie in a file of their own.
//
// sources/outlines.json says for each area which lines it lies inside. Areas that lie
// near each other are laid over each other (overlay.ts), so that two of them share
// their border exactly. Out at sea an outline goes on as OpenStreetMap has it, along the
// territorial waters: the coast is that of the map the outline is used on.

import type { LayerFile, Item } from "./write.ts";
import { type Box, joinBoxes, boxOf } from "./boxes.ts";
import { Points, toSteps } from "./grid.ts";
import type { OsmLines, OsmPoint, OsmQuery } from "./osm.ts";
import {
  insidePolygon,
  overlay,
  type Overlay,
  type SourceArea,
  type SourcePolygon,
} from "./overlay.ts";
import { thin } from "./thin.ts";
import { arcsOf, polygonsOf, ringPoints } from "./topology.ts";

export interface OutlinesFile {
  readonly queries: readonly OsmQuery[];
  /** The areas with an outline. Where two would lie over each other, the first has it. */
  readonly areas: readonly OutlineSource[];
}

interface OutlineSource {
  readonly id: string;
  /** Inside one of these relations; without any, anywhere. */
  readonly inside?: readonly number[];
  /** And inside one of these as well. */
  readonly within?: readonly number[];
  /** And in a rectangle: west, south, east and north. */
  readonly box?: readonly [number, number, number, number];
  /** Relations that are lines and go round nothing. */
  readonly lines?: readonly number[];
  /** Lines of our own, where those have a gap. */
  readonly own?: readonly (readonly OsmPoint[])[];
  /** Only the pieces that the lines divide it in which these places are in. */
  readonly at?: readonly OsmPoint[];
  readonly note?: string;
}

/**
 * Points whose triangle is smaller than this are left out (square kilometres): a line is
 * then seldom more than 5 metres from where it was, a pixel of a map 10 km wide.
 */
const LEAST = 0.0001;

const LAST_LATITUDE = 89.999;

type Step = readonly [x: number, y: number];

const inSteps = ([longitude, latitude]: OsmPoint): Step => [
  toSteps(longitude),
  toSteps(latitude),
];

/** Lines joined end to end into rings; throws where an end is left. */
export function joinRings(lines: readonly (readonly OsmPoint[])[]): OsmPoint[][] {
  const word = ([x, y]: OsmPoint): string => `${x} ${y}`;
  const ends = new Map<string, Set<number>>();
  for (const [index, line] of lines.entries())
    for (const end of [line[0]!, line.at(-1)!]) {
      const list = ends.get(word(end)) ?? new Set();
      ends.set(word(end), list.add(index));
    }
  const done = new Set<number>();
  const rings: OsmPoint[][] = [];
  for (const [index, first] of lines.entries()) {
    if (done.has(index)) continue;
    done.add(index);
    const ring = [...first];
    while (word(ring[0]!) !== word(ring.at(-1)!)) {
      const end = word(ring.at(-1)!);
      const next = [...ends.get(end)!].find((other) => !done.has(other));
      if (next === undefined) throw new Error(`A ring ends at ${end}.`);
      done.add(next);
      const line = lines[next]!;
      const onward = word(line[0]!) === end ? line : line.toReversed();
      for (const point of onward.slice(1)) ring.push(point);
    }
    rings.push(ring);
  }
  return rings;
}

/** Rings as polygons with holes, whatever way round they run: one in another is a hole. */
export function nested(rings: readonly (readonly Step[])[]): SourcePolygon[] {
  const holds = (outer: readonly Step[], inner: readonly Step[]): boolean =>
    outer !== inner && insidePolygon([outer], ...middleOf(inner));
  const around = rings.map((ring) => rings.filter((other) => holds(other, ring)));
  return rings.flatMap((ring, index) => {
    if (around[index]!.length % 2 === 1) return [];
    const holes = rings.filter(
      (_, other) =>
        around[other]!.length === around[index]!.length + 1 &&
        around[other]!.includes(ring),
    );
    return [[ring, ...holes]];
  });
}

/** A place on a ring that is no corner of it: two rings can touch in one. */
const middleOf = ([a, b]: readonly Step[]): Step => [
  (a![0] + b![0]) / 2,
  (a![1] + b![1]) / 2,
];

/** The areas in groups that lie near each other, in the order of the first of each. */
function groups(sources: readonly OutlineSource[], osm: OsmLines): OutlineSource[][] {
  const linesOf = ({ inside = [], lines = [] }: OutlineSource) =>
    [...inside, ...lines].flatMap((id) => osm[id] ?? []);
  const boxes = sources.map((source) => {
    const [xs, ys] = [0, 1].map((i) =>
      linesOf(source).flatMap((l) => l.map((p) => p[i]!)),
    );
    const least = (all: readonly number[]) =>
      all.reduce((a, b) => Math.min(a, b), Infinity);
    const most = (all: readonly number[]) =>
      all.reduce((a, b) => Math.max(a, b), -Infinity);
    return [least(xs!), least(ys!), most(xs!), most(ys!)] as const;
  });
  const group = sources.map((_, index) => index);
  const find = (index: number): number =>
    group[index] === index ? index : find(group[index]!);
  for (const [i, a] of boxes.entries())
    for (const [j, b] of boxes.entries())
      if (i < j && a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]) {
        const [one, other] = [find(i), find(j)];
        group[Math.max(one, other)] = Math.min(one, other);
      }
  return sources.flatMap((_, first) =>
    find(first) === first ? [sources.filter((__, index) => find(index) === first)] : [],
  );
}

/** What an area has at the end: its polygons, as the numbers of points. */
interface Outlined {
  readonly arcs: number[][];
  readonly items: Item[];
}

/** Lays the areas of a group over each other. */
function divide(
  sources: readonly OutlineSource[],
  osm: OsmLines,
  points: Points,
  out: Outlined,
): void {
  const relations = [
    ...new Set(sources.flatMap(({ inside = [], within = [] }) => [...inside, ...within])),
  ];
  const linesOf = (id: number): readonly (readonly OsmPoint[])[] => {
    const lines = osm[id];
    if (!lines) throw new Error(`Relation ${id} is not among those that are asked for.`);
    return lines.map(straightOnTiles);
  };
  const layers = relations.map((id): SourceArea[] => [
    { polygons: nested(joinRings(linesOf(id)).map((ring) => ring.map(inSteps))) },
  ]);
  const open = sources.flatMap(({ lines = [], own = [] }) => [
    ...lines.flatMap(linesOf),
    ...own.map(straightOnTiles),
  ]);
  const faces = overlay(
    layers,
    open.map((line) => line.map(inSteps)),
  );

  const pieces = new Pieces(faces);
  // Of what the lines divide an area in: the pieces that have the places.
  const chosen = sources.map(
    ({ at = [] }) => new Set(at.map((place) => pieces.at(...inSteps(place)))),
  );
  const labels = faces.loops.map(({ labels: inside, start }, loop) =>
    sources.findIndex(({ inside: ids, within, box, at }, index) => {
      const isIn = (id: number): boolean => inside[relations.indexOf(id)] === 0;
      if (ids !== undefined && !ids.some(isIn)) return false;
      if (within !== undefined && !within.some(isIn)) return false;
      if (at !== undefined && !chosen[index]!.has(pieces.of(loop))) return false;
      if (box === undefined) return true;
      const point = faces.from[start >> 1]!;
      const [x, y] = [faces.points.xs[point]!, faces.points.ys[point]!];
      const [west, south, east, north] = box.map(toSteps);
      return x >= west! && x <= east! && y >= south! && y <= north!;
    }),
  );
  gather(
    faces,
    labels,
    sources.map(({ id }) => id),
    points,
    out,
  );
}

/** Adds the areas that the faces are of, by their places in `ids`; -1 is none. */
function gather(
  faces: Overlay,
  labels: readonly number[],
  ids: readonly string[],
  points: Points,
  out: Outlined,
): void {
  const count = faces.from.length;
  const side = (half: 0 | 1): Int32Array =>
    Int32Array.from({ length: count }, (_, s) => labels[faces.loopOf[2 * s + half]!]!);
  const arcs = arcsOf(faces.points, faces.from, faces.to, side(0), side(1));
  const thinned = thin(
    faces.points,
    arcs.map((arc) => arc.points),
    LEAST,
  );
  const first = out.arcs.length;
  const kept = arcs.map((arc, index) => ({ ...arc, points: thinned[index]! }));
  for (const { points: line } of kept)
    out.arcs.push(line.map((p) => points.add(faces.points.xs[p]!, faces.points.ys[p]!)));
  const polygons = polygonsOf(faces.points, kept, (label) => label);
  for (const [index, id] of ids.entries()) {
    const own = polygons.get(index);
    if (!own) throw new Error(`Nothing is inside the lines of ${id}.`);
    const box: Box = joinBoxes(
      own.map(([outer]) => boxOf(faces.points, ringPoints(kept, outer!))),
    );
    out.items.push({
      id,
      class: "disputed",
      rank: 0,
      polygons: own.map((polygon) =>
        polygon.map((ring) => ring.map((ref) => (ref >= 0 ? ref + first : ref - first))),
      ),
      box,
    });
  }
}

/**
 * Which boundaries go round the same face: the one round the outside of it, and those
 * round what lies in it. Each is found by the number of the first.
 */
class Pieces {
  readonly #faces: Overlay;
  readonly #outer: {
    readonly loop: number;
    readonly ring: Step[];
    readonly size: number;
  }[];
  /** For each point, the number of what it hangs together with. */
  readonly #whole: Int32Array;

  constructor(faces: Overlay) {
    this.#faces = faces;
    const { points, from, to, next, loops } = faces;
    this.#outer = loops.flatMap(({ area, start }, loop) => {
      if (area <= 0) return [];
      const ring: Step[] = [];
      let half = start;
      do {
        const point = (half & 1) === 1 ? to[half >> 1]! : from[half >> 1]!;
        ring.push([points.xs[point]!, points.ys[point]!]);
        half = next[half]!;
      } while (half !== start);
      ring.push(ring[0]!);
      return [{ loop, ring, size: area }];
    });
    this.#outer.sort((a, b) => a.size - b.size);
    const whole = Int32Array.from({ length: points.size }, (_, point) => point);
    const find = (point: number): number => {
      while (whole[point] !== point) point = whole[point] = whole[whole[point]!]!;
      return point;
    };
    for (let s = 0; s < from.length; s++) whole[find(from[s]!)] = find(to[s]!);
    this.#whole = whole.map((_, point) => find(point));
  }

  /** The face a place is in; -1 outside them all. */
  at(x: number, y: number, besides = -1): number {
    const { from, loops } = this.#faces;
    const found = this.#outer.find(
      ({ loop, ring }) =>
        this.#whole[from[loops[loop]!.start >> 1]!] !== besides &&
        insidePolygon([ring], x, y),
    );
    return found?.loop ?? -1;
  }

  /** The face a boundary goes round. */
  of(loop: number): number {
    const { points, from, loops } = this.#faces;
    const { area, start } = loops[loop]!;
    if (area > 0) return loop;
    const point = from[start >> 1]!;
    return this.at(points.xs[point]!, points.ys[point]!, this.#whole[point]!);
  }
}

/** The way from one point to the next is straight on a web map, where the tiles are cut. */
function straightOnTiles(line: readonly OsmPoint[]): OsmPoint[] {
  const up = (latitude: number): number =>
    Math.atanh(Math.sin((latitude * Math.PI) / 180));
  const latitude = (y: number): number => (Math.asin(Math.tanh(y)) * 180) / Math.PI;
  const out: OsmPoint[] = [line[0]!];
  for (const [i, [x1, y1]] of line.slice(1).entries()) {
    const [x0, y0] = line[i]!;
    // The straight line between two degrees is then nowhere more than a metre away.
    const pieces = Math.ceil(Math.sqrt(Math.abs((x1 - x0) * (y1 - y0))) / 0.05) || 1;
    for (let n = 1; n < pieces; n++) {
      const t = n / pieces;
      out.push([x0 + (x1 - x0) * t, latitude(up(y0) + (up(y1) - up(y0)) * t)]);
    }
    out.push([x1, y1]);
  }
  return out;
}

/** A box as a ring, that stays off the pole, where all longitudes are one place. */
function ringOf([west, south, east, north]: BoxedArea["boxes"][number]): Step[] {
  const from = Math.max(-LAST_LATITUDE, south);
  return [
    [west, from],
    [west, north],
    [east, north],
    [east, from],
    [west, from],
  ].map(([x, y]) => inSteps([x!, y!]));
}

/** An area that lies between meridians and parallels: west, south, east and north. */
export interface BoxedArea {
  readonly id: string;
  readonly boxes: readonly (readonly [number, number, number, number])[];
}

/**
 * The layer of all of them. The claims in Antarctica have no lines in any map: `boxed` are
 * the numbers they are, our own (areas.json).
 */
export function outlinesLayer(
  { areas }: OutlinesFile,
  osm: OsmLines,
  boxed: readonly BoxedArea[],
): Omit<LayerFile, "data"> {
  const points = new Points(0);
  const out: Outlined = { arcs: [], items: [] };
  for (const group of groups(areas, osm)) divide(group, osm, points, out);
  if (boxed.length > 0) {
    const sides = overlay([
      boxed.map(({ boxes }) => ({ polygons: boxes.map((box) => [ringOf(box)]) })),
    ]);
    const labels = sides.loops.map(({ labels: [area = -1] }) => area);
    const ids = boxed.map(({ id }) => id);
    gather(sides, labels, ids, points, out);
  }
  return {
    layer: "outlines",
    level: "10m",
    classes: [["disputed", "area"]],
    items: out.items.toSorted((a, b) => (a.id! < b.id! ? -1 : 1)),
    arcs: out.arcs,
    points,
    // So that nobody can have the file without it.
    extra: {
      source: "© OpenStreetMap contributors, https://www.openstreetmap.org/copyright",
      license: "ODbL-1.0, https://opendatacommons.org/licenses/odbl/1-0/",
    },
  };
}
