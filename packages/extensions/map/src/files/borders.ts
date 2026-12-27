// SPDX-License-Identifier: GPL-3.0-or-later

// Areas that lie beside each other, made simpler together
// (docs/adr/0086-importing-map-files.md). Made simpler one by one, two neighbours let go
// of different points, and there is a gap between them, or they lie over each other.
// So the outlines are first parted where three areas meet, as in TopoJSON, into arcs
// that two neighbours have between them, and what matters least is let go of in each
// arc once, for both. Which areas have an arc between them also says which are to have
// different colours.

import type { Position } from "../make/source.ts";

export interface Limits {
  /** The most points one area may have. */
  readonly each: number;
  /** The most all of them may have together. */
  readonly all: number;
}

export interface Together {
  /** The rings of each area, in the order the areas came. */
  readonly areas: Position[][][];
  /** The areas each has a border with, by their numbers. */
  readonly beside: ReadonlySet<number>[];
  /** How far from where it was the farthest point lies that was let go of, in radii of the globe. */
  readonly off: number;
}

/** Places are the same within a centimetre. */
const STEPS = 1e7;

/** Numbers places from 0, the same number for the same place. */
class Places {
  readonly x: number[] = [];
  readonly y: number[] = [];
  #slots = new Int32Array(1 << 16).fill(-1);

  numberOf([longitude, latitude]: Position): number {
    // West and east of the date line are the same place.
    const x = Math.round((longitude === -180 ? 180 : longitude) * STEPS);
    const y = Math.round(latitude * STEPS);
    if (2 * this.x.length > this.#slots.length) this.#grow();
    let slot = this.#slotOf(x, y);
    for (;;) {
      const n = this.#slots[slot]!;
      if (n < 0) break;
      if (this.x[n] === x && this.y[n] === y) return n;
      slot = (slot + 1) & (this.#slots.length - 1);
    }
    this.#slots[slot] = this.x.length;
    this.x.push(x);
    this.y.push(y);
    return this.x.length - 1;
  }

  #slotOf(x: number, y: number): number {
    let hash = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
    return (hash ^ (hash >>> 13)) & (this.#slots.length - 1);
  }

  #grow(): void {
    this.#slots = new Int32Array(2 * this.#slots.length).fill(-1);
    for (let n = 0; n < this.x.length; n++) {
      let slot = this.#slotOf(this.x[n]!, this.y[n]!);
      while (this.#slots[slot]! >= 0) slot = (slot + 1) & (this.#slots.length - 1);
      this.#slots[slot] = n;
    }
  }

  at(n: number): Position {
    return [this.x[n]! / STEPS, this.y[n]! / STEPS];
  }

  /** On the unit globe, three numbers for each place. */
  vectors(): Float64Array {
    const out = new Float64Array(3 * this.x.length);
    const radians = Math.PI / 180 / STEPS;
    for (let n = 0; n < this.x.length; n++) {
      const [l, p] = [this.x[n]! * radians, this.y[n]! * radians];
      out[3 * n] = Math.cos(p) * Math.cos(l);
      out[3 * n + 1] = Math.cos(p) * Math.sin(l);
      out[3 * n + 2] = Math.sin(p);
    }
    return out;
  }
}

/** A stretch of outline that one area has, or two have between them. */
interface Arc {
  /** The places along it, by their numbers; of a whole ring, the first is not there again. */
  line: Int32Array;
  readonly isRing: boolean;
  /** The areas that have it, once for each time they do. */
  readonly areas: number[];
  /** It is a part of the largest ring of an area: something of it stays, however small the area is. */
  isKept: boolean;
  /** How far off the line would be without each point, in radii; and the same with the largest first. */
  offs: Float64Array;
  sorted: Float64Array;
}

/** An arc in a ring, the one way or the other. */
interface Use {
  readonly arc: Arc;
  readonly isBack: boolean;
}

/** The arcs some rings are made of. */
class Arcs {
  readonly arcs: Arc[] = [];
  readonly #known = new Map<number, Arc>();
  readonly #count: number;

  constructor(count: number) {
    this.#count = count;
  }

  /** The arc along a line of places, the known one where there is one. */
  use(line: Int32Array, isRing: boolean, area: number): Use {
    const n = line.length;
    // What it begins with, from either end: all that is between two places where
    // three areas meet follows from the first step.
    const key = (a: number, b: number): number => a * this.#count + b;
    const forth = key(line[0]!, line[1]!);
    const back = isRing ? key(line[0]!, line[n - 1]!) : key(line[n - 1]!, line[n - 2]!);
    const isBack = back < forth;
    let arc = this.#known.get(Math.min(forth, back));
    if (arc === undefined || arc.line.length !== n || arc.isRing !== isRing) {
      const way = line.slice();
      if (isBack) (isRing ? way.subarray(1) : way).reverse();
      const none = new Float64Array(0);
      arc = { line: way, isRing, areas: [], isKept: false, offs: none, sorted: none };
      this.#known.set(Math.min(forth, back), arc);
      this.arcs.push(arc);
    }
    arc.areas.push(area);
    return { arc, isBack };
  }
}

/** The places where outlines part: those that have other places beside them in one ring than in another. */
function meetingPlaces(rings: readonly Int32Array[], count: number): Uint8Array {
  const [one, other] = [new Int32Array(count).fill(-1), new Int32Array(count).fill(-1)];
  const isMeeting = new Uint8Array(count);
  for (const ring of rings)
    ring.forEach((place, i) => {
      const before = ring[(i + ring.length - 1) % ring.length]!;
      const after = ring[(i + 1) % ring.length]!;
      const [low, high] = [Math.min(before, after), Math.max(before, after)];
      if (one[place] === -1) [one[place], other[place]] = [low, high];
      else if (one[place] !== low || other[place] !== high) isMeeting[place] = 1;
    });
  return isMeeting;
}

/** The arcs round a ring. */
function parted(
  ring: Int32Array,
  isMeeting: Uint8Array,
): { lines: Int32Array[]; isRing: boolean } {
  const n = ring.length;
  const from = (start: number, length: number): Int32Array =>
    Int32Array.from({ length }, (_, i) => ring[(start + i) % n]!);
  const first = ring.findIndex((place) => isMeeting[place] === 1);
  if (first < 0) {
    // Alone, or all of the way beside another: both begin at the same place.
    let least = 0;
    for (let i = 1; i < n; i++) if (ring[i]! < ring[least]!) least = i;
    return { lines: [from(least, n)], isRing: true };
  }
  const lines: Int32Array[] = [];
  let start = first;
  for (let i = first + 1; i <= first + n; i++)
    if (isMeeting[ring[i % n]!] === 1) {
      lines.push(from(start, i - start + 1));
      start = i;
    }
  return { lines, isRing: false };
}

// ---------------------------------------------------------------------------
// What matters least
// ---------------------------------------------------------------------------

/** More points than this in one arc are first made fewer in a way that cannot take long. */
const LONG = 50_000;

/** An arc without the points that lie closest to the one before. */
function shortened(line: Int32Array, at: Float64Array): Int32Array {
  let out = line;
  const apart = (a: number, b: number): number =>
    Math.hypot(
      at[3 * a]! - at[3 * b]!,
      at[3 * a + 1]! - at[3 * b + 1]!,
      at[3 * a + 2]! - at[3 * b + 2]!,
    );
  // From a metre, twice as far each time.
  for (let least = 1.6e-7; out.length > LONG; least *= 2) {
    let last = line[0]!;
    out = line.filter((place, i) => {
      const stays = i === 0 || i === line.length - 1 || apart(last, place) > least;
      if (stays) last = place;
      return stays;
    });
  }
  return out;
}

/**
 * How far off an arc would be without each of its points: of those between two that
 * are kept, the one farthest from the line between them (Douglas and Peucker, as
 * make/rings.ts has it).
 */
function weigh(arc: Arc, at: Float64Array): void {
  const { line, isRing } = arc;
  const n = line.length;
  const offs = new Float64Array(n);
  offs[0] = Infinity;
  const parts: number[] = [];
  const most: number[] = [];
  if (isRing) {
    let [far, reach] = [0, 0];
    const a = 3 * line[0]!;
    for (let i = 1; i < n; i++) {
      const b = 3 * line[i]!;
      const away = Math.hypot(
        at[b]! - at[a]!,
        at[b + 1]! - at[a + 1]!,
        at[b + 2]! - at[a + 2]!,
      );
      if (away > reach) [far, reach] = [i, away];
    }
    offs[far] = Math.max(reach, offs[far]!);
    parts.push(0, far, far, n);
    most.push(reach, reach);
  } else {
    offs[n - 1] = Infinity;
    parts.push(0, n - 1);
    most.push(Infinity);
  }
  while (parts.length > 0) {
    const [to, from, limit] = [parts.pop()!, parts.pop()!, most.pop()!];
    if (to - from < 2) continue;
    const [a, b] = [3 * line[from]!, 3 * line[to % n]!];
    const [ax, ay, az] = [at[a]!, at[a + 1]!, at[a + 2]!];
    const [dx, dy, dz] = [at[b]! - ax, at[b + 1]! - ay, at[b + 2]! - az];
    const long = dx * dx + dy * dy + dz * dz;
    let [best, off] = [from + 1, -1];
    for (let i = from + 1; i < to; i++) {
      const p = 3 * line[i]!;
      const [px, py, pz] = [at[p]! - ax, at[p + 1]! - ay, at[p + 2]! - az];
      const along = long === 0 ? 0 : (px * dx + py * dy + pz * dz) / long;
      const t = along < 0 ? 0 : along > 1 ? 1 : along;
      const [ex, ey, ez] = [px - t * dx, py - t * dy, pz - t * dz];
      const away = ex * ex + ey * ey + ez * ez;
      if (away > off) [best, off] = [i, away];
    }
    // Never more than the point it is found after: then those over any limit are a line by themselves.
    const own = Math.min(limit, Math.sqrt(off));
    offs[best] = own;
    parts.push(from, best, best, to);
    most.push(own, own);
  }
  arc.offs = offs;
  arc.sorted = offs.slice().sort().reverse();
}

/** The fewest points of an arc that something stays of: with two of them, an area has a size. */
const FEWEST = { ring: 4, open: 3 } as const;

/** How many points of an arc there are with a limit; none of an island no larger than that. */
function countOf({ line, isRing, isKept, sorted }: Arc, limit: number): number {
  if (isRing && !isKept && sorted[1]! / 2 <= limit) return 0;
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]! > limit) low = middle + 1;
    else high = middle;
  }
  const fewest = isRing ? FEWEST.ring : isKept ? FEWEST.open : 2;
  return Math.min(line.length, Math.max(fewest, low));
}

/** The places of an arc that stay with a limit. */
function keptOf(arc: Arc, limit: number): Int32Array {
  const count = countOf(arc, limit);
  if (count === arc.line.length) return arc.line;
  if (count === 0) return new Int32Array(0);
  const { offs, sorted, line } = arc;
  // A small one has some that matter less: of those that are alike, the first.
  const least = Math.min(limit, sorted[count - 1]!);
  let room = count - offs.reduce((sum, off) => sum + (off > least ? 1 : 0), 0);
  return line.filter((_, i) => offs[i]! > least || (offs[i] === least && room-- > 0));
}

/** The least limit that leaves no more than `most` points of some arcs. */
function limitOf(arcs: readonly Arc[], most: number): number {
  const count = (limit: number): number =>
    arcs.reduce((sum, arc) => sum + countOf(arc, limit), 0);
  if (count(-1) <= most) return -1;
  let [low, high] = [1e-12, 2];
  // Of two thousand islands with four points each, no fewer can be had.
  if (count(high) > most) return high;
  for (let i = 0; i < 60 && high / low > 1.0001; i++) {
    const middle = Math.sqrt(low * high);
    if (count(middle) > most) low = middle;
    else high = middle;
  }
  return high;
}

// ---------------------------------------------------------------------------
// All of it
// ---------------------------------------------------------------------------

const boxSize = (ring: readonly Position[]): number => {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ring) {
    [x0, x1] = [Math.min(x0, x), Math.max(x1, x)];
    [y0, y1] = [Math.min(y0, y), Math.max(y1, y)];
  }
  return (x1 - x0) * (y1 - y0);
};

/** Areas with no more points than the limits, still with the same borders between them. */
export function together(
  areas: readonly (readonly (readonly Position[])[])[],
  { each, all }: Limits,
): Together {
  const places = new Places();
  const numbered = areas.map((rings) =>
    rings.map((ring) => {
      const line = Int32Array.from(ring, (place) => places.numberOf(place));
      return line.filter((place, i) => place !== line[(i + 1) % line.length]);
    }),
  );
  const count = places.x.length;
  const isMeeting = meetingPlaces(
    numbered.flat().filter(({ length }) => length > 2),
    count,
  );
  const known = new Arcs(count);
  const uses = numbered.map((rings, area) => {
    const largest = rings.reduce(
      (best, _, k) =>
        boxSize(areas[area]![k]!) > boxSize(areas[area]![best]!) ? k : best,
      0,
    );
    return rings.map((ring, k): Use[] => {
      if (ring.length < 3) return [];
      const { lines, isRing } = parted(ring, isMeeting);
      return lines.map((line) => {
        const use = known.use(line, isRing, area);
        if (k === largest) use.arc.isKept = true;
        return use;
      });
    });
  });
  const beside = areas.map(() => new Set<number>());
  for (const arc of known.arcs)
    for (const a of arc.areas) for (const b of arc.areas) if (a !== b) beside[a]!.add(b);

  const sizes = numbered.map((rings) =>
    rings.reduce((sum, { length }) => sum + length, 0),
  );
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total <= all && sizes.every((size) => size <= each))
    return {
      areas: areas.map((rings) => rings.map((ring) => [...ring])),
      beside,
      off: 0,
    };

  const at = places.vectors();
  const { arcs } = known;
  for (const arc of arcs) {
    arc.line = shortened(arc.line, at);
    weigh(arc, at);
  }
  const everywhere = limitOf(
    arcs.flatMap((arc) => arc.areas.map(() => arc)),
    all,
  );
  const limits = uses.map((rings) =>
    Math.max(
      everywhere,
      limitOf(
        rings.flat().map(({ arc }) => arc),
        each,
      ),
    ),
  );
  // Two that have an arc between them have it as the coarser of them does.
  const kept = new Map(
    arcs.map((arc) => [
      arc,
      keptOf(
        arc,
        arc.areas.reduce((most, area) => Math.max(most, limits[area]!), -1),
      ),
    ]),
  );
  const thinner = uses.map((rings) =>
    rings.flatMap((ring): Position[][] => {
      const line = ring.flatMap(({ arc, isBack }) => {
        const way = [...kept.get(arc)!];
        if (isBack) way.reverse();
        // The next arc begins where this one ends.
        return arc.isRing ? way : way.slice(0, -1);
      });
      return line.length > 2 ? [line.map((n) => places.at(n))] : [];
    }),
  );
  return { areas: thinner, beside, off: Math.max(0, ...limits) };
}

/** Lines with no more points than the limits; each may be in several runs. */
export function thinnedLines(
  lines: readonly (readonly (readonly Position[])[])[],
  { each, all }: Limits,
): { readonly lines: Position[][][]; readonly off: number } {
  const sizes = lines.map((runs) => runs.reduce((sum, { length }) => sum + length, 0));
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total <= all && sizes.every((size) => size <= each))
    return { lines: lines.map((runs) => runs.map((run) => [...run])), off: 0 };
  const places = new Places();
  const numbered = lines.map((runs, i) =>
    runs.map((run): Arc => {
      const line = Int32Array.from(run, (place) => places.numberOf(place));
      const none = new Float64Array(0);
      return { line, isRing: false, areas: [i], isKept: false, offs: none, sorted: none };
    }),
  );
  const at = places.vectors();
  for (const arc of numbered.flat()) {
    arc.line = shortened(arc.line, at);
    weigh(arc, at);
  }
  const everywhere = limitOf(numbered.flat(), all);
  const limits = numbered.map((arcs) => Math.max(everywhere, limitOf(arcs, each)));
  return {
    lines: numbered.map((arcs, i) =>
      arcs.map((arc) => Array.from(keptOf(arc, limits[i]!), (n) => places.at(n))),
    ),
    off: Math.max(0, ...limits),
  };
}

// ---------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------

/**
 * A colour for each area, by number, so that no two with a border between them have the
 * same where `count` is enough; `near` is for files whose borders do not meet: areas
 * that may lie beside each other.
 */
export function tinted(
  beside: readonly ReadonlySet<number>[],
  near: (a: number, b: number) => boolean,
  count: number,
): number[] {
  const tints = beside.map(() => -1);
  const uses = new Array<number>(count).fill(0);
  // Those with the most neighbours first: they are the hardest to find one for.
  const order = beside.map((_, i) => i).sort((a, b) => beside[b]!.size - beside[a]!.size);
  for (const area of order) {
    const cost = uses.map((used) => used / (beside.length + 1));
    tints.forEach((tint, other) => {
      if (tint < 0) return;
      if (beside[area]!.has(other)) cost[tint]! += 1000;
      else if (near(area, other)) cost[tint]! += 1;
    });
    const tint = cost.indexOf(Math.min(...cost));
    tints[area] = tint;
    uses[tint]!++;
  }
  return tints;
}
