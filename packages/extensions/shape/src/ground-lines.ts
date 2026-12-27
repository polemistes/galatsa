// SPDX-License-Identifier: GPL-3.0-or-later

// The lines and places of what is drawn on (docs/adr/0085): the borders, coasts and
// towns of a map, which points drawn on it go to when they are near and which a shape
// follows from one point to the next. What has them says so itself
// (`ElementTypeEditing.linesOn`); here they are in the space of the container that is
// drawn in, and there are none where nothing under the drawing has any.

import { Resolver, type ElementId, type Point, type Rect } from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import {
  frameFillers,
  linesUnder,
  type DrawContext,
  type LineSpot,
  type ToolPointerEvent,
  type ToolSession,
} from "@galatsa/extension-api/editing";
import { frameIds } from "@galatsa/extension-basics";

/** A way along lines, or null for a straight line where none leads (`LineWay`). */
export interface Way {
  readonly from: LineSpot;
  readonly to: LineSpot;
  readonly points: readonly Point[] | null;
}

const MARK = "#2563eb";
/** How large the ring round a point that is on a line or a place is, in CSS pixels. */
const RING_PX = 5;

/** The lines under a drawing tool, for as long as it is the tool. */
export class GroundLines {
  readonly #session: ToolSession;
  readonly #changed: () => void;
  #under: ReturnType<typeof linesUnder> = null;
  #container: ElementId | null = null;
  /** What was given is in the container's space; what it was in the frame's. */
  readonly #spots = new WeakMap<LineSpot, LineSpot>();
  readonly #ways = new WeakMap<readonly Point[], readonly Point[]>();
  #frames: readonly ElementId[] | null = null;

  /** `changed` is called when there are other lines than when they were last asked for. */
  constructor(session: ToolSession, changed: () => void) {
    this.#session = session;
    this.#changed = changed;
  }

  /** The lines there are for what is drawn in a container, as it is now. */
  open(container: ElementId | null): void {
    this.close();
    this.#container = container;
    const { extensions } = this.#session;
    const { doc, services } = this.#session.environment();
    this.#under = linesUnder({ doc, services, extensions }, container, this.#changed);
  }

  /** The same, for the container under the pointer before anything is drawn. */
  hover(event: ToolPointerEvent): ElementId | null {
    const container = this.#frameAt(event);
    if (this.#under === null ? container !== null : container !== this.#container)
      this.open(container);
    return container;
  }

  /** The frame under a point that has lines, by its box; the press itself looks closer. */
  #frameAt({ world }: ToolPointerEvent): ElementId | null {
    const { extensions } = this.#session;
    const { doc, services } = this.#session.environment();
    if (this.#frames === null) {
      const r = new Resolver(yLookup(doc));
      this.#frames = frameIds(doc).filter((id) =>
        frameFillers({ doc, extensions }, id, r).some(
          ({ type }) => type.editing?.linesOn !== undefined,
        ),
      );
    }
    const holds = (box: Rect | null): boolean =>
      box !== null &&
      world.x >= box.x &&
      world.y >= box.y &&
      world.x <= box.x + box.w &&
      world.y <= box.y + box.h;
    return this.#frames.findLast((id) => holds(services.scene.bounds(id))) ?? null;
  }

  close(): void {
    this.#under?.lines.close();
    this.#under = null;
  }

  /** From the container's space to the frame's. */
  #offset(): Point {
    const { scene } = this.#session.environment().services;
    return this.#under === null || this.#under.frame === this.#container
      ? { x: 0, y: 0 }
      : scene.offset(this.#container, this.#under.frame);
  }

  /** What a point goes to within `reach`, the nearest first. */
  near(at: Point, reach: number): readonly LineSpot[] {
    if (this.#under === null) return [];
    const by = this.#offset();
    return this.#under.lines
      .near({ x: at.x + by.x, y: at.y + by.y }, reach)
      .map((spot) => this.#here(spot, by));
  }

  #here(spot: LineSpot, by: Point): LineSpot {
    const { x, y } = spot.at;
    const here = { kind: spot.kind, at: { x: x - by.x, y: y - by.y } };
    this.#spots.set(here, spot);
    return here;
  }

  /** The way from one of some spots to one of some others (`LinesOn.way`). */
  way(
    from: readonly LineSpot[],
    to: readonly LineSpot[],
    turn: number,
    drawn?: readonly (readonly Point[])[],
  ): Way | null {
    if (this.#under === null || from.length === 0 || to.length === 0) return null;
    const there = (spots: readonly LineSpot[]): LineSpot[] =>
      spots.map((spot) => this.#spots.get(spot) ?? spot);
    const way = this.#under.lines.way(
      there(from),
      there(to),
      turn,
      drawn?.map((points) => this.#ways.get(points) ?? points),
    );
    if (way === null) return null;
    const spotOf = (spot: LineSpot, among: readonly LineSpot[]): LineSpot =>
      among.find((one) => this.#spots.get(one) === spot) ?? among[0]!;
    const by = this.#offset();
    const points = way.points?.map(({ x, y }) => ({ x: x - by.x, y: y - by.y })) ?? null;
    if (points !== null) this.#ways.set(points, way.points!);
    return { from: spotOf(way.from, from), to: spotOf(way.to, to), points };
  }
}

/** Shows that a point is on a line or a place. */
export function drawSpot(ctx: DrawContext, { x, y }: Point, zoom: number): void {
  const px = 1 / zoom;
  const ring = ctx.createPath();
  ring.arc(x, y, RING_PX * px, 0, 2 * Math.PI);
  ctx.stroke(ring, { color: "#ffffff", width: 4 * px });
  ctx.stroke(ring, { color: MARK, width: 2 * px });
}

/** How far a point is from the straight line between two others. */
function offLine(p: Point, a: Point, b: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const long = dx * dx + dy * dy;
  const along = long === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / long;
  const t = Math.max(0, Math.min(1, along));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/**
 * How far off a line would be without each of its points, in the order they matter
 * (Douglas and Peucker, as the outlines of countries are thinned, docs/adr/0084).
 */
function weights(points: readonly Point[]): Float64Array {
  const offs = new Float64Array(points.length).fill(Infinity);
  const parts: [from: number, to: number, most: number][] = [
    [0, points.length - 1, Infinity],
  ];
  for (let part = parts.pop(); part !== undefined; part = parts.pop()) {
    const [from, to, most] = part;
    let [at, away] = [-1, -1];
    for (let i = from + 1; i < to; i++) {
      const off = offLine(points[i]!, points[from]!, points[to]!);
      if (off > away) [at, away] = [i, off];
    }
    if (at < 0) continue;
    // Never more than the point it is found after, so that those over any limit are a line.
    offs[at] = Math.min(most, away);
    parts.push([from, at, offs[at]!], [at, to, offs[at]!]);
  }
  return offs;
}

/**
 * Lines with no more than `most` points in all: those that matter least are left out,
 * wherever they are, by how far the line is from them without them.
 */
export function thinnedWays(
  ways: readonly (readonly Point[])[],
  most: number,
): readonly (readonly Point[])[] {
  const count = ways.reduce((sum, { length }) => sum + length, 0);
  if (count <= most) return ways;
  const all = ways.map(weights);
  const sorted = new Float64Array(count);
  let at = 0;
  for (const offs of all) {
    sorted.set(offs, at);
    at += offs.length;
  }
  const limit = sorted.sort()[count - Math.floor(most) - 1]!;
  return ways.map((points, n) => points.filter((_, i) => all[n]![i]! > limit));
}

/**
 * How much longer the line is than the straight way between two steps at the most, for
 * what lies between them to be left out: the mouth of a fjord, and not of a sea.
 */
const DETOUR = 12;

/**
 * A line in steps of about `step`, as a thick line goes along a thin one: over the
 * mouths of the inlets that are narrower than a step, and not into them. Without its
 * ends, which are where they are.
 */
export function inSteps(line: readonly Point[], step: number): readonly Point[] {
  const far = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
  const end = line.at(-1)!;
  const out: Point[] = [];
  for (let i = 0; i < line.length - 1;) {
    const from = line[i]!;
    // The last point within a step, however the line has been about before it.
    let last = i;
    let gone = 0;
    for (let k = i + 1; k < line.length && gone <= DETOUR * step; k++) {
      gone += far(line[k - 1]!, line[k]!);
      if (far(from, line[k]!) <= step) last = k;
    }
    i = Math.max(last, i + 1);
    if (i < line.length - 1 && far(line[i]!, end) > step / 2) out.push(line[i]!);
  }
  return out;
}

/** Without the points that cannot be told from the one before them on the screen. */
export function sparse(points: readonly Point[], pixel: number): readonly Point[] {
  if (points.length < 200) return points;
  let last = points[0]!;
  return points.filter((point, i) => {
    if (i > 0 && Math.hypot(point.x - last.x, point.y - last.y) < pixel) return false;
    last = point;
    return true;
  });
}
