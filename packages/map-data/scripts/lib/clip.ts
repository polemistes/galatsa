// SPDX-License-Identifier: GPL-3.0-or-later

// Lays millions of short lines over each other, to have the forest that is on land and
// not in a lake. The shores are then the very lines that the layers of land and lakes
// have, so that nothing gapes and nothing lies in the water.
//
// The lines are divided where they meet as in overlay.ts. But a layer here is only
// inside or outside, and that is counted: a face is one deeper inside than the face on
// the other side of a line that has the layer on its right. The count is right however
// the points are moved to the grid, since closed lines stay closed.

import { findCuts, nextHalves, POINT_TOLERANCE } from "./overlay.ts";
import { Points, STEPS, wrap } from "./grid.ts";
import {
  type Arc,
  arcsOf,
  type PolygonRefs,
  ringMeasure,
  ringPoints,
  ringsOf,
} from "./topology.ts";

/** A line in steps, with what it is the edge of on its right. Together they are closed. */
export type Edge = readonly (readonly [x: number, y: number])[];

/** The size of the cells segments are looked for in: most here are shorter. */
const CELL = 4000;
/** How wide the strips from pole to pole are in which segments are looked for. */
const STRIP = 1000;

interface Segments {
  readonly from: number[];
  readonly to: number[];
  /** Per layer: how much deeper inside it is on the right than on the left. */
  readonly deeper: number[][];
  readonly index: Map<number, number>;
}

/** The lines round what `wanted` says yes to, given which layers a face is inside. */
export function edgesWhere(
  layers: readonly Iterable<Edge>[],
  wanted: (inside: readonly boolean[]) => boolean,
): { readonly points: Points; readonly arcs: Arc[] } {
  const points = new Points(POINT_TOLERANCE);
  let segments = noSegments(layers.length);
  for (const [layer, edges] of layers.entries()) {
    for (const edge of edges) {
      let previous = points.add(...edge[0]!);
      for (let i = 1; i < edge.length; i++) {
        const point = points.add(...edge[i]!);
        addSegment(segments, previous, point, (n) => (n === layer ? 1 : 0));
        previous = point;
      }
    }
  }
  for (let round = 0; ; round++) {
    if (round === 20) throw new Error("The lines do not settle.");
    const cuts = findCuts(segments, points, CELL);
    if (cuts.size === 0) break;
    const divided = noSegments(layers.length);
    for (let s = 0; s < segments.from.length; s++) {
      const deeper = (layer: number): number => segments.deeper[layer]![s]!;
      let previous = segments.from[s]!;
      for (const point of [...(cuts.get(s) ?? []), segments.to[s]!]) {
        addSegment(divided, previous, point, deeper);
        previous = point;
      }
    }
    segments = divided;
  }
  const from = Int32Array.from(segments.from);
  const to = Int32Array.from(segments.to);
  const depths = depthsOf(points, from, to, segments.deeper);
  const isWanted = (half: number): number =>
    wanted(depths.map((depth) => depth[half]! > 0)) ? 0 : -1;
  const left = Int32Array.from(from, (_, s) => isWanted(2 * s));
  const right = Int32Array.from(from, (_, s) => isWanted(2 * s + 1));
  return { points, arcs: arcsOf(points, from, to, left, right) };
}

const noSegments = (layers: number): Segments => ({
  from: [],
  to: [],
  deeper: Array.from({ length: layers }, () => []),
  index: new Map(),
});

/** Adds a segment, or what it says to the one that is there. */
function addSegment(
  segments: Segments,
  a: number,
  b: number,
  deeper: (layer: number) => number,
): void {
  if (a === b) return;
  const key = Math.min(a, b) * 2 ** 26 + Math.max(a, b);
  let index = segments.index.get(key);
  if (index === undefined) {
    index = segments.from.length;
    segments.index.set(key, index);
    segments.from.push(Math.min(a, b));
    segments.to.push(Math.max(a, b));
    for (const list of segments.deeper) list.push(0);
  }
  for (const [layer, list] of segments.deeper.entries()) {
    list[index]! += a < b ? deeper(layer) : -deeper(layer);
  }
}

/** Per layer, how deep inside it the face on the left of each half of a segment is. */
function depthsOf(
  points: Points,
  from: Int32Array,
  to: Int32Array,
  deeper: readonly (readonly number[])[],
): Int8Array[] {
  // The halves round each face.
  const next = nextHalves(from, to, points);
  const faceOf = new Int32Array(next.length).fill(-1);
  const starts: number[] = [];
  for (let start = 0; start < next.length; start++) {
    if (faceOf[start] !== -1) continue;
    let half = start;
    do {
      faceOf[half] = starts.length;
      half = next[half]!;
    } while (half !== start);
    starts.push(start);
  }

  const strips = new Strips(points, from, to);
  /** How deep it is just north of the middle of a segment: count down from the pole. */
  const northOf = (segment: number): number[] => {
    const depth = deeper.map(() => 0);
    for (const { s, isEast } of strips.above(segment)) {
      for (const [layer, list] of deeper.entries()) {
        depth[layer]! += isEast ? list[s]! : -list[s]!;
      }
    }
    return depth;
  };

  const known = new Uint8Array(starts.length);
  const depths = deeper.map(() => new Int8Array(starts.length));
  for (let first = 0; first < starts.length; first++) {
    if (known[first]) continue;
    // One face of this group of lines, from the pole; the others from their neighbours.
    let half = starts[first]!;
    while (points.dx(from[half >> 1]!, to[half >> 1]!) === 0) half = next[half]!;
    const segment = half >> 1;
    const isEast = points.dx(from[segment]!, to[segment]!) > 0;
    const face = faceOf[isEast ? 2 * segment : 2 * segment + 1]!;
    for (const [layer, depth] of northOf(segment).entries()) depths[layer]![face] = depth;
    known[face] = 1;
    const open = [face];
    for (let one = open.pop(); one !== undefined; one = open.pop()) {
      const start = starts[one]!;
      let at = start;
      do {
        const other = faceOf[at ^ 1]!;
        if (!known[other]) {
          known[other] = 1;
          for (const [layer, list] of deeper.entries()) {
            const more = (at & 1) === 0 ? list[at >> 1]! : -list[at >> 1]!;
            depths[layer]![other] = depths[layer]![one]! + more;
          }
          open.push(other);
        }
        at = next[at]!;
      } while (at !== start);
    }
  }
  return depths.map((depth) => Int8Array.from(faceOf, (face) => depth[face]!));
}

/** Segments by longitude, to look from one towards the pole. */
class Strips {
  readonly #points: Points;
  readonly #from: Int32Array;
  readonly #to: Int32Array;
  readonly #strips: number[][] = Array.from({ length: STEPS / STRIP }, () => []);

  constructor(points: Points, from: Int32Array, to: Int32Array) {
    this.#points = points;
    this.#from = from;
    this.#to = to;
    for (let s = 0; s < from.length; s++) {
      const x = points.xs[from[s]!]!;
      const dx = points.dx(from[s]!, to[s]!);
      const last = Math.floor(Math.max(x, x + dx) / STRIP);
      for (let strip = Math.floor(Math.min(x, x + dx) / STRIP); strip <= last; strip++) {
        this.#at(strip).push(s);
      }
    }
  }

  #at(strip: number): number[] {
    const count = this.#strips.length;
    return this.#strips[((strip % count) + count) % count]!;
  }

  /** The segments straight north of the middle of one, and which way they go. */
  above(segment: number): { s: number; y: number; isEast: boolean }[] {
    const points = this.#points;
    const a = this.#from[segment]!;
    const px = points.xs[a]! + points.dx(a, this.#to[segment]!) / 2;
    const py = points.ys[a]! + points.dy(a, this.#to[segment]!) / 2;
    const found = [];
    for (const s of this.#at(Math.floor(px / STRIP))) {
      if (s === segment) continue;
      const b = this.#from[s]!;
      const x = wrap(points.xs[b]! - px);
      const dx = points.dx(b, this.#to[s]!);
      if (x > 0 === x + dx > 0) continue;
      const y = points.ys[b]! + (points.dy(b, this.#to[s]!) * -x) / dx;
      if (y > py) found.push({ s, y, isEast: dx > 0 });
    }
    return found;
  }
}

/**
 * The polygons of an area with tens of thousands of holes, the largest first. The area
 * is on the right of every arc that has it there, and none of it lies round a pole.
 */
export function polygonsWithHoles(points: Points, arcs: readonly Arc[]): PolygonRefs[] {
  const refs = [...arcs.keys()].map((index) =>
    arcs[index]!.right >= 0 ? index : ~index,
  );
  const rings = ringsOf(points, arcs, refs).map((ring) => {
    const list = ringPoints(arcs, ring);
    return { ring, list, area: ringMeasure(points, list).area };
  });
  // Every segment of every ring, as the ring goes: the area is on its right.
  const from: number[] = [];
  const to: number[] = [];
  const ringOf: number[] = [];
  /** Of each hole, a segment high up on it with the area to its north. */
  const highest = new Map<number, number>();
  for (const [index, { list, area }] of rings.entries()) {
    let high = -Infinity;
    for (let i = 1; i < list.length; i++) {
      const [a, b] = [list[i - 1]!, list[i]!];
      const middle = points.ys[a]! + points.dy(a, b) / 2;
      if (area > 0 && points.dx(a, b) < 0 && middle > high) {
        high = middle;
        highest.set(index, from.length);
      }
      from.push(a);
      to.push(b);
      ringOf.push(index);
    }
  }
  const strips = new Strips(points, Int32Array.from(from), Int32Array.from(to));
  // The nearest ring north of a hole has the same area on this side: it is the ring
  // round it, or another hole with the same ring round it.
  const together = rings.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (together[root] !== root) root = together[root]!;
    for (let i = index; i !== root;) [i, together[i]] = [together[i]!, root];
    return root;
  };
  for (const [hole, segment] of highest) {
    let inHole = false;
    for (const { s } of strips.above(segment).sort((a, b) => a.y - b.y)) {
      const other = ringOf[s]!;
      if (other === hole) inHole = !inHole;
      else if (!inHole) {
        together[find(hole)] = find(other);
        break;
      }
    }
  }
  const outer = new Map<number, number>();
  for (const [index, { area }] of rings.entries()) {
    if (area >= 0) continue;
    if (outer.has(find(index))) throw new Error("Two rings are round the same area.");
    outer.set(find(index), index);
  }
  const polygons = new Map(
    [...outer.values()].map((index) => [index, [rings[index]!.ring]]),
  );
  for (const hole of highest.keys()) {
    const parent = outer.get(find(hole));
    if (parent === undefined) throw new Error("A hole lies in no ring of its area.");
    polygons.get(parent)!.push(rings[hole]!.ring);
  }
  return [...polygons]
    .sort(([a], [b]) => rings[a]!.area - rings[b]!.area || a - b)
    .map(([, polygon]) => polygon);
}
