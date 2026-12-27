// SPDX-License-Identifier: GPL-3.0-or-later

// The lines of the world as something to go to and along
// (docs/adr/0085-following-lines-on-a-map.md): what lies near a place, and the ways
// from one place on them to another. Everything is worked out at once, in the page,
// from what the worker has put together (make/lines.ts), so that a way can be shown
// while the pointer moves.

import {
  HIDDEN,
  LINE_KINDS,
  eachCell,
  lineOf,
  nearLongitude,
  type WorldLines,
} from "./make/lines.ts";
import type { LineKind } from "./make/source.ts";
import type { Geo } from "./pin.ts";

/** A place on a line: the point before it, and how far on towards the next. */
export interface NetSpot {
  readonly line: number;
  /** Counted in points from the line's first, with a fraction. */
  readonly at: number;
  readonly kind: LineKind;
  readonly place: Geo;
  /** How far from where it was looked for, in the units of the map. */
  readonly far: number;
}

/** A part of a line, or all of it, in the direction it is gone. */
export interface Stretch {
  readonly line: number;
  readonly from: number;
  readonly to: number;
}

export interface NetWay {
  readonly stretches: readonly Stretch[];
  /** In radians. */
  readonly length: number;
}

/** What one degree east and one degree north are on the map, there where it is looked at. */
export interface Lens {
  readonly east: readonly [x: number, y: number];
  readonly north: readonly [x: number, y: number];
}

const RADIANS = Math.PI / 180;
/** How many degrees off lines are looked for at the most, on however small a map. */
const FARTHEST = 12;

/** How many trees are kept: for each line near the last spot, and each choice of kinds. */
const TREES = 32;

const bitOf = (code: number): number => 1 << (code & ~HIDDEN);
const ALL = (1 << LINE_KINDS.length) - 1;

/** The shortest ways from one spot to all meeting places. */
interface Tree {
  readonly far: Float64Array;
  /** The line a place is come to by, and from which end of it: twice the line, and one if from its end. */
  readonly by: Int32Array;
}

export class LineNet {
  readonly #lines: WorldLines;
  /** The lines that end in a meeting place: twice the line, and one for its end. */
  readonly #at: Uint32Array;
  readonly #atStart: Uint32Array;
  /** How far along a line each of its points is, for those that have been asked for. */
  readonly #along = new Map<number, Float64Array>();
  readonly #lengths: Float64Array;
  /** The last trees, by what they were made for: the spot a way is drawn from is the same for many moves. */
  readonly #trees = new Map<string, Tree>();

  constructor(lines: WorldLines) {
    this.#lines = lines;
    const { ends, meetings } = lines;
    const count = ends.length / 2;
    const start = new Uint32Array(meetings + 1);
    for (const end of ends) start[end + 1]!++;
    for (let i = 1; i < start.length; i++) start[i]! += start[i - 1]!;
    const next = start.slice(0, -1);
    this.#at = new Uint32Array(ends.length);
    ends.forEach((end, i) => (this.#at[next[end]!++] = i));
    this.#atStart = start;
    this.#lengths = new Float64Array(count).fill(-1);
  }

  /** How many points a line has. */
  count(line: number): number {
    const { starts } = this.#lines;
    return starts[line + 1]! - starts[line]!;
  }

  /** The place of a line's point. */
  placeAt(line: number, i: number): Geo {
    const { points, starts } = this.#lines;
    const at = 2 * (starts[line]! + i);
    return [points[at]!, points[at + 1]!];
  }

  /** How far along a line a spot is, in radians. */
  #alongTo(line: number, at: number): number {
    let along = this.#along.get(line);
    if (along === undefined) {
      const { points, starts } = this.#lines;
      const [first, end] = [starts[line]!, starts[line + 1]!];
      along = new Float64Array(end - first);
      for (let i = first + 1; i < end; i++) {
        const [ax, ay] = [points[2 * i - 2]!, points[2 * i - 1]!];
        const [bx, by] = [points[2 * i]!, points[2 * i + 1]!];
        const wide = Math.cos(((ay + by) / 2) * RADIANS);
        const step = Math.hypot((nearLongitude(bx, ax) - ax) * wide, by - ay) * RADIANS;
        along[i - first] = along[i - first - 1]! + step;
      }
      this.#along.set(line, along);
    }
    const i = Math.min(Math.floor(at), along.length - 1);
    const after = along[i + 1] ?? along[i]!;
    return along[i]! + (at - i) * (after - along[i]!);
  }

  #length(line: number): number {
    const known = this.#lengths[line]!;
    if (known >= 0) return known;
    return (this.#lengths[line] = this.#alongTo(line, this.count(line) - 1));
  }

  /**
   * The nearest spot on every line within `reach` of a place, the nearest first. How
   * far off they are is measured as the map has it, by `lens`.
   */
  near([x, y]: Geo, { east, north }: Lens, reach: number): NetSpot[] {
    const { points, cells, sides, starts, kinds } = this.#lines;
    // The box round all that is within reach: by the rows of the lens turned the other way.
    const turn = east[0] * north[1] - east[1] * north[0];
    if (!(Math.abs(turn) > 0)) return [];
    const dx = (Math.hypot(north[0], north[1]) / Math.abs(turn)) * reach;
    const dy = (Math.hypot(east[0], east[1]) / Math.abs(turn)) * reach;
    const [wide, high] = [Math.min(dx, 180), Math.min(dy, FARTHEST)];
    const best = new Map<number, Omit<NetSpot, "kind" | "line">>();
    eachCell(x - wide, y - high, x + wide, y + high, (cell) => {
      for (let k = cells[cell]!; k < cells[cell + 1]!; k++) {
        const i = sides[k]!;
        const along = nearLongitude(points[2 * i]!, x);
        const [ae, an] = [along - x, points[2 * i + 1]! - y];
        const [be, bn] = [
          nearLongitude(points[2 * i + 2]!, along) - x,
          points[2 * i + 3]! - y,
        ];
        if (Math.min(ae, be) > dx || Math.max(ae, be) < -dx) continue;
        if (Math.min(an, bn) > dy || Math.max(an, bn) < -dy) continue;
        const ax = ae * east[0] + an * north[0];
        const ay = ae * east[1] + an * north[1];
        const sx = be * east[0] + bn * north[0] - ax;
        const sy = be * east[1] + bn * north[1] - ay;
        const long = sx * sx + sy * sy;
        const t = long === 0 ? 0 : Math.max(0, Math.min(1, -(ax * sx + ay * sy) / long));
        const far = Math.hypot(ax + t * sx, ay + t * sy);
        if (far > reach) continue;
        const line = lineOf(starts, i);
        if (kinds[line]! >= HIDDEN || far >= (best.get(line)?.far ?? Infinity)) continue;
        const longitude = x + ae + t * (be - ae);
        best.set(line, {
          at: i - starts[line]! + t,
          place: [nearLongitude(longitude, 0), y + an + t * (bn - an)],
          far,
        });
      }
    });
    return [...best]
      .map(([line, spot]) => ({ line, kind: LINE_KINDS[kinds[line]!]!, ...spot }))
      .sort((a, b) => a.far - b.far);
  }

  /** The way of the least length, over lines of some kinds and nowhere where `not` goes; null where there is none. */
  #shortest(from: NetSpot, to: NetSpot, kinds: number, not?: NetWay): NetWay | null {
    const [start, goal] = [
      this.#alongTo(from.line, from.at),
      this.#alongTo(to.line, to.at),
    ];
    const straight =
      from.line === to.line && not === undefined ? Math.abs(goal - start) : Infinity;
    const tree = this.#treeOf(from, kinds, not);
    const { ends } = this.#lines;
    const last = not?.stretches.at(-1);
    /** To the goal from the one end of its line, or the other. */
    const by = ([0, 1] as const).map((end) => {
      const rest = end === 0 ? goal : this.#length(to.line) - goal;
      const isTaken = last !== undefined && (end === 0) === last.from < last.to;
      return isTaken ? Infinity : tree.far[ends[2 * to.line + end]!]! + rest;
    }) as [number, number];
    const least = Math.min(straight, ...by);
    if (!Number.isFinite(least)) return null;
    const stretches: Stretch[] = [];
    if (least === straight)
      stretches.push({ line: from.line, from: from.at, to: to.at });
    else {
      const end = by[0] <= by[1] ? 0 : 1;
      const lastOf = (line: number): number => this.count(line) - 1;
      stretches.push({
        line: to.line,
        from: end === 0 ? 0 : lastOf(to.line),
        to: to.at,
      });
      // Back to where it began. A place is come to by a line, or from the spot itself.
      for (let place = ends[2 * to.line + end]!; ; ) {
        const came = tree.by[place]!;
        const line = came >> 1;
        if (came < 0) {
          // From the spot: -1 to the start of its line, -2 to the end.
          const out = came === -1 ? 0 : lastOf(from.line);
          stretches.push({ line: from.line, from: from.at, to: out });
          break;
        }
        const isFromEnd = (came & 1) === 1;
        const [a, b] = isFromEnd ? [lastOf(line), 0] : [0, lastOf(line)];
        stretches.push({ line, from: a, to: b });
        place = ends[2 * line + (isFromEnd ? 1 : 0)]!;
      }
      stretches.reverse();
    }
    const length = stretches.reduce(
      (sum, one) =>
        sum +
        Math.abs(this.#alongTo(one.line, one.to) - this.#alongTo(one.line, one.from)),
      0,
    );
    return { stretches, length };
  }

  #treeOf(from: NetSpot, kinds: number, not?: NetWay): Tree {
    const name = `${from.line} ${from.at} ${kinds}`;
    const known = not === undefined ? this.#trees.get(name) : undefined;
    if (known !== undefined) return known;
    const tree = this.#grow(from, kinds, not);
    if (not === undefined) {
      this.#trees.set(name, tree);
      for (const oldest of this.#trees.keys()) {
        if (this.#trees.size <= TREES) break;
        this.#trees.delete(oldest);
      }
    }
    return tree;
  }

  /** E. W. Dijkstra's shortest paths, from a spot in the middle of a line. */
  #grow(from: NetSpot, kinds: number, not?: NetWay): Tree {
    const { ends, meetings, kinds: codes } = this.#lines;
    const far = new Float64Array(meetings).fill(Infinity);
    const by = new Int32Array(meetings);
    const taken = new Set(not?.stretches.map(({ line }) => line));
    const heap = new Heap();
    const reach = (place: number, length: number, came: number): void => {
      if (length >= far[place]!) return;
      far[place] = length;
      by[place] = came;
      heap.push(place, length);
    };
    const start = this.#alongTo(from.line, from.at);
    const first = not?.stretches[0];
    const isFree = (end: 0 | 1): boolean =>
      first === undefined || (end === 1) !== first.to > first.from;
    if (isFree(0)) reach(ends[2 * from.line]!, start, -1);
    if (isFree(1)) reach(ends[2 * from.line + 1]!, this.#length(from.line) - start, -2);
    for (let next = heap.pop(); next !== null; next = heap.pop()) {
      const { item: place, cost } = next;
      if (cost > far[place]!) continue;
      for (let k = this.#atStart[place]!; k < this.#atStart[place + 1]!; k++) {
        const end = this.#at[k]!;
        const line = end >> 1;
        if ((bitOf(codes[line]!) & kinds) === 0 || taken.has(line)) continue;
        reach(ends[end ^ 1]!, cost + this.#length(line), end);
      }
    }
    return { far, by };
  }

  /**
   * The way from one spot to another: along lines of the kind both are on, where
   * there is one, so that a coast is followed as a coast and not by the border
   * across the country; else over lines of any kind, where that is not a long way
   * about.
   */
  way(from: NetSpot, to: NetSpot): NetWay | null {
    const [own, all] = kindsFor(from, to);
    const best = this.#shortest(from, to, own);
    const isAlong = (way: NetWay): boolean =>
      way.length <= ABOUT * apart(from.place, to.place);
    if (best !== null && (from.kind === to.kind || isAlong(best))) return best;
    const other = this.#shortest(from, to, all);
    return other !== null && isAlong(other) ? other : null;
  }

  /** All the ways there are to choose from: the one that is best, and then the others, the shortest first. */
  ways(from: NetSpot, to: NetSpot): NetWay[] {
    const first = this.way(from, to);
    if (first === null) return [];
    const found = new Map<string, NetWay>();
    const add = (way: NetWay | null): void => {
      if (way === null) return;
      const name = way.stretches.map((s) => `${s.line} ${s.from} ${s.to}`).join(",");
      if (!found.has(name)) found.set(name, way);
    };
    add(first);
    for (const kinds of kindsFor(from, to)) {
      const way = this.#shortest(from, to, kinds);
      add(way);
      if (way !== null) add(this.#shortest(from, to, kinds, way));
    }
    const [, ...others] = found.values();
    return [first, ...others.sort((a, b) => a.length - b.length)];
  }
}

/**
 * From one kind of line to another a way is no longer than this many times the straight
 * one: a point beside a border that is on a river is not to be come to by the sea.
 */
const ABOUT = 4;

/** How far apart two places are, in radians. */
function apart(a: Geo, b: Geo): number {
  const [p, q] = [a[1] * RADIANS, b[1] * RADIANS];
  const turn = (nearLongitude(b[0], a[0]) - a[0]) * RADIANS;
  const half =
    Math.sin((q - p) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin(turn / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(half)));
}

/** Over which kinds of lines a way is looked for: those the two spots are on, and all. */
function kindsFor(from: NetSpot, to: NetSpot): readonly [own: number, all: number] {
  const own = (1 << LINE_KINDS.indexOf(from.kind)) | (1 << LINE_KINDS.indexOf(to.kind));
  return [own, ALL];
}

/** Numbers by what they cost, the least first. */
class Heap {
  readonly #items: number[] = [];
  readonly #costs: number[] = [];

  push(item: number, cost: number): void {
    const [items, costs] = [this.#items, this.#costs];
    let i = items.length;
    while (i > 0) {
      const above = (i - 1) >> 1;
      if (costs[above]! <= cost) break;
      items[i] = items[above]!;
      costs[i] = costs[above]!;
      i = above;
    }
    items[i] = item;
    costs[i] = cost;
  }

  pop(): { readonly item: number; readonly cost: number } | null {
    const [items, costs] = [this.#items, this.#costs];
    if (items.length === 0) return null;
    const out = { item: items[0]!, cost: costs[0]! };
    const [item, cost] = [items.pop()!, costs.pop()!];
    const count = items.length;
    if (count === 0) return out;
    let i = 0;
    for (;;) {
      let below = 2 * i + 1;
      if (below >= count) break;
      if (below + 1 < count && costs[below + 1]! < costs[below]!) below++;
      if (costs[below]! >= cost) break;
      items[i] = items[below]!;
      costs[i] = costs[below]!;
      i = below;
    }
    items[i] = item;
    costs[i] = cost;
    return out;
  }
}
