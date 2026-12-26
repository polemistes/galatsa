// SPDX-License-Identifier: GPL-3.0-or-later

// Boxes round things on the globe, in steps. A box can reach across the date line: its
// west side is where it starts, and its width says how far east it goes.

import { type Points, POLE, STEPS, wrap } from "./grid.ts";

/** West, south, width, height. */
export type Box = readonly [number, number, number, number];

/** The box round a line of points, the first again at the end if it is a ring. */
export function boxOf(points: Points, line: readonly number[]): Box {
  let x = 0;
  let west = 0;
  let east = 0;
  let south = Infinity;
  let north = -Infinity;
  for (const [i, point] of line.entries()) {
    if (i > 0) x += points.dx(line[i - 1]!, point);
    west = Math.min(west, x);
    east = Math.max(east, x);
    south = Math.min(south, points.ys[point]!);
    north = Math.max(north, points.ys[point]!);
  }
  // A ring round the globe holds the pole on its right.
  if (Math.abs(x) > STEPS / 2) {
    if (x > 0) south = -POLE;
    else north = POLE;
    return [-STEPS / 2, south, STEPS, north - south];
  }
  if (east - west >= STEPS) return [-STEPS / 2, south, STEPS, north - south];
  return [wrap(points.xs[line[0]!]! + west), south, east - west, north - south];
}

/** The smallest box round several, going whichever way round the globe is shorter. */
export function joinBoxes(boxes: readonly Box[]): Box {
  const south = Math.min(...boxes.map((box) => box[1]));
  const north = Math.max(...boxes.map((box) => box[1] + box[3]));
  const spans = boxes
    .flatMap((box): [number, number][] => {
      const from = box[0] + STEPS / 2;
      const to = from + box[2];
      return to > STEPS
        ? [
            [from, STEPS],
            [0, to - STEPS],
          ]
        : [[from, to]];
    })
    .sort((a, b) => a[0] - b[0]);
  // The widest gap between them is what the box leaves out.
  let end = spans[0]![1];
  let widest = -1;
  let west = 0;
  for (const [from, to] of spans.slice(1)) {
    if (from - end > widest) {
      widest = from - end;
      west = from;
    }
    end = Math.max(end, to);
  }
  const last = spans[0]![0] + STEPS - end;
  if (last > widest) {
    widest = last;
    west = spans[0]![0];
  }
  if (widest <= 0) return [-STEPS / 2, south, STEPS, north - south];
  return [wrap(west - STEPS / 2), south, STEPS - widest, north - south];
}
