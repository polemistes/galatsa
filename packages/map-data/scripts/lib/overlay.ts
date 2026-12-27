// SPDX-License-Identifier: GPL-3.0-or-later

// Lays several layers of areas over each other and divides the globe into faces: the
// smallest pieces that no border goes through. Each face knows which area of each layer
// it belongs to. The countries, the disputed areas and the provinces of the map are cut
// along the same lines this way, so neighbours share their border exactly, and a border
// knows what it lies between.
//
// The method, all in whole numbers: every ring is cut into segments between points on
// the grid (grid.ts), equal segments become one, segments that cross or pass close by a
// point are divided there, and the faces are found by walking round them. A segment
// that a layer has on both sides (the cut at the date line) is inside that layer's area.

import { Points, STEPS, wrap } from "./grid.ts";

/** The label of a face outside every area of a layer. */
export const NONE = -1;
/** The label of a side of a segment that a layer does not have. */
const UNKNOWN = -2;

/** A polygon: the outer ring first, then its holes. Points in steps, not rounded. */
export type SourcePolygon = readonly (readonly (readonly [number, number])[])[];

export interface SourceArea {
  readonly polygons: readonly SourcePolygon[];
}

export interface Overlay {
  readonly points: Points;
  /** The two ends of each segment. */
  readonly from: Int32Array;
  readonly to: Int32Array;
  /**
   * The next half of a segment round the face on its left. Half `2 * s` is segment `s`
   * from `from` to `to`, half `2 * s + 1` is the way back.
   */
  readonly next: Int32Array;
  /** The boundary (a walk round a face) each half belongs to. */
  readonly loopOf: Int32Array;
  readonly loops: readonly Loop[];
}

export interface Loop {
  /** One half on it. */
  readonly start: number;
  /** In steps squared; positive when it goes round the outside of its face. */
  readonly area: number;
  /** The length of the boundary in steps. */
  readonly length: number;
  /** The area of each layer the face belongs to, or NONE. */
  readonly labels: number[];
}

interface Segments {
  readonly from: number[];
  readonly to: number[];
  /** Per layer, the label left and right of the way from `from` to `to`. */
  readonly left: number[][];
  readonly right: number[][];
  readonly index: Map<number, number>;
}

/**
 * One area made of several that lie side by side: the lines between them go. They must
 * not lie over each other.
 */
export function unite(areas: readonly SourceArea[]): Overlay {
  return overlay([[{ polygons: areas.flatMap((area) => area.polygons) }]]);
}

/** Points nearer to each other than this many steps (about 12 metres) become one. */
export const POINT_TOLERANCE = 3;
/**
 * A segment that passes nearer to a point than this goes through it. Less than the
 * tolerance of points: a point put on a segment is then always so far from its ends
 * that the new, shorter segments do not pass near the old ends in their turn.
 */
const LINE_TOLERANCE = 2;

/** `lines` divide the faces as well, and go round nothing. Points in steps, not rounded. */
export function overlay(
  layers: readonly (readonly SourceArea[])[],
  lines: readonly (readonly (readonly [number, number])[])[] = [],
): Overlay {
  const points = new Points(POINT_TOLERANCE);
  let segments = emptySegments(layers.length);
  for (const line of lines) {
    const numbers = line.map(([x, y]) => points.add(x, y));
    for (let i = 1; i < numbers.length; i++) {
      const [a, b] = [numbers[i - 1]!, numbers[i]!];
      if (a !== b) addSegment(segments, a, b, 0, UNKNOWN, UNKNOWN);
    }
  }
  for (const [layer, areas] of layers.entries()) {
    for (const [label, area] of areas.entries()) {
      for (const polygon of area.polygons) {
        for (const [number, ring] of polygon.entries()) {
          addRing(segments, points, layer, label, ring, number === 0);
        }
      }
    }
  }
  segments = divide(segments, points, layers.length);
  return faces(segments, points, layers);
}

function emptySegments(layers: number): Segments {
  return {
    from: [],
    to: [],
    left: Array.from({ length: layers }, () => []),
    right: Array.from({ length: layers }, () => []),
    index: new Map(),
  };
}

function segmentKey(a: number, b: number): number {
  return a * 2 ** 26 + b;
}

function addRing(
  segments: Segments,
  points: Points,
  layer: number,
  label: number,
  ring: readonly (readonly [number, number])[],
  outer: boolean,
): void {
  // The area is to be on the right of every ring: outer rings clockwise, holes not.
  // The sources are not reliable about it.
  let area = 0;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1]!;
    const b = ring[i]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const clockwise = area < 0;
  const ordered = clockwise === outer ? ring : ring.toReversed();
  let previous = points.add(ordered[0]![0], ordered[0]![1]);
  for (let i = 1; i < ordered.length; i++) {
    const point = points.add(ordered[i]![0], ordered[i]![1]);
    if (point === previous) continue;
    if (points.atPole(previous) && points.atPole(point)) {
      // Along the edge of the flat map, which is no line on the globe.
      previous = point;
      continue;
    }
    const side = [UNKNOWN, UNKNOWN];
    side[previous < point ? 1 : 0] = label;
    addSegment(segments, previous, point, layer, side[0]!, side[1]!);
    previous = point;
  }
}

/** `left` and `right` are of the way from the lower to the higher point number. */
function addSegment(
  segments: Segments,
  a: number,
  b: number,
  layer: number,
  left: number,
  right: number,
): void {
  const from = Math.min(a, b);
  const to = Math.max(a, b);
  const key = segmentKey(from, to);
  let index = segments.index.get(key);
  if (index === undefined) {
    index = segments.from.length;
    segments.index.set(key, index);
    segments.from.push(from);
    segments.to.push(to);
    for (const list of segments.left) list.push(UNKNOWN);
    for (const list of segments.right) list.push(UNKNOWN);
  }
  if (left === UNKNOWN && right === UNKNOWN) return;
  for (const [list, label] of [
    [segments.left[layer]!, left],
    [segments.right[layer]!, right],
  ] as const) {
    // A layer that has the segment knows both its sides: what is not an area is none.
    if (label >= 0 || list[index] === UNKNOWN) list[index] = Math.max(label, NONE);
  }
}

/** The width of a cell in steps; a whole number of cells goes round the globe. */
const CELL = 500;

/** The two ends of each segment, as point numbers. */
interface Ends {
  readonly from: ArrayLike<number>;
  readonly to: ArrayLike<number>;
}

/** Divides the segments where they cross or pass close by a point, until none does. */
function divide(start: Segments, points: Points, layers: number): Segments {
  let segments = start;
  for (let round = 0; ; round++) {
    if (round === 20) throw new Error("The overlay does not settle.");
    const cuts = findCuts(segments, points);
    if (cuts.size === 0) return segments;
    const divided = emptySegments(layers);
    for (let s = 0; s < segments.from.length; s++) {
      const via = cuts.get(s);
      const chain = [segments.from[s]!, ...(via ?? []), segments.to[s]!];
      for (let i = 1; i < chain.length; i++) {
        const a = chain[i - 1]!;
        const b = chain[i]!;
        if (a === b) continue;
        // Also when no layer has it.
        addSegment(divided, a, b, 0, UNKNOWN, UNKNOWN);
        for (let layer = 0; layer < layers; layer++) {
          const left = segments.left[layer]![s]!;
          const right = segments.right[layer]![s]!;
          if (a < b) addSegment(divided, a, b, layer, left, right);
          else addSegment(divided, a, b, layer, right, left);
        }
      }
    }
    segments = divided;
  }
}

/**
 * The points each segment has to go through, in order from its start. Short segments are
 * looked for in small cells and long ones in large.
 */
export function findCuts(
  segments: Ends,
  points: Points,
  size = CELL,
): Map<number, number[]> {
  const cellOf = (x: number, y: number): number =>
    (Math.floor(x / size) + 20_000) * 65_536 + Math.floor(y / size) + 20_000;
  // Each segment and point in the cells it touches.
  const segmentCells = new Map<number, number[]>();
  const pointCells = new Map<number, number[]>();
  const put = (cells: Map<number, number[]>, cell: number, value: number): void => {
    const list = cells.get(cell);
    if (list) list.push(value);
    else cells.set(cell, [value]);
  };
  const used = new Uint8Array(points.size);
  const count = segments.from.length;
  for (let s = 0; s < count; s++) {
    used[segments.from[s]!] = 1;
    used[segments.to[s]!] = 1;
  }
  for (let p = 0; p < points.size; p++) {
    if (used[p]) put(pointCells, cellOf(points.xs[p]!, points.ys[p]!), p);
  }
  const wanted = new Map<number, Set<number>>();
  const want = (segment: number, point: number): void => {
    if (segments.from[segment] === point || segments.to[segment] === point) return;
    const set = wanted.get(segment);
    if (set) set.add(point);
    else wanted.set(segment, new Set([point]));
  };
  for (let s = 0; s < count; s++) {
    const a = segments.from[s]!;
    const b = segments.to[s]!;
    const ax = points.xs[a]!;
    const ay = points.ys[a]!;
    const dx = points.dx(a, b);
    const dy = points.dy(a, b);
    const squared = dx * dx + dy * dy;
    for (const [cx, cy] of cellsAlong(ax, ay, dx, dy, size)) {
      const cell = cellOf(wrap(cx * size), cy * size);
      // Points that lie on the segment, or nearly.
      for (const p of pointCells.get(cell) ?? []) {
        if (p === a || p === b) continue;
        const px = points.dx(a, p);
        const py = points.dy(a, p);
        const along = px * dx + py * dy;
        if (along <= 0 || along >= squared) continue;
        const across = px * dy - py * dx;
        if (across * across < LINE_TOLERANCE * LINE_TOLERANCE * squared) want(s, p);
      }
      // Segments that cross it.
      const others = segmentCells.get(cell);
      if (others) {
        for (const other of others) {
          const c = segments.from[other]!;
          const d = segments.to[other]!;
          if (c === a || c === b || d === a || d === b) continue;
          const cxs = points.dx(a, c);
          const cys = points.dy(a, c);
          const ex = points.dx(c, d);
          const ey = points.dy(c, d);
          const side1 = dx * cys - dy * cxs;
          const side2 = dx * (cys + ey) - dy * (cxs + ex);
          if (side1 > 0 === side2 > 0 || side1 === 0 || side2 === 0) continue;
          const side3 = ex * -cys - ey * -cxs;
          const side4 = ex * (dy - cys) - ey * (dx - cxs);
          if (side3 > 0 === side4 > 0 || side3 === 0 || side4 === 0) continue;
          const t = side3 / (side3 - side4);
          const crossing = points.add(ax + dx * t, ay + dy * t);
          want(s, crossing);
          want(other, crossing);
        }
        others.push(s);
      } else segmentCells.set(cell, [s]);
    }
  }
  const cuts = new Map<number, number[]>();
  for (const [segment, set] of wanted) {
    const a = segments.from[segment]!;
    const dx = points.dx(a, segments.to[segment]!);
    const dy = points.dy(a, segments.to[segment]!);
    const along = (p: number): number => points.dx(a, p) * dx + points.dy(a, p) * dy;
    cuts.set(
      segment,
      [...set].sort((p, q) => along(p) - along(q) || p - q),
    );
  }
  return cuts;
}

/** The cells a segment goes through, and those just beside it. */
function* cellsAlong(
  x: number,
  y: number,
  dx: number,
  dy: number,
  size: number,
): Generator<readonly [number, number]> {
  const left = Math.min(x, x + dx) - LINE_TOLERANCE;
  const right = Math.max(x, x + dx) + LINE_TOLERANCE;
  const slope = dx === 0 ? 0 : dy / dx;
  for (let cx = Math.floor(left / size); cx <= Math.floor(right / size); cx++) {
    let low = Math.min(y, y + dy);
    let high = Math.max(y, y + dy);
    if (dx !== 0) {
      // The part of the segment inside this column of cells.
      const at = (column: number): number =>
        y + slope * (Math.max(left, Math.min(right, column)) - x);
      const one = at(cx * size);
      const two = at((cx + 1) * size);
      low = Math.max(low, Math.min(one, two));
      high = Math.min(high, Math.max(one, two));
    }
    const bottom = Math.floor((low - LINE_TOLERANCE) / size);
    const top = Math.floor((high + LINE_TOLERANCE) / size);
    for (let cy = bottom; cy <= top; cy++) yield [cx, cy];
  }
}

function faces(
  segments: Segments,
  points: Points,
  layers: readonly (readonly SourceArea[])[],
): Overlay {
  const from = Int32Array.from(segments.from);
  const to = Int32Array.from(segments.to);
  const next = nextHalves(from, to, points);
  const loopOf = new Int32Array(next.length).fill(-1);
  const loops: Loop[] = [];
  const locators = layers.map((areas) => new Locator(areas));
  for (let start = 0; start < next.length; start++) {
    if (loopOf[start] !== -1) continue;
    const votes = layers.map(() => new Map<number, number>());
    let area = 0;
    let length = 0;
    let x = 0;
    let y = 0;
    let half = start;
    do {
      loopOf[half] = loops.length;
      const s = half >> 1;
      const back = (half & 1) === 1;
      const a = back ? to[s]! : from[s]!;
      const b = back ? from[s]! : to[s]!;
      const dx = points.dx(a, b);
      const dy = points.dy(a, b);
      area += (x * dy - y * dx) / 2;
      x += dx;
      y += dy;
      const step = Math.hypot(dx, dy);
      length += step;
      for (const [layer, vote] of votes.entries()) {
        const label = (back ? segments.right : segments.left)[layer]![s]!;
        if (label !== UNKNOWN) vote.set(label, (vote.get(label) ?? 0) + step);
      }
      half = next[half]!;
    } while (half !== start);
    const labels = votes.map((vote, layer) => {
      let best: number | undefined;
      let most = 0;
      for (const [label, weight] of vote) {
        if (weight > most) {
          best = label;
          most = weight;
        }
      }
      if (best !== undefined) return best;
      const point = startOf(start, from, to);
      return locators[layer]!.at(points.xs[point]!, points.ys[point]!);
    });
    loops.push({ start, area, length, labels });
  }
  return { points, from, to, next, loopOf, loops };
}

const startOf = (half: number, from: Int32Array, to: Int32Array): number =>
  (half & 1) === 1 ? to[half >> 1]! : from[half >> 1]!;

/**
 * For each half of a segment, the next one round the face on its left. The halves that
 * leave a point are put in order round it; the next half after coming in is the one
 * just before the way back, counted against the clock.
 */
export function nextHalves(from: Int32Array, to: Int32Array, points: Points): Int32Array {
  const halves = from.length * 2;
  const degree = new Int32Array(points.size + 1);
  for (let h = 0; h < halves; h++) degree[startOf(h, from, to) + 1]!++;
  for (let p = 0; p < points.size; p++) degree[p + 1]! += degree[p]!;
  const leaving = new Int32Array(halves);
  const filled = degree.slice();
  for (let h = 0; h < halves; h++) leaving[filled[startOf(h, from, to)]!++] = h;
  const next = new Int32Array(halves);
  for (let p = 0; p < points.size; p++) {
    const first = degree[p]!;
    const end = degree[p + 1]!;
    if (first === end) continue;
    const round = leaving.subarray(first, end);
    if (round.length > 2) {
      const way = (h: number): readonly [number, number] => {
        const other = startOf(h ^ 1, from, to);
        return [points.dx(p, other), points.dy(p, other)];
      };
      round.sort((g, h) => compareWays(way(g), way(h)) || g - h);
    }
    for (let i = 0; i < round.length; i++) {
      // round[i] leaves p; its other half comes in. Turn clockwise from there.
      next[round[i]! ^ 1] = round[(i + round.length - 1) % round.length]!;
    }
  }
  return next;
}

/** Orders directions against the clock from east, exactly. */
function compareWays(a: readonly [number, number], b: readonly [number, number]): number {
  const half = (v: readonly [number, number]): number =>
    v[1] > 0 || (v[1] === 0 && v[0] > 0) ? 0 : 1;
  return half(a) - half(b) || b[0] * a[1] - a[0] * b[1];
}

/** Finds the area of a layer a place lies in. */
export class Locator {
  readonly #polygons: {
    readonly label: number;
    readonly polygon: SourcePolygon;
    readonly box: readonly [number, number, number, number];
  }[] = [];

  constructor(areas: readonly SourceArea[]) {
    for (const [label, area] of areas.entries()) {
      for (const polygon of area.polygons) {
        const outer = polygon[0] ?? [];
        const box: [number, number, number, number] = [STEPS, STEPS, -STEPS, -STEPS];
        for (const [x, y] of outer) {
          box[0] = Math.min(box[0], x);
          box[1] = Math.min(box[1], y);
          box[2] = Math.max(box[2], x);
          box[3] = Math.max(box[3], y);
        }
        this.#polygons.push({ label, polygon, box });
      }
    }
  }

  at(x: number, y: number): number {
    for (const { label, polygon, box } of this.#polygons) {
      if (x < box[0] || y < box[1] || x > box[2] || y > box[3]) continue;
      if (insidePolygon(polygon, x, y)) return label;
    }
    return NONE;
  }
}

export function insidePolygon(polygon: SourcePolygon, x: number, y: number): boolean {
  let inside = false;
  for (const ring of polygon) {
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1]!;
      const [bx, by] = ring[i]!;
      if (ax > x !== bx > x && y < ay + ((by - ay) * (x - ax)) / (bx - ax)) {
        inside = !inside;
      }
    }
  }
  return inside;
}
