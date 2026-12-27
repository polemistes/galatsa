// SPDX-License-Identifier: GPL-3.0-or-later

// Lines and areas that are on a flat map already: cut at a rectangle, and joined where
// their ends meet (docs/adr/0087-drawing-fine-maps.md, "What the data must be"). x and y
// in turn; a ring's last point is not the first again.

import { halfOf } from "./pieces.ts";

export type Line = readonly number[];
/** Left, top, right and bottom. */
export type Box = readonly [x0: number, y0: number, x1: number, y1: number];

/** The part of an area in a rectangle, all its rings together. */
export const within = (rings: readonly Line[], [x0, y0, x1, y1]: Box): Line[] =>
  halfOf(halfOf(halfOf(halfOf(rings, 0, x0, 1), 0, -x1, -1), 1, y0, 1), 1, -y1, -1);

/** Half the sides of a ring times each other: more than 0 for one that runs clockwise as seen. */
export function sizeOf(ring: Line): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    sum += ring[j]! * ring[i + 1]! - ring[i]! * ring[j + 1]!;
  return sum / 2;
}

export function lengthOf(line: Line): number {
  let sum = 0;
  for (let i = 2; i < line.length; i += 2)
    sum += Math.hypot(line[i]! - line[i - 2]!, line[i + 1]! - line[i - 1]!);
  return sum;
}

/** The pieces of a line that are in a rectangle. */
export function lineWithin(line: Line, [x0, y0, x1, y1]: Box): number[][] {
  const out: number[][] = [];
  let piece: number[] = [];
  const close = (): void => {
    if (piece.length >= 4) out.push(piece);
    piece = [];
  };
  for (let i = 0; i + 3 < line.length; i += 2) {
    const [ax, ay, bx, by] = [line[i]!, line[i + 1]!, line[i + 2]!, line[i + 3]!];
    let [from, to] = [0, 1];
    // How far inside each side of the rectangle the stretch begins, and what it gains.
    for (const [inside, gain] of [
      [ax - x0, bx - ax],
      [x1 - ax, ax - bx],
      [ay - y0, by - ay],
      [y1 - ay, ay - by],
    ] as const)
      if (gain > 0) from = Math.max(from, -inside / gain);
      else if (gain < 0) to = Math.min(to, -inside / gain);
      else if (inside < 0) to = -1;
    if (from >= to) {
      close();
      continue;
    }
    if (piece.length === 0) piece.push(ax + from * (bx - ax), ay + from * (by - ay));
    if (to === 1) piece.push(bx, by);
    else {
      piece.push(ax + to * (bx - ax), ay + to * (by - ay));
      close();
    }
  }
  close();
  return out;
}

/** The stretches of a ring that are in a rectangle; all of it, closed, where none is outside. */
export function ringWithin(ring: Line, box: Box): number[][] {
  const [x, y] = [ring[0]!, ring[1]!];
  const pieces = lineWithin([...ring, x, y], box);
  const [first, last] = [pieces[0], pieces.at(-1)];
  // One that was parted only where the ring begins.
  if (
    first === undefined ||
    last === undefined ||
    first === last ||
    first[0] !== x ||
    first[1] !== y ||
    last.at(-2) !== x ||
    last.at(-1) !== y
  )
    return pieces;
  return [[...last, ...first.slice(2)], ...pieces.slice(1, -1)];
}

/** Numbers places, the same for two that are no farther apart than `reach`: rounded, two beside each other could be parted. */
class Places {
  readonly #reach: number;
  readonly #cells = new Map<
    string,
    { readonly x: number; readonly y: number; readonly place: number }[]
  >();
  #count = 0;

  constructor(reach: number) {
    this.#reach = reach;
  }

  of(x: number, y: number): number {
    const reach = this.#reach;
    const [column, row] = [Math.floor(x / reach), Math.floor(y / reach)];
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const one of this.#cells.get(`${column + i} ${row + j}`) ?? [])
          if (Math.hypot(one.x - x, one.y - y) <= reach) return one.place;
    const place = this.#count++;
    const key = `${column} ${row}`;
    const cell = this.#cells.get(key);
    if (cell === undefined) this.#cells.set(key, [{ x, y, place }]);
    else cell.push({ x, y, place });
    return place;
  }
}

/** Where more ends than this meet, nothing says which of them go on in which. */
const MOST_ENDS = 12;

/**
 * Joins lines whose ends are no farther apart than `reach`: where several meet, the two
 * that run on most nearly straight. Never back the way it came, more than a right angle:
 * the two sides of a motorway that end in one place would be one line with a spike, and
 * spikes are the first that go when points are left out.
 */
export function joined(lines: readonly Line[], reach: number): number[][] {
  /** The place of an end, or the one beside it: each line has two ends, 2n and 2n + 1. */
  const pointOf = (end: number, inwards: 0 | 1): readonly [number, number] => {
    const line = lines[end >> 1]!;
    const i = end % 2 === 0 ? 2 * inwards : line.length - 2 - 2 * inwards;
    return [line[i]!, line[i + 1]!];
  };
  const places = new Places(reach);
  const meeting = new Map<number, number[]>();
  for (let end = 0; end < 2 * lines.length; end++) {
    const place = places.of(...pointOf(end, 0));
    const ends = meeting.get(place);
    if (ends === undefined) meeting.set(place, [end]);
    else ends.push(end);
  }
  const next = new Int32Array(2 * lines.length).fill(-1);
  for (const ends of meeting.values()) {
    if (ends.length < 2 || ends.length > MOST_ENDS) continue;
    const ways = ends.map((end) => {
      const [ax, ay] = pointOf(end, 0);
      const [bx, by] = pointOf(end, 1);
      const long = Math.hypot(bx - ax, by - ay) || 1;
      return [(bx - ax) / long, (by - ay) / long] as const;
    });
    const pairs: { readonly a: number; readonly b: number; readonly bend: number }[] = [];
    for (let i = 0; i < ends.length; i++)
      for (let j = i + 1; j < ends.length; j++) {
        if (ends[i]! >> 1 === ends[j]! >> 1) continue;
        // -1 where the one goes straight on in the other, 1 where it turns back.
        const bend = ways[i]![0] * ways[j]![0] + ways[i]![1] * ways[j]![1];
        if (bend <= (ends.length > 2 ? -0.5 : 0))
          pairs.push({ a: ends[i]!, b: ends[j]!, bend });
      }
    pairs.sort((p, q) => p.bend - q.bend);
    for (const { a, b } of pairs)
      if (next[a] === -1 && next[b] === -1) [next[a], next[b]] = [b, a];
  }
  const out: number[][] = [];
  const done = new Uint8Array(lines.length);
  const walk = (start: number): void => {
    const all: number[] = [];
    // In at an end, out at the other, and on in what is joined to that.
    for (let end = start; end !== -1 && done[end >> 1] === 0; end = next[end ^ 1]!) {
      done[end >> 1] = 1;
      const line = lines[end >> 1]!;
      for (let n = all.length === 0 ? 0 : 2; n < line.length; n += 2) {
        const i = end % 2 === 0 ? n : line.length - 2 - n;
        all.push(line[i]!, line[i + 1]!);
      }
    }
    out.push(all);
  };
  for (let end = 0; end < 2 * lines.length; end++)
    if (next[end] === -1 && done[end >> 1] === 0) walk(end);
  // What is left goes round.
  for (let line = 0; line < lines.length; line++) if (done[line] === 0) walk(2 * line);
  return out;
}
