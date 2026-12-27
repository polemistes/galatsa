// SPDX-License-Identifier: GPL-3.0-or-later

// Areas of the globe as rings of places (docs/adr/0084-areas-on-a-map.md): several
// put together to one without the borders between them, with points enough that a
// straight line between two of them lies where the globe has it on every map, and
// no more than a shape can have. Whatever has areas in degrees can use it.

import type { Position } from "./source.ts";

/** Places one after another; the last is not the first again. The area is on the right of the way. */
export type GeoRing = readonly Position[];

/** The map data's own grid: places that are the same there have the same number here. */
const STEPS = 10_000_000;
const RADIANS = Math.PI / 180;

/** A place as one number: 180 degrees west and east are the same. */
export function placeOf([longitude, latitude]: Position): number {
  const x = Math.round((longitude * STEPS) / 360);
  const y = Math.round((latitude * STEPS) / 360);
  return (((x % STEPS) + STEPS) % STEPS) * STEPS + y + STEPS / 2;
}

// ---------------------------------------------------------------------------
// One area of several
// ---------------------------------------------------------------------------

/** The sides of some rings, those that two of them run along in turn taken out. */
class Sides {
  readonly #numbers = new Map<number, number>();
  readonly places: Position[] = [];
  /** The sides there are left, by where they start: where they end, one or more. */
  readonly from = new Map<number, number[]>();
  /** Two areas run the same way along a side: they lie over each other. */
  isOverlapping = false;

  add(ring: readonly Position[]): void {
    const line = ring.map((place) => this.#numberOf(place));
    line.forEach((a, i) => {
      const b = line[(i + 1) % line.length]!;
      if (a === b) return;
      const back = this.from.get(b);
      const at = back?.indexOf(a) ?? -1;
      if (at >= 0) {
        back!.splice(at, 1);
        if (back!.length === 0) this.from.delete(b);
        return;
      }
      const there = this.from.get(a);
      if (there === undefined) this.from.set(a, [b]);
      else {
        if (there.includes(b)) this.isOverlapping = true;
        there.push(b);
      }
    });
  }

  #numberOf(place: Position): number {
    const key = placeOf(place);
    const known = this.#numbers.get(key);
    if (known !== undefined) return known;
    this.#numbers.set(key, this.places.length);
    this.places.push(place);
    return this.places.length - 1;
  }

  /** The rings the sides make. Where several meet in a place, each goes sharply right, so they part there. */
  rings(): Position[][] {
    const { places, from } = this;
    const out: Position[][] = [];
    for (const start of [...from.keys()])
      while (from.has(start)) {
        const ring: number[] = [start];
        let before = -1;
        let here = start;
        do {
          const ends = from.get(here);
          // Not of rings: sides that lead nowhere.
          if (ends === undefined) break;
          const next = this.#rightmost(before, here, ends);
          ends.splice(ends.indexOf(next), 1);
          if (ends.length === 0) from.delete(here);
          before = here;
          here = next;
          if (here !== start) ring.push(here);
        } while (here !== start);
        if (ring.length > 2) out.push(ring.map((i) => places[i]!));
      }
    return out;
  }

  #rightmost(before: number, here: number, ends: readonly number[]): number {
    if (ends.length === 1 || before < 0) return ends[0]!;
    const { places } = this;
    const [x, y] = places[here]!;
    const across = Math.cos(y * RADIANS);
    const way = (to: number): number => {
      const [toX, toY] = places[to]!;
      const dx = toX - x - 360 * Math.round((toX - x) / 360);
      return Math.atan2(toY - y, dx * across);
    };
    const back = way(before);
    /** How far round from the way back, against the clock: the least is the sharpest right turn. */
    const turn = (to: number): number => {
      const angle = way(to) - back;
      return angle <= 0 ? angle + 2 * Math.PI : angle;
    };
    return ends.reduce((best, to) => (turn(to) < turn(best) ? to : best));
  }
}

/**
 * Areas as one, without the borders they share. Each group is areas that lie beside
 * each other, as the countries do, or the provinces. Two groups that lie over each
 * other (a province and the disputed area that is a part of it) stay two parts.
 */
export function joined(groups: readonly (readonly GeoRing[])[]): Position[][] {
  const filled = groups.filter((group) => group.length > 0);
  if (filled.length > 1) {
    const all = new Sides();
    for (const ring of filled.flat()) all.add(ring);
    if (!all.isOverlapping) return all.rings();
  }
  return filled.flatMap((group) => {
    const own = new Sides();
    for (const ring of group) own.add(ring);
    return own.rings();
  });
}

// ---------------------------------------------------------------------------
// Points enough, and not too many
// ---------------------------------------------------------------------------

type Vector = readonly [number, number, number];

const vectorOf = ([longitude, latitude]: Position): Vector => {
  const [l, p] = [longitude * RADIANS, latitude * RADIANS];
  return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
};
const between = (a: Vector, b: Vector): Vector => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
const lengthOf = (v: Vector): number => Math.hypot(v[0], v[1], v[2]);

/**
 * How far apart two points may be, in radians (110 km). The globe has the shortest
 * way between them, and a shape a straight line: on a map of a continent that is a
 * tenth of a pixel for a side as long as this.
 */
const LONGEST = RADIANS;

/** Points between two places that are far apart, on the shortest way between them. */
export function pointsBetween(from: Position, to: Position): Position[] {
  const [a, b] = [vectorOf(from), vectorOf(to)];
  const far = 2 * Math.asin(Math.min(1, lengthOf(between(a, b)) / 2));
  const count = Math.ceil(far / LONGEST);
  // Two places that are right behind each other have no shortest way.
  if (count < 2 || far > Math.PI - 1e-6) return [];
  const out: Position[] = [];
  for (let k = 1; k < count; k++) {
    const [s, t] = [
      Math.sin(far * (1 - k / count)) / Math.sin(far),
      Math.sin((far * k) / count) / Math.sin(far),
    ];
    const [x, y, z] = [0, 1, 2].map((n) => s * a[n]! + t * b[n]!) as [
      number,
      number,
      number,
    ];
    out.push([Math.atan2(y, x) / RADIANS, Math.atan2(z, Math.hypot(x, y)) / RADIANS]);
  }
  return out;
}

/** A ring with points between those that are far apart, on the shortest way between them. */
export function withPoints(ring: GeoRing): Position[] {
  return ring.flatMap((place, i): Position[] => [
    place,
    ...pointsBetween(place, ring[(i + 1) % ring.length]!),
  ]);
}

/** How far a point is from the straight line between two others. */
function offLine(p: Vector, a: Vector, b: Vector): number {
  const line = between(a, b);
  const to = between(a, p);
  const long = lengthOf(line) ** 2;
  const along =
    long === 0 ? 0 : (to[0] * line[0] + to[1] * line[1] + to[2] * line[2]) / long;
  const t = Math.max(0, Math.min(1, along));
  return lengthOf(
    between([a[0] + t * line[0], a[1] + t * line[1], a[2] + t * line[2]], p),
  );
}

/** A ring with how far off the line would be without each of its points, in radii of the globe. */
interface Weighed {
  readonly ring: GeoRing;
  readonly offs: Float64Array;
  /** The same, the largest first. */
  readonly sorted: Float64Array;
  /** Half of how far it reaches: how far an edge there is from nothing, without the ring. */
  readonly reach: number;
}

/**
 * The points are found in the order they matter: of those between two that are kept,
 * the one farthest from the line between them (D. H. Douglas and T. K. Peucker,
 * "Algorithms for the reduction of the number of points required to represent a
 * digitized line or its caricature", Cartographica 10, 1973). The area a point spans,
 * which the map's own lines go by (thin.ts), lets go of long, thin inlets: with as many
 * points, Norway's outline was seven times as far off at the most.
 */
function weighed(ring: GeoRing): Weighed {
  const vectors = ring.map(vectorOf);
  const n = vectors.length;
  const offs = new Float64Array(n);
  offs[0] = Infinity;
  let far = 0;
  let reach = 0;
  for (let i = 1; i < n; i++) {
    const away = lengthOf(between(vectors[0]!, vectors[i]!));
    if (away > reach) [far, reach] = [i, away];
  }
  const parts: [from: number, to: number, most: number][] = [];
  if (far > 0) {
    offs[far] = reach;
    parts.push([0, far, reach], [far, n, reach]);
  }
  for (let part = parts.pop(); part !== undefined; part = parts.pop()) {
    const [from, to, most] = part;
    const [a, b] = [vectors[from]!, vectors[to % n]!];
    let [at, away] = [-1, -1];
    for (let i = from + 1; i < to; i++) {
      const off = offLine(vectors[i]!, a, b);
      if (off > away) [at, away] = [i, off];
    }
    if (at < 0) continue;
    // Never more than the point it is found after: then those over any limit are a line by themselves.
    const off = Math.min(most, away);
    offs[at] = off;
    parts.push([from, at, off], [at, to, off]);
  }
  return { ring, offs, sorted: offs.slice().sort().reverse(), reach: reach / 2 };
}

/** The fewest points of a ring that is there at all. */
const FEWEST = 4;

/** How many points of a ring are kept with a limit; none of one that does not reach so far itself. */
function keptOf({ sorted, reach, ring }: Weighed, limit: number): number {
  if (reach <= limit) return 0;
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]! > limit) low = middle + 1;
    else high = middle;
  }
  return Math.min(ring.length, Math.max(FEWEST, low));
}

export interface Thinned {
  readonly rings: Position[][];
  /** How far from the line it was what was left out lies at the most, in radii of the globe. */
  readonly off: number;
}

/**
 * Rings with no more than `most` points in all: the points that matter least are
 * left out, and the islands that are no larger than what such a point makes.
 */
export function thinned(rings: readonly GeoRing[], most: number): Thinned {
  if (rings.reduce((sum, ring) => sum + ring.length, 0) <= most)
    return { rings: rings.map((ring) => [...ring]), off: 0 };
  const all = rings.map(weighed);
  // Between nothing left out and all but the largest ring: the least limit that is enough.
  const largest = all.reduce((sum, { reach }) => Math.max(sum, reach), 0);
  let [low, high] = [1e-12, Math.max(largest * (1 - 1e-9), 1e-11)];
  for (let i = 0; i < 80 && high / low > 1.0001; i++) {
    const middle = Math.sqrt(low * high);
    const count = all.reduce((sum, ring) => sum + keptOf(ring, middle), 0);
    if (count > most) low = middle;
    else high = middle;
  }
  const out = all.flatMap((one): Position[][] => {
    const { ring, offs, sorted } = one;
    const count = keptOf(one, high);
    if (count === 0) return [];
    // A small ring has some that matter less: of those that are alike, the first.
    const least = Math.min(high, sorted[count - 1]!);
    let room = count;
    return [
      ring.filter((_, i) => {
        const off = offs[i]!;
        if (room === 0 || !(off > high || (count <= FEWEST && off >= least)))
          return false;
        room--;
        return true;
      }),
    ];
  });
  return { rings: out, off: high };
}
