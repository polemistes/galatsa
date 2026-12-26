// SPDX-License-Identifier: GPL-3.0-or-later

// Lakes, ice, towns, seas and regions: areas that do not have to fit together, so each
// is a thing by itself. And rivers, roads and railways: lines that come in short pieces
// and are joined, since a short piece would be left out as too small when the map is
// drawn from far away.

import { type Points, STEPS } from "./grid.ts";
import { type Feature, lines, polygons } from "./natural-earth.ts";
import { squareKilometres, thin } from "./thin.ts";
import {
  type Arc,
  arcsOf,
  joinRings,
  polygonsOf,
  ringMeasure,
  ringPoints,
} from "./topology.ts";
import { unite } from "./overlay.ts";

/** An area as rings of point numbers, the area on the right of each. */
export function ringsOf(points: Points, feature: Feature): number[][] {
  const rings: number[][] = [];
  let cut = false;
  for (const polygon of polygons(feature)) {
    for (const [number, ring] of polygon.entries()) {
      const list: number[] = [];
      for (const [x, y] of ring) {
        const point = points.add(x, y);
        if (point !== list.at(-1)) list.push(point);
      }
      // Measured on the flat map, where the ring still has its cut at the date line, and
      // after rounding: a splinter can turn over, or become a line.
      let area = 0;
      for (let i = 1; i < ring.length; i++) {
        const [ax, ay] = ring[i - 1]!.map(Math.round) as [number, number];
        const [bx, by] = ring[i]!.map(Math.round) as [number, number];
        area += ax * by - bx * ay;
      }
      if (list.length < 4 || area === 0) continue;
      if (area < 0 !== (number === 0)) list.reverse();
      cut ||= list.some((point) => points.xs[point] === -STEPS / 2);
      rings.push(list);
    }
  }
  return cut ? joinRings(points, rings) : rings;
}

/** The rings of several features that lie side by side, without the lines between. */
export function unitedRings(points: Points, features: readonly Feature[]): number[][] {
  const whole = unite(features.map((feature) => ({ polygons: polygons(feature) })));
  const side = (half: number): number => whole.loops[whole.loopOf[half]!]!.labels[0]!;
  const segments = [...whole.from.keys()];
  const arcs = arcsOf(
    whole.points,
    whole.from,
    whole.to,
    Int32Array.from(segments, (segment) => side(2 * segment)),
    Int32Array.from(segments, (segment) => side(2 * segment + 1)),
  );
  return [...polygonsOf(whole.points, arcs, (label) => label).values()]
    .flat(2)
    .map((ring) =>
      ringPoints(arcs, ring).map((point) =>
        points.add(whole.points.xs[point]!, whole.points.ys[point]!),
      ),
    );
}

/** Rings as closed arcs, for polygonsOf(). */
export function ringArcs(rings: readonly (readonly number[])[], label: number): Arc[] {
  return rings.map((ring) => ({ points: [...ring], left: -1, right: label }));
}

/** The size of a ring in square kilometres; a hole counts as less than nothing. */
export function ringSize(points: Points, ring: readonly number[]): number {
  const { area, round } = ringMeasure(points, ring);
  if (round) return Infinity;
  const size = squareKilometres(area, points.ys[ring[0]!]!);
  return area < 0 ? size : -size;
}

/** Rings made coarser: small ones go, but for the largest of the area if asked. */
export function thinRings(
  points: Points,
  rings: readonly (readonly number[])[],
  limit: number,
  smallest: number,
): number[][] {
  const kept = rings.filter((ring) => Math.abs(ringSize(points, ring)) >= smallest);
  return thin(points, kept, limit);
}

export interface LineSource {
  readonly feature: Feature;
  /** Lines are joined only with others of the same group. */
  readonly group: string;
}

/** The lines of each group, joined where exactly two ends of the group meet. */
export function joinLines(
  points: Points,
  sources: readonly LineSource[],
): Map<string, number[][]> {
  const groups = new Map<string, number[][]>();
  for (const { feature, group } of sources) {
    const list = groups.get(group) ?? [];
    groups.set(group, list);
    for (const line of lines(feature)) {
      const numbers: number[] = [];
      for (const [x, y] of line) {
        const point = points.add(x, y);
        if (point !== numbers.at(-1)) numbers.push(point);
      }
      if (numbers.length >= 2) list.push(numbers);
    }
  }
  return new Map([...groups].map(([group, list]) => [group, joinOwn(points, list)]));
}

function joinOwn(points: Points, source: readonly number[][]): number[][] {
  // The same piece twice is one.
  const seen = new Set<string>();
  const pieces = source.filter((line) => {
    const forward = line.join();
    const back = line.toReversed().join();
    if (seen.has(forward) || seen.has(back)) return false;
    seen.add(forward);
    return true;
  });
  const ends = new Map<number, number[]>();
  for (const [index, piece] of pieces.entries()) {
    for (const end of [piece[0]!, piece.at(-1)!]) {
      const list = ends.get(end);
      if (list) list.push(index);
      else ends.set(end, [index]);
    }
  }
  const done = new Uint8Array(pieces.length);
  const joined: number[][] = [];
  const extend = (line: number[]): void => {
    for (;;) {
      const end = line.at(-1)!;
      const meeting = ends.get(end)!;
      if (meeting.length !== 2) return;
      const next = done[meeting[0]!] ? meeting[1]! : meeting[0]!;
      if (done[next]) return;
      done[next] = 1;
      const piece = pieces[next]!;
      const onward = piece[0] === end ? piece : piece.toReversed();
      for (const point of onward.slice(1)) line.push(point);
    }
  };
  for (const [index, piece] of pieces.entries()) {
    if (done[index]) continue;
    done[index] = 1;
    const line = [...piece];
    extend(line);
    line.reverse();
    extend(line);
    joined.push(line);
  }
  const start = (line: readonly number[]): readonly [number, number] => [
    points.ys[line[0]!]!,
    points.xs[line[0]!]!,
  ];
  return joined.sort((a, b) => start(a)[0] - start(b)[0] || start(a)[1] - start(b)[1]);
}

/** The length of a line in kilometres. */
export function lineLength(points: Points, line: readonly number[]): number {
  let length = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const shrink = Math.cos((points.ys[a]! * 2 * Math.PI) / STEPS);
    length += Math.hypot(points.dx(a, b) * shrink, points.dy(a, b));
  }
  return (length * 40_030) / STEPS;
}

/**
 * Lines with points added so that they stay where the source has them. The sources
 * mean straight lines on a flat map (a border along the 49th parallel); drawn on the
 * globe, the shortest way between two points bends away from that. No point of the
 * straight line is then further than `limit` kilometres from the way on the globe.
 */
export function keepStraight(
  points: Points,
  line: readonly number[],
  limit: number,
): number[] {
  const result = [line[0]!];
  const add = (a: number, b: number): void => {
    const dx = points.dx(a, b);
    if (points.atPole(a) || points.atPole(b)) result.push(b);
    else if (Math.abs(dx) > 1000 && bend(points, a, b) > limit) {
      const middle = points.add(
        points.xs[a]! + dx / 2,
        points.ys[a]! + points.dy(a, b) / 2,
      );
      add(a, middle);
      add(middle, b);
    } else result.push(b);
  };
  for (let i = 1; i < line.length; i++) add(line[i - 1]!, line[i]!);
  return result;
}

/** How far the middle of the flat line is from the middle of the way on the globe. */
function bend(points: Points, a: number, b: number): number {
  const radians = (2 * Math.PI) / STEPS;
  const y1 = points.ys[a]! * radians;
  const y2 = points.ys[b]! * radians;
  const dx = points.dx(a, b) * radians;
  const bx = Math.cos(y2) * Math.cos(dx);
  const by = Math.cos(y2) * Math.sin(dx);
  const y = Math.atan2(Math.sin(y1) + Math.sin(y2), Math.hypot(Math.cos(y1) + bx, by));
  const x = Math.atan2(by, Math.cos(y1) + bx);
  return 6371 * Math.hypot(y - (y1 + y2) / 2, (x - dx / 2) * Math.cos(y));
}
