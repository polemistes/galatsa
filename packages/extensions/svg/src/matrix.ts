// SPDX-License-Identifier: GPL-3.0-or-later

// Affine transforms, and runs of points with the handles of cubic curves:
// what the SVG reader makes (docs/adr/0054) and the command that turns it
// into shapes places. Kept apart from the reader, which is loaded only when
// an SVG is converted.

/** An affine transform [a b c d e f]: x' = a x + c y + e, y' = b x + d y + f. */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** m applied after n: a point goes through n, then m. */
export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function translate(x: number, y: number): Matrix {
  return [1, 0, 0, 1, x, y];
}

export function scale(x: number, y = x): Matrix {
  return [x, 0, 0, y, 0, 0];
}

export function rotate(radians: number): Matrix {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return [c, s, -s, c, 0, 0];
}

export interface XY {
  readonly x: number;
  readonly y: number;
}

export function apply(m: Matrix, p: XY): XY {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** How much a transform scales lengths: the square root of its area factor. */
export function meanScale(m: Matrix): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

/**
 * A transform as a turn and an even scale, when it is one (within a part in
 * a thousand): no skew, no different scales across and down, no mirroring.
 */
export function similarity(m: Matrix): { rotation: number; scale: number } | null {
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  if (!(sx > 0) || !(sy > 0)) return null;
  const dot = (m[0] * m[2] + m[1] * m[3]) / (sx * sy);
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(dot) > 1e-3 || Math.abs(sx - sy) > 1e-3 * Math.max(sx, sy) || det < 0)
    return null;
  return { rotation: Math.atan2(m[1], m[0]), scale: sx };
}

/** A point of a run, with the handles of the curves into and out of it (as a free shape's). */
export interface RunPoint {
  readonly x: number;
  readonly y: number;
  readonly in?: XY;
  readonly out?: XY;
}

export interface Run {
  readonly closed: boolean;
  readonly points: readonly RunPoint[];
}

/** A run through every point and handle of runs, mapped. */
export function mapRuns(runs: readonly Run[], m: Matrix): Run[] {
  const map = (p: XY): XY => apply(m, p);
  return runs.map((run) => ({
    closed: run.closed,
    points: run.points.map((p) => ({
      ...map(p),
      ...(p.in !== undefined ? { in: map(p.in) } : {}),
      ...(p.out !== undefined ? { out: map(p.out) } : {}),
    })),
  }));
}
