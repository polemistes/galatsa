// SPDX-License-Identifier: GPL-3.0-or-later

// The lines of the world put together so that they can be followed
// (docs/adr/0085-following-lines-on-a-map.md): coasts, borders, shores, rivers and
// the borders of provinces, parted wherever one meets another, with the places they
// meet in and what lies where. It is made in the worker (worker.ts) of the world's
// data, and searched in the page (../line-net.ts), which can then answer at once while
// the pointer moves. All of it is lists of numbers, handed over without a copy.

import { placeOf, pointsBetween } from "./rings.ts";
import type {
  LineKind,
  LinesRequest,
  LineSource,
  MissingData,
  Position,
  SourceLine,
} from "./source.ts";

/** The kinds, by the numbers they have in `WorldLines.kinds`. */
export const LINE_KINDS = [
  "coast",
  "border",
  "lake",
  "river",
  "province",
  "road",
] as const satisfies readonly LineKind[];
/** Added to the number of a kind: not seen, and only gone along. */
export const HIDDEN = 128;

/** Lines between the places they meet in; the lines of the world are some ten thousand. */
export interface WorldLines {
  /** Longitude and latitude of every point, line after line. */
  readonly points: Float64Array<ArrayBuffer>;
  /** Where each line begins among the points; at the end, how many points there are. */
  readonly starts: Uint32Array<ArrayBuffer>;
  /** What each line is: its place in LINE_KINDS, and HIDDEN. */
  readonly kinds: Uint8Array<ArrayBuffer>;
  /** The meeting places each line goes between, two by two; the same twice for one that goes round. */
  readonly ends: Uint32Array<ArrayBuffer>;
  readonly meetings: number;
  /** Where the sides in each square of the globe begin in `sides`. */
  readonly cells: Uint32Array<ArrayBuffer>;
  /** The sides, by their first point. */
  readonly sides: Uint32Array<ArrayBuffer>;
}

export interface MadeLines extends WorldLines {
  readonly coarser: MissingData | false;
}

/** The numbers that can be handed over from the worker and not copied. */
export const buffersOf = (lines: WorldLines): ArrayBuffer[] =>
  [lines.points, lines.starts, lines.kinds, lines.ends, lines.cells, lines.sides].map(
    ({ buffer }) => buffer,
  );

// ---------------------------------------------------------------------------
// What lies where
// ---------------------------------------------------------------------------

/** The side of a square, in degrees. */
const CELL = 0.5;
const COLUMNS = 360 / CELL;
const ROWS = 180 / CELL;

/** Longitude `to` as it is counted from `from`, by the shortest way round. */
export const nearLongitude = (to: number, from: number): number =>
  to - 360 * Math.round((to - from) / 360);

/** Goes through the squares that a rectangle touches, given by their numbers; east may be past 180. */
export function eachCell(
  west: number,
  south: number,
  east: number,
  north: number,
  visit: (cell: number) => void,
): void {
  const row = (latitude: number): number =>
    Math.max(0, Math.min(ROWS - 1, Math.floor((latitude + 90) / CELL)));
  const first = Math.floor((west + 180) / CELL);
  const last = Math.min(first + COLUMNS - 1, Math.floor((east + 180) / CELL));
  const top = row(north);
  for (let y = row(south); y <= top; y++)
    for (let x = first; x <= last; x++)
      visit(y * COLUMNS + (((x % COLUMNS) + COLUMNS) % COLUMNS));
}

/** The sides of lines by the squares they are in. */
function sorted(
  points: Float64Array,
  starts: Uint32Array,
): Pick<WorldLines, "cells" | "sides"> {
  const each = (visit: (cell: number, side: number) => void): void => {
    for (let line = 0; line + 1 < starts.length; line++)
      for (let i = starts[line]!; i + 1 < starts[line + 1]!; i++) {
        const [ax, ay] = [points[2 * i]!, points[2 * i + 1]!];
        const [bx, by] = [nearLongitude(points[2 * i + 2]!, ax), points[2 * i + 3]!];
        eachCell(
          Math.min(ax, bx),
          Math.min(ay, by),
          Math.max(ax, bx),
          Math.max(ay, by),
          (cell) => visit(cell, i),
        );
      }
  };
  const cells = new Uint32Array(COLUMNS * ROWS + 1);
  each((cell) => cells[cell + 1]!++);
  for (let i = 1; i < cells.length; i++) cells[i]! += cells[i - 1]!;
  const sides = new Uint32Array(cells.at(-1)!);
  const next = cells.slice(0, -1);
  each((cell, side) => (sides[next[cell]!++] = side));
  return { cells, sides };
}

/** Which line a point belongs to. */
export function lineOf(starts: Uint32Array, point: number): number {
  let [low, high] = [0, starts.length - 1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (starts[middle]! <= point) low = middle;
    else high = middle;
  }
  return low;
}

// ---------------------------------------------------------------------------
// Rivers in lakes
// ---------------------------------------------------------------------------

/**
 * The lakes a map shows, which it draws over its rivers
 * (docs/adr/0087-drawing-fine-maps.md): what is in one is not seen.
 */
export class Lakes {
  /** The rings of each lake, holes too: a place is in it that an odd number of them go round. */
  readonly #lakes: (readonly (readonly Position[])[])[] = [];
  /** The lakes in each square of the globe. */
  readonly #cells = new Map<number, number[]>();

  add(rings: readonly (readonly Position[])[]): void {
    const lake = this.#lakes.push(rings) - 1;
    let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ring of rings)
      for (const [longitude, latitude] of ring) {
        west = Math.min(west, longitude);
        east = Math.max(east, longitude);
        south = Math.min(south, latitude);
        north = Math.max(north, latitude);
      }
    if (!(west <= east)) return;
    eachCell(west, south, east, north, (cell) => {
      const there = this.#cells.get(cell);
      if (there === undefined) this.#cells.set(cell, [lake]);
      else there.push(lake);
    });
  }

  #has([x, y]: Position): boolean {
    let isIn = false;
    eachCell(x, y, x, y, (cell) => {
      for (const lake of this.#cells.get(cell) ?? []) {
        let isOdd = false;
        for (const ring of this.#lakes[lake]!)
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i++) {
            const [ax, ay] = ring[j]!;
            const [bx, by] = ring[i]!;
            if (ay > y !== by > y && x < ax + ((bx - ax) * (y - ay)) / (by - ay))
              isOdd = !isOdd;
          }
        isIn ||= isOdd;
      }
    });
    return isIn;
  }

  /** A line in the stretches that lie in a lake and those that do not, from point to point of it. */
  parts(places: readonly Position[]): { places: Position[]; isHidden: boolean }[] {
    const out: { places: Position[]; isHidden: boolean }[] = [];
    for (let i = 1; i < places.length; i++) {
      const [a, b] = [places[i - 1]!, places[i]!];
      const isHidden = this.#has([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      const last = out.at(-1);
      if (last?.isHidden === isHidden) last.places.push(b);
      else out.push({ places: [a, b], isHidden });
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Lines that meet
// ---------------------------------------------------------------------------

/**
 * A river may stop this many degrees (a kilometre) from the line it runs out in, or
 * from the river it is a part of, where a dam or a small lake is between them: the
 * way goes on over the gap. On a map of fetched details it is under a pixel: a road
 * ends on another, but not in a point of it.
 */
const GAP = 1 / 111;

/** A point put into a line: after the point `after` of it. */
interface Joint {
  readonly after: number;
  readonly along: number;
  readonly place: Position;
}

/** The lines one after another as they come, and what lies where. */
interface Raw extends Pick<WorldLines, "points" | "starts" | "cells" | "sides"> {
  readonly lines: readonly SourceLine[];
}

function laidOut(lines: readonly SourceLine[]): Raw {
  const starts = new Uint32Array(lines.length + 1);
  lines.forEach(({ places }, i) => (starts[i + 1] = starts[i]! + places.length));
  const points = new Float64Array(2 * starts.at(-1)!);
  let at = 0;
  for (const { places } of lines)
    for (const [longitude, latitude] of places) {
      points[at++] = longitude;
      points[at++] = latitude;
    }
  return { lines, points, starts, ...sorted(points, starts) };
}

/** The nearest point of another line, within GAP. */
function across({ points, starts, cells, sides }: Raw, place: Position, own: number) {
  const [x, y] = place;
  const wide = Math.max(0.01, Math.cos((y * Math.PI) / 180));
  let best = GAP;
  let found: (Joint & { readonly line: number }) | null = null;
  eachCell(x - GAP / wide, y - GAP, x + GAP / wide, y + GAP, (cell) => {
    for (let k = cells[cell]!; k < cells[cell + 1]!; k++) {
      const i = sides[k]!;
      const ax = (nearLongitude(points[2 * i]!, x) - x) * wide;
      const ay = points[2 * i + 1]! - y;
      const dx = (nearLongitude(points[2 * i + 2]!, x) - x) * wide - ax;
      const dy = points[2 * i + 3]! - y - ay;
      const long = dx * dx + dy * dy;
      const t = long === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / long));
      const far = Math.hypot(ax + t * dx, ay + t * dy);
      if (far >= best) continue;
      const line = lineOf(starts, i);
      if (line === own) continue;
      best = far;
      const at: Position = [
        points[2 * i]! +
          t * (nearLongitude(points[2 * i + 2]!, points[2 * i]!) - points[2 * i]!),
        points[2 * i + 1]! + t * (points[2 * i + 3]! - points[2 * i + 1]!),
      ];
      found = { line, after: i - starts[line]!, along: t, place: at };
    }
  });
  return found as (Joint & { readonly line: number }) | null;
}

/**
 * Lines parted in every place where another ends, so that a way can go from any to
 * any, with what a river needs over its gaps.
 */
function parted(lines: readonly SourceLine[]): SourceLine[] {
  /** How many lines end in a place. */
  const ends = new Map<number, number>();
  for (const { places } of lines)
    for (const end of [places[0]!, places.at(-1)!]) {
      const key = placeOf(end);
      ends.set(key, (ends.get(key) ?? 0) + 1);
    }
  /** The places inside a line where another ends. */
  const met = new Set<number>();
  for (const { places } of lines)
    for (let i = 1; i + 1 < places.length; i++) {
      const key = placeOf(places[i]!);
      if (ends.has(key)) met.add(key);
    }

  const joints = new Map<number, Joint[]>();
  const bridges: SourceLine[] = [];
  const loose = lines.flatMap(({ kind, places }, line) =>
    kind !== "river" && kind !== "road"
      ? []
      : [places[0]!, places.at(-1)!].flatMap((end) => {
          const key = placeOf(end);
          return ends.get(key) === 1 && !met.has(key) ? [{ line, end }] : [];
        }),
  );
  if (loose.length > 0) {
    const raw = laidOut(lines);
    for (const { line, end } of loose) {
      const joint = across(raw, end, line);
      if (joint === null) continue;
      const { kind } = lines[line]!;
      bridges.push({ kind, isHidden: true, places: [end, joint.place] });
      const known = joints.get(joint.line);
      if (known === undefined) joints.set(joint.line, [joint]);
      else known.push(joint);
    }
  }

  const out: SourceLine[] = [];
  lines.forEach((line, n) => {
    const { places } = line;
    const own = (joints.get(n) ?? []).sort(
      (a, b) => a.after - b.after || a.along - b.along,
    );
    let from: Position[] = [places[0]!];
    const add = (place: Position): void => {
      if (placeOf(place) !== placeOf(from.at(-1)!)) from.push(place);
    };
    const part = (): void => {
      if (from.length > 1) out.push({ ...line, places: from });
      from = [from.at(-1)!];
    };
    let next = 0;
    places.forEach((place, i) => {
      if (i > 0) add(place);
      if (met.has(placeOf(place))) part();
      for (; next < own.length && own[next]!.after === i; next++) {
        add(own[next]!.place);
        part();
      }
    });
    part();
  });
  return [...out, ...bridges];
}

/** A line with points between those that are far apart, as the globe has it. */
const withPoints = (places: readonly Position[]): Position[] =>
  places.flatMap((place, i): Position[] => {
    const next = places[i + 1];
    return next === undefined ? [place] : [place, ...pointsBetween(place, next)];
  });

/** Puts lines together to a net. `isFlat`: a side is straight on the map, and not as the globe has it. */
export function netOf(lines: readonly SourceLine[], isFlat = false): WorldLines {
  const all = parted(
    lines
      .filter(({ places }) => places.length > 1)
      .map((line) => (isFlat ? line : { ...line, places: withPoints(line.places) })),
  );
  const { points, starts, cells, sides } = laidOut(all);
  const numbers = new Map<number, number>();
  const numberOf = (place: Position): number => {
    const key = placeOf(place);
    let number = numbers.get(key);
    if (number === undefined) numbers.set(key, (number = numbers.size));
    return number;
  };
  const ends = new Uint32Array(2 * all.length);
  const kinds = new Uint8Array(all.length);
  all.forEach(({ kind, isHidden, places }, i) => {
    kinds[i] = LINE_KINDS.indexOf(kind) + (isHidden === true ? HIDDEN : 0);
    ends[2 * i] = numberOf(places[0]!);
    ends[2 * i + 1] = numberOf(places.at(-1)!);
  });
  return { points, starts, kinds, ends, meetings: numbers.size, cells, sides };
}

/**
 * Lines that are on a flat map already, one after another as numbers: a map of fetched
 * details has its lines itself (docs/adr/0089-details-for-a-map.md). The places are in
 * degrees of a globe of their own, so small a part of it that it is as good as flat.
 */
export interface FlatLines {
  /** x and y of every point, line after line. */
  readonly points: Float64Array;
  /** Where each line begins among the points; at the end, how many points there are. */
  readonly starts: Uint32Array;
  /** What each line is: its place in LINE_KINDS, or WATER for a ring of water. */
  readonly kinds: Uint8Array;
  /** Which water each ring is of; 0 for the lines. */
  readonly waters: Uint32Array;
}
/** A ring of an area of water: what is in it is not seen. */
export const WATER = 255;

/** How long the sides of a river are at the most, to tell where it goes into a lake: ten pixels or so. */
const RIVER_SIDE = 0.1;

const inShortSides = (places: readonly Position[]): Position[] =>
  places.flatMap(([x, y], i): Position[] => {
    const [dx, dy] = [(places[i + 1]?.[0] ?? x) - x, (places[i + 1]?.[1] ?? y) - y];
    const count = Math.max(1, Math.ceil(Math.hypot(dx, dy) / RIVER_SIDE));
    return Array.from({ length: count }, (_, k) => [
      x + (dx * k) / count,
      y + (dy * k) / count,
    ]);
  });

/** Those lines put together. */
export function netOnMap({ points, starts, kinds, waters }: FlatLines): WorldLines {
  const placesOf = (line: number): Position[] => {
    const places: Position[] = [];
    for (let i = starts[line]!; i < starts[line + 1]!; i++)
      places.push([points[2 * i]!, points[2 * i + 1]!]);
    return places;
  };
  const rings = new Map<number, Position[][]>();
  const lines: SourceLine[] = [];
  for (let line = 0; line < kinds.length; line++) {
    const kind = LINE_KINDS[kinds[line]!];
    if (kind !== undefined) lines.push({ kind, places: placesOf(line) });
    else if (kinds[line] === WATER) {
      const own = rings.get(waters[line]!);
      if (own === undefined) rings.set(waters[line]!, [placesOf(line)]);
      else own.push(placesOf(line));
    }
  }
  const lakes = new Lakes();
  for (const own of rings.values()) lakes.add(own);
  return netOf(
    lines.flatMap((line): SourceLine[] =>
      line.kind === "river"
        ? lakes
            .parts(inShortSides(line.places))
            .map((part) => ({ kind: "river", ...part }))
        : [line],
    ),
    true,
  );
}

/** The lines a map shows, put together. */
export async function makeLines(
  request: LinesRequest,
  source: LineSource,
): Promise<MadeLines> {
  const { lines, coarser } = await source.lines(request);
  return { ...netOf(lines), coarser };
}
