// SPDX-License-Identifier: GPL-3.0-or-later

// Arcs and rings: the lines between areas, each once, and the areas made of them.
//
// An arc runs from one place where three or more areas meet to the next, or all the way
// round when no such place is on it. It has one area on each side all along.

import { nextHalves } from "./overlay.ts";
import { Points, STEPS, wrap } from "./grid.ts";

export interface Arc {
  /** Point numbers. An arc that closes on itself ends with the point it starts with. */
  points: number[];
  readonly left: number;
  readonly right: number;
  /** For a border: the kinds it has, and the length of each. */
  readonly kinds?: ReadonlyMap<string, number>;
}

/** Joins the segments whose sides differ into arcs. */
export function arcsOf(
  points: Points,
  from: Int32Array,
  to: Int32Array,
  left: Int32Array,
  right: Int32Array,
): Arc[] {
  const kept: number[] = [];
  for (let s = 0; s < from.length; s++) if (left[s] !== right[s]) kept.push(s);
  const at = new Map<number, number[]>();
  const leave = (point: number, half: number): void => {
    const list = at.get(point);
    if (list) list.push(half);
    else at.set(point, [half]);
  };
  for (const s of kept) {
    leave(from[s]!, 2 * s);
    leave(to[s]!, 2 * s + 1);
  }
  const head = (h: number): number => ((h & 1) === 1 ? from[h >> 1]! : to[h >> 1]!);
  const leftOf = (h: number): number => ((h & 1) === 1 ? right[h >> 1]! : left[h >> 1]!);
  const rightOf = (h: number): number => leftOf(h ^ 1);
  const isNode = (point: number): boolean => {
    const list = at.get(point)!;
    if (list.length !== 2) return true;
    // One comes in as the other goes out: the same areas must be on the same sides.
    return (
      leftOf(list[0]!) !== rightOf(list[1]!) || rightOf(list[0]!) !== leftOf(list[1]!)
    );
  };
  const done = new Uint8Array(from.length);
  const arcs: Arc[] = [];
  const walk = (first: number): void => {
    const start = (first & 1) === 1 ? to[first >> 1]! : from[first >> 1]!;
    const list = [start];
    let half = first;
    for (;;) {
      done[half >> 1] = 1;
      const point = head(half);
      list.push(point);
      if (point === start || isNode(point)) break;
      const pair = at.get(point)!;
      half = pair[0] === (half ^ 1) ? pair[1]! : pair[0]!;
    }
    arcs.push({ points: list, left: leftOf(first), right: rightOf(first) });
  };
  for (const s of kept) {
    if (!done[s] && isNode(from[s]!)) walk(2 * s);
    if (!done[s] && isNode(to[s]!)) walk(2 * s + 1);
  }
  // What is left is closed lines without a node: start at the lowest point of each.
  for (const s of kept) {
    if (done[s]) continue;
    let lowest = 2 * s;
    let half = 2 * s;
    const start = from[s]!;
    const startPoint = (h: number): number => head(h ^ 1);
    do {
      const point = head(half);
      const pair = at.get(point)!;
      half = pair[0] === (half ^ 1) ? pair[1]! : pair[0]!;
      if (before(points, startPoint(half), startPoint(lowest))) lowest = half;
    } while (startPoint(half) !== start);
    walk(lowest);
  }
  return arcs.sort((a, b) => comparePoints(points, a.points, b.points));
}

/**
 * The lines between coarser areas: the arcs whose sides differ after `coarser`, joined
 * where only two of them still meet.
 */
export function joinArcs(
  points: Points,
  arcs: readonly Arc[],
  coarser: (label: number) => number,
): Arc[] {
  const left = (ref: number): number =>
    coarser(ref >= 0 ? arcs[ref]!.left : arcs[~ref]!.right);
  const right = (ref: number): number => left(~ref);
  const leaving = new Map<number, number[]>();
  const kept: number[] = [];
  for (const index of arcs.keys()) {
    if (left(index) === right(index)) continue;
    kept.push(index);
    for (const ref of [index, ~index]) {
      const start = firstPoint(arcs, ref);
      const list = leaving.get(start);
      if (list) list.push(ref);
      else leaving.set(start, [ref]);
    }
  }
  /** The only way on from the end of an arc, when the same areas are beside it. */
  const onward = (ref: number): number | undefined => {
    const others = leaving.get(lastPoint(arcs, ref))!.filter((other) => other !== ~ref);
    const [next] = others;
    if (others.length !== 1 || next === undefined) return undefined;
    return left(next) === left(ref) && right(next) === right(ref) ? next : undefined;
  };
  const done = new Set<number>();
  const joined: Arc[] = [];
  for (const index of kept) {
    if (done.has(index)) continue;
    // Back to where the line starts, or round to here again.
    let first = index;
    for (;;) {
      const back = onward(~first);
      if (back === undefined || ~back === index) break;
      first = ~back;
    }
    const line: number[] = [firstPoint(arcs, first)];
    const kinds = new Map<string, number>();
    let ref: number | undefined = first;
    do {
      const arc: Arc = arcs[ref >= 0 ? ref : ~ref]!;
      done.add(ref >= 0 ? ref : ~ref);
      const list: readonly number[] = ref >= 0 ? arc.points : arc.points.toReversed();
      for (let i = 1; i < list.length; i++) line.push(list[i]!);
      for (const [kind, length] of arc.kinds ?? []) {
        kinds.set(kind, (kinds.get(kind) ?? 0) + length);
      }
      ref = onward(ref);
    } while (ref !== undefined && ref !== first);
    const start = arcs[first >= 0 ? first : ~first]!;
    joined.push({
      points: line,
      left: first >= 0 ? start.left : start.right,
      right: first >= 0 ? start.right : start.left,
      ...(kinds.size > 0 ? { kinds } : {}),
    });
  }
  return joined.sort((a, b) => comparePoints(points, a.points, b.points));
}

function before(points: Points, a: number, b: number): boolean {
  return (points.ys[a]! - points.ys[b]! || points.xs[a]! - points.xs[b]!) < 0;
}

function comparePoints(
  points: Points,
  a: readonly number[],
  b: readonly number[],
): number {
  for (const i of [0, 1]) {
    const difference =
      points.ys[a[i]!]! - points.ys[b[i]!]! || points.xs[a[i]!]! - points.xs[b[i]!]!;
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

/** A ring as arc references: `n` for arc n as it runs, `~n` for the way back. */
export type RingRefs = number[];
/** The outer ring first, then its holes. */
export type PolygonRefs = RingRefs[];

/**
 * The polygons of each area. The area is on the right of every ring, also of holes:
 * outer rings run clockwise, as d3-geo wants them. The largest polygon comes first.
 */
export function polygonsOf(
  points: Points,
  arcs: readonly Arc[],
  areaOfLabel: (label: number) => number,
): Map<number, PolygonRefs[]> {
  // The arcs as segments of their own, from their first step to their last.
  const starts: number[] = [];
  const byArea = new Map<number, number[]>();
  for (const [index, arc] of arcs.entries()) {
    const left = areaOfLabel(arc.left);
    const right = areaOfLabel(arc.right);
    if (left === right) continue;
    for (const [area, ref] of [
      [right, index],
      [left, ~index],
    ] as const) {
      if (area < 0) continue;
      const list = byArea.get(area);
      if (list) list.push(ref);
      else byArea.set(area, [ref]);
    }
    starts.push(index);
  }
  const result = new Map<number, PolygonRefs[]>();
  for (const [area, refs] of [...byArea].sort((a, b) => a[0] - b[0])) {
    result.set(area, nest(points, arcs, ringsOf(points, arcs, refs)));
  }
  return result;
}

const firstPoint = (arcs: readonly Arc[], ref: number): number =>
  ref >= 0 ? arcs[ref]!.points[0]! : arcs[~ref]!.points.at(-1)!;
const lastPoint = (arcs: readonly Arc[], ref: number): number => firstPoint(arcs, ~ref);

/** Joins directed arcs with the area on their right into rings. */
function ringsOf(
  points: Points,
  arcs: readonly Arc[],
  refs: readonly number[],
): RingRefs[] {
  const leaving = new Map<number, number[]>();
  for (const ref of refs) {
    const list = leaving.get(firstPoint(arcs, ref));
    if (list) list.push(ref);
    else leaving.set(firstPoint(arcs, ref), [ref]);
  }
  const direction = (ref: number): number => {
    const list = ref >= 0 ? arcs[ref]!.points : arcs[~ref]!.points;
    const a = ref >= 0 ? list[0]! : list.at(-1)!;
    const b = ref >= 0 ? list[1]! : list.at(-2)!;
    return Math.atan2(points.dy(a, b), points.dx(a, b));
  };
  const used = new Set<number>();
  const rings: RingRefs[] = [];
  for (const first of refs) {
    if (used.has(first)) continue;
    const ring: number[] = [];
    let ref = first;
    for (;;) {
      ring.push(ref);
      used.add(ref);
      const end = lastPoint(arcs, ref);
      const candidates = (leaving.get(end) ?? []).filter(
        (next) => next === first || !used.has(next),
      );
      if (candidates.length === 0) throw new Error("A ring does not close.");
      // The first one against the clock from the way back: the edge of the same corner.
      const back = direction(~ref);
      let best = candidates[0]!;
      let least = Infinity;
      for (const next of candidates) {
        let turn = direction(next) - back;
        if (turn <= 0) turn += 2 * Math.PI;
        if (turn < least) {
          least = turn;
          best = next;
        }
      }
      if (best === first) break;
      ref = best;
    }
    rings.push(ring);
  }
  return rings;
}

/** The points of a ring, the first again at the end. */
export function ringPoints(arcs: readonly Arc[], ring: RingRefs): number[] {
  const result: number[] = [];
  for (const ref of ring) {
    const list = ref >= 0 ? arcs[ref]!.points : arcs[~ref]!.points.toReversed();
    for (let i = result.length === 0 ? 0 : 1; i < list.length; i++) result.push(list[i]!);
  }
  return result;
}

/** Whether a ring goes round the globe, and so round a pole. */
export function ringMeasure(
  points: Points,
  ring: readonly number[],
): { area: number; round: boolean } {
  let area = 0;
  let x = 0;
  let y = 0;
  for (let i = 1; i < ring.length; i++) {
    const dx = points.dx(ring[i - 1]!, ring[i]!);
    const dy = points.dy(ring[i - 1]!, ring[i]!);
    area += (x * dy - y * dx) / 2;
    x += dx;
    y += dy;
  }
  return { area, round: Math.abs(x) > STEPS / 2 };
}

/** Whether a place is inside a ring, counting the lines between it and the north pole. */
export function insideRing(
  points: Points,
  ring: readonly number[],
  px: number,
  py: number,
): boolean {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1]!;
    const x = wrap(points.xs[a]! - px);
    const dx = points.dx(a, ring[i]!);
    if (x > 0 === x + dx > 0) continue;
    const y = points.ys[a]! + (points.dy(a, ring[i]!) * -x) / dx;
    if (y > py) inside = !inside;
  }
  return inside;
}

function goesWest(points: Points, ring: readonly number[]): boolean {
  let x = 0;
  for (let i = 1; i < ring.length; i++) x += points.dx(ring[i - 1]!, ring[i]!);
  return x < 0;
}

function nest(points: Points, arcs: readonly Arc[], rings: RingRefs[]): PolygonRefs[] {
  const outer: {
    ring: RingRefs;
    list: number[];
    size: number;
    /** The area holds the north pole, so it is north of its ring, not south of it. */
    northern: boolean;
    holes: RingRefs[];
  }[] = [];
  const holes: { ring: RingRefs; list: number[] }[] = [];
  for (const ring of rings) {
    const list = ringPoints(arcs, ring);
    const { area, round } = ringMeasure(points, list);
    if (round) {
      const northern = goesWest(points, list);
      outer.push({ ring, list, size: Infinity, northern, holes: [] });
    } else if (area < 0) {
      outer.push({ ring, list, size: -area, northern: false, holes: [] });
    } else holes.push({ ring, list });
  }
  // Two rings round the globe are a belt: what is south of the one and north of the
  // other, like the Southern Ocean.
  const belts = outer.filter(({ size }) => size === Infinity);
  const [south, north] = [false, true].map((side) =>
    belts.find(({ northern }) => northern === side),
  );
  if (south && north) {
    south.holes.push(north.ring);
    outer.splice(outer.indexOf(north), 1);
  }
  outer.sort((a, b) => b.size - a.size);
  for (const hole of holes) {
    // The smallest ring round it. A point of the hole may lie on that ring (they touch
    // in a corner), so ask for the middle of its first step.
    const a = hole.list[0]!;
    const b = hole.list[1]!;
    const x = wrap(points.xs[a]! + points.dx(a, b) / 2);
    const y = points.ys[a]! + points.dy(a, b) / 2;
    const parent = outer.findLast(
      ({ list, northern }) => insideRing(points, list, x, y) !== northern,
    );
    if (!parent) throw new Error("A hole lies in no ring of its area.");
    parent.holes.push(hole.ring);
  }
  return outer.map((polygon) => [polygon.ring, ...polygon.holes]);
}

/**
 * The rings of an area that the source has cut at the date line, without the cut. The
 * area is on the right of every ring, before and after.
 */
export function joinRings(
  all: Points,
  source: readonly (readonly number[])[],
): number[][] {
  const points = new Points(0);
  const known = new Map<number, number>();
  const own = (point: number): number => {
    const index = points.add(all.xs[point]!, all.ys[point]!);
    known.set(index, point);
    return index;
  };
  const rings = joinOwn(
    points,
    source.map((ring) => ring.map(own)),
  );
  return (
    rings
      // The edge of the flat map along a pole, all the way round, is no line.
      .filter((ring) => !ring.every((point) => points.atPole(point)))
      .map((ring) => ring.map((point) => known.get(point)!))
  );
}

function joinOwn(points: Points, uneven: readonly (readonly number[])[]): number[][] {
  // The two sides of the cut can have their points in different places. Every segment
  // along the cut is divided at all of them, so that both sides have the same ones.
  const onCut = (point: number): boolean => points.xs[point] === -STEPS / 2;
  const cut = [...points.xs.keys()]
    .filter(onCut)
    .sort((a, b) => points.ys[a]! - points.ys[b]!);
  const source = uneven.map((ring) => {
    const even = [ring[0]!];
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i - 1]!;
      const b = ring[i]!;
      if (onCut(a) && onCut(b)) {
        const [low, high] = [points.ys[a]!, points.ys[b]!].sort((p, q) => p - q);
        const between = cut.filter(
          (point) => points.ys[point]! > low! && points.ys[point]! < high!,
        );
        if (points.ys[a]! > points.ys[b]!) between.reverse();
        even.push(...between);
      }
      even.push(b);
    }
    return even;
  });
  // Segments that the rings go both ways along cancel: that is the cut.
  const count = new Map<string, number>();
  const pairs: [number, number][] = [];
  for (const ring of source) {
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i - 1]!;
      const b = ring[i]!;
      if (a === b) continue;
      const back = `${b},${a}`;
      const waiting = count.get(back) ?? 0;
      if (waiting > 0) count.set(back, waiting - 1);
      else count.set(`${a},${b}`, (count.get(`${a},${b}`) ?? 0) + 1);
      pairs.push([a, b]);
    }
  }
  const from: number[] = [];
  const to: number[] = [];
  for (const [a, b] of pairs) {
    const key = `${a},${b}`;
    const left = count.get(key) ?? 0;
    if (left === 0) continue;
    count.set(key, left - 1);
    from.push(a);
    to.push(b);
  }
  const next = nextHalves(Int32Array.from(to), Int32Array.from(from), points);
  // Halves 2n + 1 run the way the rings do, with the area on their right; so their
  // twins 2n have it on the left, and walking round the face on the left closes them.
  const done = new Uint8Array(from.length);
  const rings: number[][] = [];
  for (let s = 0; s < from.length; s++) {
    if (done[s]) continue;
    const ring: number[] = [];
    let half = 2 * s;
    do {
      if ((half & 1) === 1) throw new Error("A ring crosses itself.");
      done[half >> 1] = 1;
      ring.push(to[half >> 1]!);
      half = next[half]!;
    } while (half !== 2 * s);
    ring.push(ring[0]!);
    rings.push(ring.reverse());
  }
  return rings;
}
