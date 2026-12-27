// SPDX-License-Identifier: GPL-3.0-or-later

// What a pen has drawn so far (docs/adr/0053, 0085): the points as the user put them
// down, and where they came to be: on the lines and places near them, with the ways
// along the lines between them. The lines may come while something is being drawn, so
// it can be worked out again from the points as they were put down.

import type { Point } from "@galatsa/core";
import type { LineSpot } from "@galatsa/extension-api/editing";
import type { Over } from "./end-handles.ts";
import type { GroundLines } from "./ground-lines.ts";
import type { NodePoint } from "./nodes.ts";

/** A point as it is put down, in the space of the container that is drawn in. */
export interface Put {
  readonly at: Point;
  /** How far off the lines and places are that it goes to; 0: it stays where it is. */
  readonly reach: number;
  /** The handles a drag gave it, where they would be with the point at `at`. */
  readonly in?: Point;
  readonly out?: Point;
  /** Which of the ways to it from the point before is wanted (`LinesOn.way`). */
  readonly turn: number;
  /** The element it was put on, which an end of a line is fastened to. */
  readonly over: Over | null;
}

/** A point where it came to be. */
export interface Laid {
  readonly put: Put;
  readonly at: Point;
  /** What it can go to: one, as soon as a way comes to it. */
  readonly spots: readonly LineSpot[];
  /** What lies between it and the point before, along a line; null: they are joined by a straight line. */
  readonly way: readonly Point[] | null;
  /** Both are on lines, but none leads from the one to the other. */
  readonly isApart: boolean;
}

/** Whether both of two points are on lines, so that there may be several ways between them. */
export const areOnLines = (...laid: readonly (Laid | undefined)[]): boolean =>
  laid.every((one) => one?.spots.some(({ kind }) => kind === "line"));

/** One more point after some others. The last of those can move to the line that is followed. */
export function layNext(
  laid: readonly Laid[],
  put: Put,
  lines: GroundLines,
): readonly Laid[] {
  const spots = lines.near(put.at, put.reach);
  const before = laid.at(-1);
  const way = before === undefined ? null : lines.way(before.spots, spots, put.turn);
  if (before === undefined || way?.points == null) {
    const at = spots[0]?.at ?? put.at;
    return [...laid, { put, at, spots, way: null, isApart: way !== null }];
  }
  const { from, to, points } = way;
  return [
    ...laid.slice(0, -1),
    { ...before, at: from.at, spots: [from] },
    { put, at: to.at, spots: [to], way: points, isApart: false },
  ];
}

/** A drawing with the side that closes it. */
export interface Closed {
  readonly laid: readonly Laid[];
  /** From the last point to the first; null for a straight line. */
  readonly way: readonly Point[] | null;
}

/** Closes a drawing: along a line, where one leads from its last point to its first. */
export function closed(
  laid: readonly Laid[],
  turn: number,
  lines: GroundLines,
): Closed {
  const [first, last] = [laid[0], laid.at(-1)];
  const none: Closed = { laid, way: null };
  if (first === undefined || last === undefined || laid.length < 2) return none;
  const drawn = laid.flatMap(({ way }) => (way === null ? [] : [way]));
  const way = lines.way(last.spots, first.spots, turn, drawn);
  if (way?.points == null) return none;
  // The first and the last can still move to the line that is followed, where no way comes to them.
  const ends = laid.map((one, i): Laid => {
    const spot = i === 0 ? way.to : i === laid.length - 1 ? way.from : null;
    return spot === null ? one : { ...one, at: spot.at, spots: [spot] };
  });
  return { laid: ends, way: way.points };
}

/** The points of a drawing for its shape. `corners` says which of them a curve does not go through. */
export function pointsOf(
  laid: readonly Laid[],
  closing: readonly Point[] | null = null,
): { readonly points: readonly NodePoint[]; readonly corners: ReadonlySet<NodePoint> } {
  const points: NodePoint[] = [];
  const corners = new Set<NodePoint>();
  laid.forEach(({ put, at, way }, i) => {
    if (way !== null)
      for (const point of way) {
        corners.add(point);
        points.push(point);
      }
    const next = laid[i + 1];
    const isInStraight = i === 0 ? closing === null : way === null;
    const isOutStraight = next === undefined ? closing === null : next.way === null;
    const moved = (handle: Point): Point => ({
      x: handle.x + at.x - put.at.x,
      y: handle.y + at.y - put.at.y,
    });
    const node: NodePoint = {
      x: at.x,
      y: at.y,
      ...(put.in !== undefined && isInStraight ? { in: moved(put.in) } : {}),
      ...(put.out !== undefined && isOutStraight ? { out: moved(put.out) } : {}),
    };
    if (!isInStraight || !isOutStraight) corners.add(node);
    points.push(node);
  });
  if (closing !== null) points.push(...closing);
  return { points, corners };
}
