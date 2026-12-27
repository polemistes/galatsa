// SPDX-License-Identifier: GPL-3.0-or-later

// Divides a plane along lines: where they cross or lie over each other they are cut,
// and what is between them are faces, the smallest pieces no line goes through
// (docs/adr/0090-fine-borders.md). All in whole numbers, so that two lines through the
// same places are the same line there, and nothing is a hair's breadth off.
//
// x goes right and y goes down, as on a screen. The method is that of the script that
// divides the land of the world (packages/map-data/scripts/lib/overlay.ts). The lines are
// of somebody else's tiles: more of them, or more crossings, than a map can have are an
// error and no endless work.

/** Lines cross each other more than those of any map, or do not come to rest. */
export class TooTangled extends Error {}

/** The side of a cell that lines are looked for in. */
const CELL = 256;
/** A line that passes nearer to a point than this goes through it. */
const NEAR = 0.71;
/** How many times lines are cut again, since a cut moves them a little. */
const ROUNDS = 24;
/**
 * Pairs of lines and points that are looked at, and crossings that are found, at the most:
 * some ten times those of a coast full of islands.
 */
const MOST_LOOKS = 30_000_000;
const MOST_CROSSINGS = 200_000;
/** No place is farther than this from the middle, so that a place is one number. */
const FARTHEST = 2 ** 25;

const keyOf = (x: number, y: number): number =>
  (x + FARTHEST) * 2 * FARTHEST + (y + FARTHEST);

/** Lines on whole numbers, each between two points, with who they are of. */
export class Lines2D {
  readonly xs: number[] = [];
  readonly ys: number[] = [];
  readonly #index = new Map<number, number>();
  /** The ends of each segment: the lower number first. */
  from: number[] = [];
  to: number[] = [];
  /** The first of a segment's owners in `owners`; -1 none. */
  #first: number[] = [];
  #segments = new Map<number, number>();
  /** Whose a segment is, times two, plus one where that runs from `to` to `from`; and the next of the same segment. */
  readonly #owner: number[] = [];
  readonly #next: number[] = [];

  point(x: number, y: number): number {
    const [px, py] = [Math.round(x), Math.round(y)];
    if (!(Math.abs(px) < FARTHEST && Math.abs(py) < FARTHEST))
      throw new TooTangled("A place is far outside the map");
    const key = keyOf(px, py);
    const known = this.#index.get(key);
    if (known !== undefined) return known;
    this.#index.set(key, this.xs.length);
    this.xs.push(px);
    this.ys.push(py);
    return this.xs.length - 1;
  }

  /** Adds a line, x and y in turn, that belongs to `owner`. */
  add(line: readonly number[], owner: number): void {
    let before = -1;
    for (let i = 0; i + 1 < line.length; i += 2) {
      const point = this.point(line[i]!, line[i + 1]!);
      if (before >= 0) this.#segment(before, point, owner);
      before = point;
    }
  }

  #segment(a: number, b: number, owner: number): number {
    if (a === b) return -1;
    const [from, to] = a < b ? [a, b] : [b, a];
    const key = from * FARTHEST + to;
    let segment = this.#segments.get(key);
    if (segment === undefined) {
      segment = this.from.length;
      this.#segments.set(key, segment);
      this.from.push(from);
      this.to.push(to);
      this.#first.push(-1);
    }
    const word = 2 * owner + (a < b ? 0 : 1);
    this.#owner.push(word);
    this.#next.push(this.#first[segment]!);
    this.#first[segment] = this.#owner.length - 1;
    return segment;
  }

  /** Whose a segment is, and whether that runs from its `to` to its `from`: as many times as it was added. */
  *ownersOf(segment: number): Generator<readonly [owner: number, back: boolean]> {
    for (let at = this.#first[segment]!; at >= 0; at = this.#next[at]!)
      yield [this.#owner[at]! >> 1, (this.#owner[at]! & 1) === 1];
  }

  /** Cuts the segments where they cross or pass by a point, until none does. */
  cut(): void {
    let looks = 0;
    /** What was not there in the last round: only that can be cut or cut others. */
    let firstNew = 0;
    let fresh = new Uint8Array(this.from.length).fill(1);
    for (let round = 0; ; round++) {
      if (round === ROUNDS) throw new TooTangled("The lines do not come to rest");
      const points = this.xs.length;
      const cuts = new Map<number, Set<number>>();
      looks += this.#findCuts(cuts, fresh, firstNew, MOST_LOOKS - looks);
      if (cuts.size === 0) return;
      firstNew = points;
      const old = { from: this.from, to: this.to, first: this.#first };
      this.from = [];
      this.to = [];
      this.#first = [];
      this.#segments = new Map();
      const isFresh: number[] = [];
      for (let s = 0; s < old.from.length; s++) {
        const [a, b] = [old.from[s]!, old.to[s]!];
        const via = cuts.get(s);
        const chain = via === undefined ? [a, b] : [a, ...this.#inOrder(a, b, via), b];
        for (let at = old.first[s]!; at >= 0; at = this.#next[at]!) {
          const word = this.#owner[at]!;
          for (let i = 1; i < chain.length; i++) {
            const [p, q] = [chain[i - 1]!, chain[i]!];
            const made =
              (word & 1) === 0
                ? this.#segment(p, q, word >> 1)
                : this.#segment(q, p, word >> 1);
            if (made >= 0 && via !== undefined) isFresh[made] = 1;
          }
        }
      }
      fresh = Uint8Array.from({ length: this.from.length }, (_, s) => isFresh[s] ?? 0);
    }
  }

  #inOrder(a: number, b: number, via: ReadonlySet<number>): number[] {
    const { xs, ys } = this;
    const [dx, dy] = [xs[b]! - xs[a]!, ys[b]! - ys[a]!];
    const along = (p: number): number => (xs[p]! - xs[a]!) * dx + (ys[p]! - ys[a]!) * dy;
    return [...via].sort((p, q) => along(p) - along(q) || p - q);
  }

  #cellsOf(segment: number): Iterable<readonly [number, number]> {
    const { xs, ys } = this;
    const [a, b] = [this.from[segment]!, this.to[segment]!];
    return cellsAlong(xs[a]!, ys[a]!, xs[b]! - xs[a]!, ys[b]! - ys[a]!);
  }

  /** The points each segment has to go through. How many pairs were looked at. */
  #findCuts(
    cuts: Map<number, Set<number>>,
    fresh: Uint8Array,
    firstNew: number,
    most: number,
  ): number {
    const { xs, ys, from, to } = this;
    let [looks, crossings] = [0, 0];
    const cellOf = (cx: number, cy: number): number => cx * 2 ** 20 + cy;
    const pointCells = new Map<number, number[]>();
    const segmentCells = new Map<number, number[]>();
    const put = (cells: Map<number, number[]>, cell: number, value: number): void => {
      const list = cells.get(cell);
      if (list === undefined) cells.set(cell, [value]);
      else list.push(value);
    };
    const used = new Uint8Array(xs.length);
    for (let s = 0; s < from.length; s++) used[from[s]!] = used[to[s]!] = 1;
    for (let p = 0; p < xs.length; p++)
      if (used[p] === 1)
        put(pointCells, cellOf(Math.floor(xs[p]! / CELL), Math.floor(ys[p]! / CELL)), p);
    /** The cells with something new in them: nothing else can be cut again. */
    const open = new Set<number>();
    if (firstNew > 0) {
      for (let p = firstNew; p < xs.length; p++)
        open.add(cellOf(Math.floor(xs[p]! / CELL), Math.floor(ys[p]! / CELL)));
      for (let s = 0; s < from.length; s++)
        if (fresh[s] === 1)
          for (const cell of this.#cellsOf(s)) open.add(cellOf(...cell));
    }
    const want = (segment: number, point: number): void => {
      if (from[segment] === point || to[segment] === point) return;
      const set = cuts.get(segment);
      if (set === undefined) cuts.set(segment, new Set([point]));
      else set.add(point);
    };
    for (let s = 0; s < from.length; s++) {
      const [a, b] = [from[s]!, to[s]!];
      const [ax, ay] = [xs[a]!, ys[a]!];
      const [dx, dy] = [xs[b]! - ax, ys[b]! - ay];
      const squared = dx * dx + dy * dy;
      const isFresh = fresh[s] === 1;
      for (const [cx, cy] of this.#cellsOf(s)) {
        const cell = cellOf(cx, cy);
        if (firstNew > 0 && !open.has(cell)) continue;
        for (const p of pointCells.get(cell) ?? []) {
          if (++looks > most) throw new TooTangled("There are too many lines");
          if (p === a || p === b || !(isFresh || p >= firstNew)) continue;
          const [px, py] = [xs[p]! - ax, ys[p]! - ay];
          const along = px * dx + py * dy;
          if (along <= 0 || along >= squared) continue;
          const across = px * dy - py * dx;
          if (across * across < NEAR * NEAR * squared) want(s, p);
        }
        const others = segmentCells.get(cell);
        if (others === undefined) {
          segmentCells.set(cell, [s]);
          continue;
        }
        for (const other of others) {
          if (++looks > most) throw new TooTangled("There are too many lines");
          if (!isFresh && fresh[other] !== 1) continue;
          const [c, d] = [from[other]!, to[other]!];
          if (c === a || c === b || d === a || d === b) continue;
          const [cxs, cys] = [xs[c]! - ax, ys[c]! - ay];
          const [ex, ey] = [xs[d]! - xs[c]!, ys[d]! - ys[c]!];
          const side1 = dx * cys - dy * cxs;
          const side2 = dx * (cys + ey) - dy * (cxs + ex);
          if (side1 === 0 || side2 === 0 || side1 > 0 === side2 > 0) continue;
          const side3 = ey * cxs - ex * cys;
          const side4 = ex * (dy - cys) - ey * (dx - cxs);
          if (side3 === 0 || side4 === 0 || side3 > 0 === side4 > 0) continue;
          const t = side3 / (side3 - side4);
          if (++crossings > MOST_CROSSINGS)
            throw new TooTangled("Too many lines cross each other");
          const crossing = this.point(ax + dx * t, ay + dy * t);
          want(s, crossing);
          want(other, crossing);
        }
        others.push(s);
      }
    }
    return looks;
  }
}

/** The cells a segment goes through, and those right beside it. */
function* cellsAlong(
  x: number,
  y: number,
  dx: number,
  dy: number,
): Generator<readonly [number, number]> {
  const left = Math.min(x, x + dx) - 1;
  const right = Math.max(x, x + dx) + 1;
  const slope = dx === 0 ? 0 : dy / dx;
  for (let cx = Math.floor(left / CELL); cx <= Math.floor(right / CELL); cx++) {
    let low = Math.min(y, y + dy);
    let high = Math.max(y, y + dy);
    if (dx !== 0) {
      const at = (column: number): number =>
        y + slope * (Math.max(left, Math.min(right, column)) - x);
      const [one, two] = [at(cx * CELL), at((cx + 1) * CELL)];
      low = Math.max(low, Math.min(one, two));
      high = Math.min(high, Math.max(one, two));
    }
    const top = Math.floor((low - 1) / CELL);
    const foot = Math.floor((high + 1) / CELL);
    for (let cy = top; cy <= foot; cy++) yield [cx, cy];
  }
}

/**
 * The faces between lines that have been cut. Half `2 * s` of a segment goes from `from`
 * to `to` and has a face on its right, as seen; half `2 * s + 1` is the way back.
 */
export class Faces {
  readonly lines: Lines2D;
  /** The next half round the face on the right. */
  readonly next: Int32Array;
  /** The face on the right of each half; the first is all that is outside. */
  readonly faceOf: Int32Array;
  /** How many faces there are. */
  readonly count: number;
  /** The size of each, and how long its edge is; of the outside 0. */
  readonly size: Float64Array;
  readonly round: Float64Array;

  constructor(lines: Lines2D) {
    this.lines = lines;
    const { xs, ys, from, to } = lines;
    this.next = nextHalves(lines);
    const { next } = this;
    const halves = next.length;
    const loopOf = new Int32Array(halves).fill(-1);
    const loops: { start: number; area: number; leftmost: number }[] = [];
    for (let start = 0; start < halves; start++) {
      if (loopOf[start] !== -1) continue;
      let [area, half, leftmost] = [0, start, start];
      do {
        loopOf[half] = loops.length;
        const [a, b] = [this.startOf(half), this.endOf(half)];
        area += (xs[a]! * ys[b]! - xs[b]! * ys[a]!) / 2;
        if (xs[a]! < xs[this.startOf(leftmost)]!) leftmost = half;
        half = next[half]!;
      } while (half !== start);
      // More than 0 where it runs clockwise as seen: round the outside of its face.
      loops.push({ start, area, leftmost });
    }

    // What lies in a face is found by looking left from its leftmost point: the first
    // line there has the same face on that side.
    const rows = new Map<number, number[]>();
    for (let s = 0; s < from.length; s++) {
      const [y0, y1] = [ys[from[s]!]!, ys[to[s]!]!];
      if (y0 === y1) continue;
      const last = Math.floor(Math.max(y0, y1) / CELL);
      for (let row = Math.floor(Math.min(y0, y1) / CELL); row <= last; row++) {
        const list = rows.get(row);
        if (list === undefined) rows.set(row, [s]);
        else list.push(s);
      }
    }
    const isOuter = (loop: number): boolean => loops[loop]!.area > 0;
    /** The loop on the near side of what is left of a loop; -1 for nothing. */
    const beside = (loop: number): number => {
      const point = this.startOf(loops[loop]!.leftmost);
      const [x, y] = [xs[point]!, ys[point]!];
      let [best, half] = [-Infinity, -1];
      for (const s of rows.get(Math.floor(y / CELL)) ?? []) {
        const [a, b] = [from[s]!, to[s]!];
        const [ay, by] = [ys[a]!, ys[b]!];
        if (ay > y === by > y) continue;
        const at = xs[a]! + ((y - ay) / (by - ay)) * (xs[b]! - xs[a]!);
        // Down along the line, what is right of it is on the right hand's other side.
        if (at < x && at > best) [best, half] = [at, by > ay ? 2 * s + 1 : 2 * s];
      }
      return half < 0 ? -1 : loopOf[half]!;
    };
    const faceOfLoop = new Int32Array(loops.length).fill(-1);
    let count = 1;
    for (let loop = 0; loop < loops.length; loop++)
      if (isOuter(loop)) faceOfLoop[loop] = count++;
    for (let loop = 0; loop < loops.length; loop++) {
      const way: number[] = [];
      let at = loop;
      while (at >= 0 && faceOfLoop[at] === -1) {
        way.push(at);
        // Farther and farther left, so it ends; each is marked in case it does not.
        faceOfLoop[at] = 0;
        at = beside(at);
      }
      const face = at < 0 ? 0 : faceOfLoop[at]!;
      for (const one of way) faceOfLoop[one] = face;
    }
    this.count = count;
    this.faceOf = loopOf.map((loop) => faceOfLoop[loop]!);
    this.size = new Float64Array(count);
    this.round = new Float64Array(count);
    for (const [loop, { area }] of loops.entries()) {
      const face = faceOfLoop[loop]!;
      if (face > 0) this.size[face]! += area;
    }
    for (let half = 0; half < halves; half++) {
      const face = this.faceOf[half]!;
      if (face > 0) this.round[face]! += this.lengthOf(half);
    }
  }

  startOf(half: number): number {
    return (half & 1) === 0 ? this.lines.from[half >> 1]! : this.lines.to[half >> 1]!;
  }

  endOf(half: number): number {
    return this.startOf(half ^ 1);
  }

  lengthOf(half: number): number {
    const { xs, ys } = this.lines;
    const [a, b] = [this.startOf(half), this.endOf(half)];
    return Math.hypot(xs[b]! - xs[a]!, ys[b]! - ys[a]!);
  }

  /**
   * The face at each place of a grid that begins at `x`, `y` and has `step` between its
   * places, row by row. No place may be on a line's end: a half added to `y` sees to it.
   */
  at(grid: Grid): Int32Array {
    const { xs, ys, from, to } = this.lines;
    const { x, y, step, columns, rows } = grid;
    const out = new Int32Array(columns * rows);
    const crossings: { readonly x: number; readonly face: number }[][] = Array.from(
      { length: rows },
      () => [],
    );
    for (let s = 0; s < from.length; s++) {
      const [a, b] = [from[s]!, to[s]!];
      const [ay, by] = [ys[a]!, ys[b]!];
      const first = Math.max(0, Math.ceil((Math.min(ay, by) - y) / step));
      const last = Math.min(rows - 1, Math.floor((Math.max(ay, by) - y) / step));
      for (let row = first; row <= last; row++) {
        const down = y + row * step;
        if (ay > down === by > down) continue;
        crossings[row]!.push({
          x: xs[a]! + ((down - ay) / (by - ay)) * (xs[b]! - xs[a]!),
          face: this.faceOf[by > ay ? 2 * s + 1 : 2 * s]!,
        });
      }
    }
    for (const [row, list] of crossings.entries()) {
      list.sort((p, q) => p.x - q.x);
      let [i, face] = [0, 0];
      for (let column = 0; column < columns; column++) {
        while (i < list.length && list[i]!.x <= x + column * step) face = list[i++]!.face;
        out[row * columns + column] = face;
      }
    }
    return out;
  }
}

/** Places on an even grid. */
export interface Grid {
  readonly x: number;
  readonly y: number;
  readonly step: number;
  readonly columns: number;
  readonly rows: number;
}

/** For each half, the next one round the face on its right: at its end, the sharpest turn right. */
function nextHalves({ xs, ys, from, to }: Lines2D): Int32Array {
  const halves = 2 * from.length;
  const startOf = (h: number): number => ((h & 1) === 0 ? from[h >> 1]! : to[h >> 1]!);
  const first = new Int32Array(xs.length + 1);
  for (let h = 0; h < halves; h++) first[startOf(h) + 1]!++;
  for (let p = 0; p < xs.length; p++) first[p + 1]! += first[p]!;
  const filled = first.slice();
  const leaving = new Int32Array(halves);
  for (let h = 0; h < halves; h++) leaving[filled[startOf(h)]!++] = h;
  const next = new Int32Array(halves);
  for (let p = 0; p < xs.length; p++) {
    const round = leaving.subarray(first[p]!, first[p + 1]!);
    if (round.length > 2) {
      const way = (h: number): readonly [number, number] => {
        const other = startOf(h ^ 1);
        return [xs[other]! - xs[p]!, ys[other]! - ys[p]!];
      };
      round.sort((g, h) => compareWays(way(g), way(h)) || g - h);
    }
    // Clockwise as seen, they lie one after another: coming in by one, the way out that
    // is right before it is the first on the right hand.
    for (let i = 0; i < round.length; i++)
      next[round[i]! ^ 1] = round[(i + round.length - 1) % round.length]!;
  }
  return next;
}

/** Orders directions clockwise as seen, from the right, exactly. */
function compareWays(a: readonly [number, number], b: readonly [number, number]): number {
  const half = ([x, y]: readonly [number, number]): number =>
    y > 0 || (y === 0 && x > 0) ? 0 : 1;
  return half(a) - half(b) || b[0] * a[1] - a[0] * b[1];
}
