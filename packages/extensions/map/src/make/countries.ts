// SPDX-License-Identifier: GPL-3.0-or-later

// The countries of a map of details (docs/adr/0090-fine-borders.md). Vector tiles have
// borders as lines, some of which say what country is on each side, and no countries.
// Here the coast, those lines and the fine outlines of the disputed areas are laid over
// each other and divide the map in faces (faces.ts), and each piece of land is found to
// be of one country or area:
//
// 1. inside the outline of a disputed area it is that area;
// 2. else what the borders round it say;
// 3. else what the program's own coarse data has there, where that is clear;
// 4. else nobody's: a map says nothing rather than something wrong.
//
// Places are in whole numbers of the tiles' own plane, `SIDE` to a tile, so that nothing
// is moved by being laid over something else.

import { latitudeAt, tileAcross, tileDown, type Tile } from "../tiles/grid.ts";
import { Faces, Lines2D, TooTangled, type Grid } from "./faces.ts";
import { within, type Box, type Line } from "./plane.ts";
import type { LandItem, NearbyLand, Position, SourceItem } from "./source.ts";

/** Steps along a tile's side: a quarter of the step that tiles of 4 096 have. */
const SIDE = 16384;
/** How far a line of the tiles can be from where it is for having been made simpler, in steps: two and a half of theirs. */
const LOOSE = 10;
/** And how far one of the outlines, in kilometres. */
const OUTLINE_LOOSE = 0.03;
/** The ends of lines this many steps from each other are one. */
const SAME_END = 8;
/** An end that leads nowhere is joined to a line this near, in the looseness of both. */
const JOINS = 2;
/** Or to another such end, this share of the map away. */
const JOINS_END = 0.015;
/** Lines are straight between points no farther apart than this: on the map they bend. */
const LONGEST = SIDE / 4;
/** How many places there are that the coarse data is looked up in. */
const LOOKS = 90_000;
/** How much of a piece of land one country must have in the coarse data to have it. */
const CLEAR = 0.6;
/** The same where a border ends inside it: it may be two countries. */
const CLEAR_OPEN = 0.9;
/** What lies beside a country counts for less than what lies in it. */
const BESIDE = 0.5;
/**
 * Beside an outline a gap can be this many times as wide, if it is as many times as long as
 * it is wide as the second says: two maps of one border.
 */
const WIDER = 3;
const LONG = 40;
/** More than this share for another country, and the borders contradict each other. */
const DOUBT = 0.3;
/**
 * So many kilometres into the land of another country, and it is no longer the coarse data
 * that is a little off; where more than this share of a piece of land is, a border is missing.
 */
const DEEP = 6;
const MOST_DEEP = 0.05;
/**
 * And a country has to go on for so many from its coarse border in a piece of land without
 * borders to have it. Held against the tiles, one in ten places of those borders is more
 * than two and a half kilometres off, and hardly any is four.
 */
const SURE = 3;
/** Points of shores and borders, and ends of borders that lead nowhere: more is no map. */
const MOST_POINTS = 1_500_000;
const MOST_ENDS = 2_000;
/** So many pairs of islands and borders are looked at; after that islands are told by the coarse data. */
const MOST_SIDES = 50_000_000;
const EARTH_KM = 40_030;

/** What a border in the tiles says. */
export interface BorderFacts {
  /** The three letters of the country on each side of the line as it runs; null where it does not say. */
  readonly left: string | null;
  readonly right: string | null;
  readonly isAtSea: boolean;
  readonly isDisputed: boolean;
}

/** The land about a map, in degrees: the program's own countries and borders, which are coarse. */
export interface CountrySource extends NearbyLand {
  /** The fine outlines of disputed areas. */
  readonly outlines: readonly Outline[];
  /** The ids of those there is an outline of, also elsewhere. */
  readonly outlined: ReadonlySet<string>;
}

export interface Outline {
  readonly id: string;
  /** Closed, with the area on the right of the way as seen on a map. */
  readonly rings: readonly (readonly Position[])[];
}

export interface CountryPiece {
  /** Null for land nobody can tell whose it is. */
  readonly id: string | null;
  /** In degrees, not closed, with the area on the right. */
  readonly rings: readonly (readonly Position[])[];
}

export interface CountryBorder {
  readonly between: readonly [one: string | null, other: string | null];
  /** As the coarse data has the border between the two ("border", "ceasefire", "unsettled"). */
  readonly class: string;
  readonly line: readonly Position[];
}

export interface Countries {
  readonly land: readonly CountryPiece[];
  readonly borders: readonly CountryBorder[];
}

/** Hong Kong and Macau have borders in the tiles as provinces have them. */
const BY_PROVINCES: ReadonlySet<string> = new Set(["c:HKG", "c:MAC"]);

type Owner =
  | { readonly kind: "frame" }
  /** Water on the right of the line. */
  | { readonly kind: "sea" }
  /** The area on the right of the line, by its place in the list of outlines. */
  | { readonly kind: "outline"; readonly area: number }
  | { readonly kind: "border"; readonly facts: BorderFacts }
  /** Between two provinces: a border only if the land on its sides is found to be of two countries. */
  | { readonly kind: "province" }
  /** Closes a gap. */
  | { readonly kind: "link" };

/** Gathers the lines of the tiles of one level, and tells the countries from them. */
export class CountryLines {
  readonly #z: number;
  readonly #count: number;
  readonly #origin: Tile;
  readonly #tiles: ReadonlySet<string>;
  readonly #box: Box;
  readonly #sea: number[][] = [];
  readonly #borders: { readonly facts: BorderFacts; readonly line: number[] }[] = [];
  readonly #provinces: number[][] = [];

  /** `tiles` are all there will be, of one level. */
  constructor(tiles: readonly Tile[]) {
    this.#origin = tiles[0] ?? { z: 0, x: 0, y: 0 };
    this.#z = this.#origin.z;
    this.#count = 2 ** this.#z;
    const squares = tiles.map((tile) => this.#squareOf(tile));
    this.#tiles = new Set(squares.map(([x, y]) => `${x} ${y}`));
    const edge = (values: readonly number[], pick: "min" | "max"): number =>
      values.reduce((a, b) => Math[pick](a, b), pick === "min" ? Infinity : -Infinity);
    const [xs, ys] = [squares.map(([x]) => x), squares.map(([, y]) => y)];
    this.#box = [
      edge(xs, "min") * SIDE,
      edge(ys, "min") * SIDE,
      (edge(xs, "max") + 1) * SIDE,
      (edge(ys, "max") + 1) * SIDE,
    ];
  }

  /** How many tiles right of and below the first a tile is, the short way round the globe. */
  #squareOf({ x, y }: Tile): readonly [number, number] {
    const across = x - this.#origin.x;
    return [across - this.#count * Math.round(across / this.#count), y - this.#origin.y];
  }

  #placed(tile: Tile, extent: number, line: Line): number[] {
    const [x, y] = this.#squareOf(tile);
    const scale = SIDE / extent;
    return line.map((v, i) => (i % 2 === 0 ? x : y) * SIDE + v * scale);
  }

  /** Rings round water, cut at the tile's edge: x and y in turn, not closed, the water on the right. */
  sea(tile: Tile, extent: number, rings: readonly Line[]): void {
    for (const ring of rings) {
      if (ring.length < 6) continue;
      const line = this.#placed(tile, extent, ring);
      line.push(line[0]!, line[1]!);
      this.#sea.push(line);
    }
  }

  /** A border, cut at the tile's edge. */
  border(tile: Tile, extent: number, line: Line, facts: BorderFacts): void {
    if (line.length >= 4)
      this.#borders.push({ facts, line: this.#placed(tile, extent, line) });
  }

  /** The line between two provinces. */
  province(tile: Tile, extent: number, line: Line): void {
    if (line.length >= 4) this.#provinces.push(this.#placed(tile, extent, line));
  }

  /** Where a place in degrees is. */
  #at([longitude, latitude]: Position): readonly [number, number] {
    const x = tileAcross(longitude) * this.#count - this.#origin.x;
    const y = tileDown(latitude) * this.#count - this.#origin.y;
    return [(x - this.#count * Math.round(x / this.#count)) * SIDE, y * SIDE];
  }

  /** A ring in degrees, not closed, wherever it lies about the tiles: far round the globe, that can be twice. */
  #ringsAt(ring: readonly Position[]): number[][] {
    const whole = this.#count * SIDE;
    let before: number | null = null;
    let [west, east] = [Infinity, -Infinity];
    const line = ring.flatMap((place) => {
      const [x, y] = this.#at(place);
      // Next to the point before, and not on the other side of the globe.
      const at: number =
        before === null ? x : x - whole * Math.round((x - before) / whole);
      before = at;
      west = Math.min(west, at);
      east = Math.max(east, at);
      return [at, y];
    });
    const [x0, , x1] = this.#box;
    return [-whole, 0, whole].flatMap((turn) =>
      west + turn > x1 + SIDE || east + turn < x0 - SIDE
        ? []
        : [turn === 0 ? line : line.map((v, i) => (i % 2 === 0 ? v + turn : v))],
    );
  }

  /** The place in degrees that a point is at: as its own tile has it. */
  #degrees(x: number, y: number): Position {
    const square = Math.floor(x / SIDE);
    const column = square + this.#origin.x;
    const across =
      column - this.#count * Math.floor(column / this.#count) + (x / SIDE - square);
    return [
      (across / this.#count) * 360 - 180,
      latitudeAt((this.#origin.y + y / SIDE) / this.#count),
    ];
  }

  /** Steps to a kilometre in the middle of the map. */
  #perKilometre(): number {
    const [, top, , foot] = this.#box;
    const middle = latitudeAt((this.#origin.y + (top + foot) / 2 / SIDE) / this.#count);
    const around = EARTH_KM * Math.cos((middle * Math.PI) / 180);
    return (this.#count * SIDE) / around;
  }

  /** Throws `TooTangled` where the lines are more than those of a map. */
  solve(source: CountrySource): Countries {
    const all = [
      ...this.#sea,
      ...this.#provinces,
      ...this.#borders.map(({ line }) => line),
    ];
    if (all.reduce((sum, line) => sum + line.length / 2, 0) > MOST_POINTS)
      throw new TooTangled("There are too many points");
    const loose = LOOSE + OUTLINE_LOOSE * this.#perKilometre();
    const [x0, y0, x1, y1] = this.#box;
    const lines = new Lines2D();
    const owners: Owner[] = [];
    const add = (owner: Owner, all: readonly Line[]): void => {
      owners.push(owner);
      for (const line of all) lines.add(line, owners.length - 1);
    };

    add({ kind: "frame" }, this.#frame());
    add({ kind: "sea" }, this.#sea);
    const wide: Box = [x0 - SIDE, y0 - SIDE, x1 + SIDE, y1 + SIDE];
    const outlines = new Along(loose);
    for (const [area, { rings }] of source.outlines.entries()) {
      const near = within(
        rings.flatMap((ring) => this.#ringsAt(ring.slice(0, -1))),
        wide,
      ).map((ring) => inShort([...ring, ring[0]!, ring[1]!]));
      add({ kind: "outline", area }, near);
      for (const line of near) outlines.add(line);
    }
    const coarse = this.#coarse(source);
    const kept = withSameEnds(this.#borders).flatMap(({ facts, line }) =>
      outlines.apart(inShort(line)).map((part) => ({ facts, line: part })),
    );
    for (const { facts, line } of kept) add({ kind: "border", facts }, [line]);
    if (coarse.near.some(({ id }) => id !== undefined && BY_PROVINCES.has(id)))
      add(
        { kind: "province" },
        withSameEnds(this.#provinces.map((line) => ({ line: inShort(line) }))).map(
          ({ line }) => line,
        ),
      );
    lines.cut();
    owners.push({ kind: "link" });
    if (joinLoose(lines, owners, JOINS * loose, JOINS_END * (x1 - x0))) lines.cut();

    const faces = new Faces(lines);
    return new Telling(faces, owners, source, coarse, loose).told((x, y) =>
      this.#degrees(x, y),
    );
  }

  /** The edge of all the tiles, with them on the right. */
  #frame(): number[][] {
    const out: number[][] = [];
    for (const word of this.#tiles) {
      const [x, y] = word.split(" ").map(Number) as [number, number];
      const [left, top, right, foot] = [x, y, x + 1, y + 1].map((v) => v * SIDE) as [
        number,
        number,
        number,
        number,
      ];
      const isAlone = (dx: number, dy: number): boolean =>
        !this.#tiles.has(`${x + dx} ${y + dy}`);
      if (isAlone(0, -1)) out.push([left, top, right, top]);
      if (isAlone(1, 0)) out.push([right, top, right, foot]);
      if (isAlone(0, 1)) out.push([right, foot, left, foot]);
      if (isAlone(-1, 0)) out.push([left, foot, left, top]);
    }
    return out;
  }

  /** What the program's own data has at places all over the map. */
  #coarse({ land, outlined }: CountrySource): Coarse {
    const [x0, y0, x1, y1] = this.#box;
    const step = Math.sqrt(((x1 - x0) * (y1 - y0)) / LOOKS);
    const grid: Grid = {
      // Between two whole numbers, so that no line ends at a place.
      x: Math.floor(x0 + step / 2) + 0.37,
      y: Math.floor(y0 + step / 2) + 0.37,
      step,
      columns: Math.max(1, Math.floor((x1 - x0) / step)),
      rows: Math.max(1, Math.floor((y1 - y0) / step)),
    };
    const near: LandItem[] = [];
    const areas: { readonly id: string; readonly rings: number[][] }[] = [];
    for (const item of land) {
      const { id, geometry } = item;
      if (id === undefined || geometry?.type !== "MultiPolygon") continue;
      const as = standsFor(item, outlined);
      if (as === null) continue;
      near.push(as === id ? item : { ...item, id: as });
      const rings = geometry.coordinates
        .flat()
        .flatMap((ring) => this.#ringsAt(ring.slice(0, -1)));
      areas.push({ id: as, rings });
    }
    return new Coarse(grid, areas, near, this.#perKilometre());
  }
}

/**
 * Whose a piece of the coarse land is where the map has finer lines. An area with an
 * outline is only inside that: null, and what lies beside it is looked at. One that has
 * a border on land and no outline cannot be drawn: it is what the United Nations have it
 * as part of, and the map says so (fetched-details.ts). An island is told by its shore.
 */
export function standsFor(
  { id, class: kind, placements, hasLandBorder }: LandItem,
  outlined: ReadonlySet<string>,
): string | null {
  if (id === undefined) return null;
  if (kind !== "disputed") return id;
  if (outlined.has(id)) return null;
  if (hasLandBorder !== true) return id;
  const placing = placements?.["un"];
  return placing?.startsWith("of:") === true ? placing.slice(3) : null;
}

/** A line with points between those that are far apart. */
function inShort(line: Line): number[] {
  const out: number[] = [];
  for (let i = 0; i < line.length; i += 2) {
    const [x, y] = [line[i]!, line[i + 1]!];
    if (i > 0) {
      const [ax, ay] = [line[i - 2]!, line[i - 1]!];
      const pieces = Math.ceil(Math.hypot(x - ax, y - ay) / LONGEST);
      for (let n = 1; n < pieces; n++)
        out.push(ax + ((x - ax) * n) / pieces, ay + ((y - ay) * n) / pieces);
    }
    out.push(x, y);
  }
  return out;
}

/** Lines whose ends are all but in the same place get them in the same: two tiles can have it a step apart. */
function withSameEnds<T extends { readonly line: readonly number[] }>(
  all: readonly T[],
): T[] {
  const cells = new Map<string, (readonly [number, number])[]>();
  const same = (x: number, y: number): readonly [number, number] => {
    const [cx, cy] = [Math.floor(x / SAME_END), Math.floor(y / SAME_END)];
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const place of cells.get(`${cx + i} ${cy + j}`) ?? [])
          if (Math.hypot(place[0] - x, place[1] - y) <= SAME_END) return place;
    const list = cells.get(`${cx} ${cy}`);
    if (list === undefined) cells.set(`${cx} ${cy}`, [[x, y]]);
    else list.push([x, y]);
    return [x, y];
  };
  return all.map((one) => {
    const line = [...one.line];
    const last = line.length - 2;
    [line[0], line[1]] = same(line[0]!, line[1]!);
    [line[last], line[last + 1]] = same(line[last]!, line[last + 1]!);
    return { ...one, line };
  });
}

// ---------------------------------------------------------------------------
// Lines along each other
// ---------------------------------------------------------------------------

/**
 * Lines that others run along. The tiles have most of an outline too, in their own
 * words: a few metres beside it, or more where somebody has moved the border since. Of
 * two lines along each other only the outline is kept, and what leaves it is joined to it.
 */
class Along {
  readonly #loose: number;
  readonly #cell: number;
  readonly #cells = new Map<number, number[]>();
  /** The ends of each stretch: four numbers. */
  readonly #ends: number[] = [];

  constructor(loose: number) {
    this.#loose = loose;
    this.#cell = Math.max(256, 2 * loose);
  }

  #word(cx: number, cy: number): number {
    return cx * 2 ** 20 + cy;
  }

  add(line: Line): void {
    for (let i = 2; i < line.length; i += 2) {
      const [ax, ay, bx, by] = [line[i - 2]!, line[i - 1]!, line[i]!, line[i + 1]!];
      const stretch = this.#ends.length;
      this.#ends.push(ax, ay, bx, by);
      const [r, c] = [this.#loose, this.#cell];
      for (
        let cx = Math.floor((Math.min(ax, bx) - r) / c);
        cx <= Math.floor((Math.max(ax, bx) + r) / c);
        cx++
      )
        for (
          let cy = Math.floor((Math.min(ay, by) - r) / c);
          cy <= Math.floor((Math.max(ay, by) + r) / c);
          cy++
        ) {
          const list = this.#cells.get(this.#word(cx, cy));
          if (list === undefined) this.#cells.set(this.#word(cx, cy), [stretch]);
          else list.push(stretch);
        }
    }
  }

  /** The nearest place on them, where that is no farther away than they are loose. */
  #nearest(x: number, y: number): readonly [far: number, x: number, y: number] | null {
    let best: readonly [number, number, number] | null = null;
    const cell = this.#word(Math.floor(x / this.#cell), Math.floor(y / this.#cell));
    for (const stretch of this.#cells.get(cell) ?? []) {
      const at = onStretch(this.#ends, stretch, x, y);
      if (at[0] <= (best?.[0] ?? this.#loose)) best = at;
    }
    return best;
  }

  /** The parts of a line that do not run along them, joined to them where they leave them. */
  apart(line: Line): number[][] {
    if (this.#ends.length === 0) return [[...line]];
    // Places all along it, as near each other as they are loose.
    const places: number[] = [];
    const lengths: number[] = [];
    let long = 0;
    for (let i = 0; i < line.length; i += 2) {
      const [x, y] = [line[i]!, line[i + 1]!];
      if (i > 0) {
        const [ax, ay] = [line[i - 2]!, line[i - 1]!];
        const far = Math.hypot(x - ax, y - ay);
        const pieces = Math.ceil(far / this.#loose);
        for (let n = 1; n < pieces; n++) {
          places.push(ax + ((x - ax) * n) / pieces, ay + ((y - ay) * n) / pieces);
          lengths.push(long + (far * n) / pieces);
        }
        long += far;
      }
      places.push(x, y);
      lengths.push(long);
    }
    const count = lengths.length;
    const near = lengths.map((_, i) => this.#nearest(places[2 * i]!, places[2 * i + 1]!));
    const out: number[][] = [];
    let part: number[] = [];
    const close = (): void => {
      if (part.length >= 4) out.push(part);
      part = [];
    };
    for (let i = 0; i < count;) {
      if (near[i] === null) {
        part.push(places[2 * i]!, places[2 * i + 1]!);
        i++;
        continue;
      }
      let end = i;
      while (end + 1 < count && near[end + 1] !== null) end++;
      const isAlong =
        lengths[end]! - lengths[i]! >= 4 * this.#loose || (i === 0 && end === count - 1);
      if (isAlong) {
        // It leaves them where it is as good as on them, and not a little way off.
        let first = i;
        while (first < end && near[first + 1]![0] < near[first]![0]) first++;
        let last = end;
        while (last > first && near[last - 1]![0] < near[last]![0]) last--;
        if (part.length > 0) {
          for (let n = i; n <= first; n++) part.push(places[2 * n]!, places[2 * n + 1]!);
          part.push(near[first]![1], near[first]![2]);
        }
        close();
        if (end < count - 1) {
          part.push(near[last]![1], near[last]![2]);
          for (let n = last; n <= end; n++) part.push(places[2 * n]!, places[2 * n + 1]!);
        }
      } else {
        // It only touches them, or goes over them.
        if (i === 0) part.push(near[0]![1], near[0]![2]);
        for (let n = i; n <= end; n++) part.push(places[2 * n]!, places[2 * n + 1]!);
        if (end === count - 1) part.push(near[end]![1], near[end]![2]);
      }
      i = end + 1;
    }
    close();
    return out;
  }
}

/** The place on a stretch that is nearest to another, and how far away it is. */
function onStretch(
  ends: readonly number[],
  at: number,
  x: number,
  y: number,
): readonly [far: number, x: number, y: number] {
  const [ax, ay, bx, by] = [ends[at]!, ends[at + 1]!, ends[at + 2]!, ends[at + 3]!];
  const [dx, dy] = [bx - ax, by - ay];
  const squared = dx * dx + dy * dy;
  const along = squared === 0 ? 0 : ((x - ax) * dx + (y - ay) * dy) / squared;
  const t = Math.max(0, Math.min(1, along));
  const [px, py] = [ax + t * dx, ay + t * dy];
  return [Math.hypot(px - x, py - y), px, py];
}

/**
 * Joins the ends of borders that lead nowhere to the nearest line, or to another such
 * end that is a little farther away; the last owner is that of what is added. Whether
 * anything was.
 */
function joinLoose(
  lines: Lines2D,
  owners: readonly Owner[],
  reach: number,
  reachEnd: number,
): boolean {
  const { xs, ys, from, to } = lines;
  const loose = looseEnds(lines, owners);
  if (loose.size === 0) return false;
  if (loose.size > MOST_ENDS) throw new TooTangled("Too many borders lead nowhere");
  let isJoined = false;
  const left: number[] = [];
  for (const [end, own] of loose) {
    const [x, y] = [xs[end]!, ys[end]!];
    let best: readonly [number, number, number] | null = null;
    for (let s = 0; s < from.length; s++) {
      if (s === own) continue;
      const [a, b] = [from[s]!, to[s]!];
      if (a === end || b === end) continue;
      const [ax, ay, bx, by] = [xs[a]!, ys[a]!, xs[b]!, ys[b]!];
      if (Math.min(ax, bx) - x > reach || x - Math.max(ax, bx) > reach) continue;
      if (Math.min(ay, by) - y > reach || y - Math.max(ay, by) > reach) continue;
      const at = onStretch([ax, ay, bx, by], 0, x, y);
      if (at[0] <= (best?.[0] ?? reach)) best = at;
    }
    // Its own line runs up to it: the nearest place on that is no way on.
    const [first, last] = [from[own]!, to[own]!];
    const other = first === end ? last : first;
    const isBack =
      best !== null &&
      (best[1] - x) * (xs[other]! - x) + (best[2] - y) * (ys[other]! - y) >
        0.9 * best[0] * Math.hypot(xs[other]! - x, ys[other]! - y);
    if (best === null || isBack) left.push(end);
    else {
      lines.add([x, y, best[1], best[2]], owners.length - 1);
      isJoined = true;
    }
  }
  const free = new Set(left);
  for (const end of left) {
    if (!free.delete(end)) continue;
    let [nearest, far] = [-1, reachEnd];
    for (const other of free) {
      const away = Math.hypot(xs[other]! - xs[end]!, ys[other]! - ys[end]!);
      if (away < far) [nearest, far] = [other, away];
    }
    if (nearest < 0) continue;
    free.delete(nearest);
    lines.add([xs[end]!, ys[end]!, xs[nearest]!, ys[nearest]!], owners.length - 1);
    isJoined = true;
  }
  return isJoined;
}

/** The points where a line that parts land ends and nothing else begins, with the segment that ends there. */
function looseEnds(lines: Lines2D, owners: readonly Owner[]): Map<number, number> {
  const { from, to } = lines;
  const degree = new Uint8Array(lines.xs.length);
  for (let s = 0; s < from.length; s++)
    for (const point of [from[s]!, to[s]!]) if (degree[point]! < 2) degree[point]!++;
  const out = new Map<number, number>();
  for (let s = 0; s < from.length; s++) {
    const ends = [from[s]!, to[s]!].filter((point) => degree[point] === 1);
    if (ends.length === 0) continue;
    for (const [owner] of lines.ownersOf(s)) {
      const one = owners[owner]!;
      if (one.kind !== "province" && (one.kind !== "border" || one.facts.isAtSea))
        continue;
      for (const end of ends) out.set(end, s);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The coarse data
// ---------------------------------------------------------------------------

/** Which country there is at places on an even grid, and which is nearest where there is none. */
class Coarse {
  readonly grid: Grid;
  readonly ids: readonly string[];
  /** The place in `ids` of the country at each place; -1 none. */
  readonly there: Int32Array;
  /** The same of the nearest, and how far away it is, in steps of the grid. */
  readonly nearest: Int32Array;
  readonly far: Float32Array;
  /** The items there is something of. */
  readonly near: readonly LandItem[];
  /** How many kilometres each place in a country is from another that it has a border with. */
  readonly inwards: Float32Array;

  /** `kilometre` is that in the steps of the tiles. */
  constructor(
    grid: Grid,
    areas: readonly { readonly id: string; readonly rings: readonly Line[] }[],
    near: readonly LandItem[],
    kilometre: number,
  ) {
    this.grid = grid;
    this.near = near;
    const { x, y, step, columns, rows } = grid;
    const ids: string[] = [];
    this.ids = ids;
    this.there = new Int32Array(columns * rows).fill(-1);
    for (const { id, rings } of areas) {
      let place = ids.indexOf(id);
      if (place < 0) place = ids.push(id) - 1;
      const crossings: number[][] = Array.from({ length: rows }, () => []);
      for (const ring of rings)
        for (let i = 0; i < ring.length; i += 2) {
          const j = (i + 2) % ring.length;
          const [ax, ay, bx, by] = [ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!];
          const first = Math.max(0, Math.ceil((Math.min(ay, by) - y) / step));
          const last = Math.min(rows - 1, Math.floor((Math.max(ay, by) - y) / step));
          for (let row = first; row <= last; row++) {
            const down = y + row * step;
            if (ay > down !== by > down)
              crossings[row]!.push(ax + ((down - ay) / (by - ay)) * (bx - ax));
          }
        }
      for (const [row, list] of crossings.entries()) {
        list.sort((a, b) => a - b);
        for (let i = 0; i + 1 < list.length; i += 2) {
          const first = Math.max(0, Math.ceil((list[i]! - x) / step));
          const last = Math.min(columns - 1, Math.floor((list[i + 1]! - x) / step));
          for (let column = first; column <= last; column++)
            this.there[row * columns + column] = place;
        }
      }
    }
    this.nearest = this.there.slice();
    this.far = Float32Array.from(this.there, (at) => (at < 0 ? Infinity : 0));
    spread(this.far, columns, this.nearest);
    const inwards = new Float32Array(this.there.length).fill(Infinity);
    this.there.forEach((one, at) => {
      const besides = [at % columns === 0 ? -1 : at - 1, at - columns];
      for (const other of besides)
        if (
          other >= 0 &&
          one >= 0 &&
          this.there[other]! >= 0 &&
          this.there[other] !== one
        )
          inwards[at] = inwards[other] = 0.5;
    });
    spread(inwards, columns);
    this.inwards = inwards.map((far) => (far * step) / kilometre);
  }

  /** The place on the grid nearest to a point. */
  lookAt(px: number, py: number): number {
    const { x, y, step, columns, rows } = this.grid;
    const column = Math.max(0, Math.min(columns - 1, Math.round((px - x) / step)));
    const row = Math.max(0, Math.min(rows - 1, Math.round((py - y) / step)));
    return row * columns + column;
  }

  /** Whether no other country is as near a place as twice the way to the nearest. */
  isClear(at: number): boolean {
    const { columns, rows } = this.grid;
    if (this.ids.length === 1) return true;
    const own = this.nearest[at]!;
    const reach = Math.ceil(2 * this.far[at]!) + 1;
    if (!Number.isFinite(reach)) return false;
    const column = at % columns;
    const row = (at - column) / columns;
    for (let y = Math.max(0, row - reach); y <= Math.min(rows - 1, row + reach); y++)
      for (
        let x = Math.max(0, column - reach);
        x <= Math.min(columns - 1, column + reach);
        x++
      ) {
        const other = this.there[y * columns + x]!;
        if (other >= 0 && other !== own && Math.hypot(x - column, y - row) <= reach)
          return false;
      }
    return true;
  }
}

/** How far each place of a grid is from the nearest that is 0, and with `nearest` what that has. */
function spread(far: Float32Array, columns: number, nearest?: Int32Array): void {
  const rows = far.length / columns;
  // Down and then up again, each place from those beside it that are done.
  for (const way of [1, -1] as const)
    for (let n = 0; n < far.length; n++) {
      const at = way === 1 ? n : far.length - 1 - n;
      const column = at % columns;
      const row = (at - column) / columns;
      for (const [dx, dy, more] of [
        [-way, 0, 1],
        [0, -way, 1],
        [-way, -way, Math.SQRT2],
        [way, -way, Math.SQRT2],
      ] as const) {
        const [ox, oy] = [column + dx, row + dy];
        if (ox < 0 || oy < 0 || ox >= columns || oy >= rows) continue;
        const other = oy * columns + ox;
        if (far[other]! + more >= far[at]!) continue;
        far[at] = far[other]! + more;
        if (nearest !== undefined) nearest[at] = nearest[other]!;
      }
    }
}

// ---------------------------------------------------------------------------
// Whose is what
// ---------------------------------------------------------------------------

/** Numbers that are the same thing. */
class Same {
  readonly #to: Int32Array;

  constructor(count: number) {
    this.#to = Int32Array.from({ length: count }, (_, i) => i);
  }

  of(one: number): number {
    const to = this.#to;
    while (to[one] !== one) one = to[one] = to[to[one]!]!;
    return one;
  }

  join(one: number, other: number): void {
    this.#to[this.of(one)] = this.of(other);
  }
}

/** Counts for some words, the most first. */
class Votes {
  readonly #votes = new Map<string, number>();
  all = 0;

  add(word: string, count: number): void {
    this.#votes.set(word, (this.#votes.get(word) ?? 0) + count);
    this.all += count;
  }

  of(word: string): number {
    return this.#votes.get(word) ?? 0;
  }

  /** The word with the most, and how many the next has. */
  get best(): {
    readonly word: string;
    readonly count: number;
    readonly next: number;
  } | null {
    const [first, second] = [...this.#votes].sort(
      ([a, m], [b, n]) => n - m || (a < b ? -1 : 1),
    );
    return first === undefined
      ? null
      : { word: first[0], count: first[1], next: second?.[1] ?? 0 };
  }
}

/** What a piece of land was found to be, and how. */
interface Told {
  readonly id: string | null;
  readonly by: "outline" | "border" | "coarse" | "nothing";
}
const NOBODY: Told = { id: null, by: "nothing" };

/** Finds out whose each face is. */
class Telling {
  readonly #faces: Faces;
  readonly #owners: readonly Owner[];
  readonly #source: CountrySource;
  readonly #coarse: Coarse;
  readonly #isWater: Uint8Array;
  /** Whether there are tiles for each face: outside them nothing is told. */
  readonly #isOn: Uint8Array;
  /** The outline each face is inside; -1 none. */
  readonly #inside: Int32Array;
  /** Faces that are one piece: a gap between two lines is a part of what lies beside it. */
  readonly #piece: Same;
  /** The size of each piece, and the outline its largest face is inside. */
  readonly #size: Float64Array;
  readonly #area: Int32Array;

  /** `loose` is how wide a gap can be. */
  constructor(
    faces: Faces,
    owners: readonly Owner[],
    source: CountrySource,
    coarse: Coarse,
    loose: number,
  ) {
    this.#faces = faces;
    this.#owners = owners;
    this.#source = source;
    this.#coarse = coarse;
    const { count } = faces;
    this.#isWater = new Uint8Array(count);
    this.#isOn = new Uint8Array(count);
    this.#inside = new Int32Array(count).fill(-1);
    this.#sort();
    this.#piece = this.#withoutGaps(loose);
    this.#size = new Float64Array(count);
    this.#area = new Int32Array(count).fill(-1);
    const largest = new Float64Array(count);
    for (let face = 1; face < count; face++) {
      const piece = this.#piece.of(face);
      this.#size[piece]! += faces.size[face]!;
      if (faces.size[face]! <= largest[piece]!) continue;
      largest[piece] = faces.size[face]!;
      this.#area[piece] = this.#inside[face]!;
    }
  }

  /**
   * Which faces are water, which outline each is inside, and where there are tiles. All of
   * them have rings that close: outside there is nothing, and each line that is gone over
   * on the way in says what is on its other side. A tile's edge goes out of the water of
   * one tile and into that of the next.
   */
  #sort(): void {
    const { lines, count, faceOf } = this.#faces;
    /** The halves round each face, one leading to the next. */
    const first = new Int32Array(count).fill(-1);
    const next = new Int32Array(faceOf.length);
    for (let half = 0; half < faceOf.length; half++) {
      next[half] = first[faceOf[half]!]!;
      first[faceOf[half]!] = half;
    }
    const water = new Int32Array(count);
    const tiles = new Int32Array(count);
    const seen = new Uint8Array(count);
    const queue = [0];
    seen[0] = 1;
    for (let face = queue.pop(); face !== undefined; face = queue.pop())
      for (let half = first[face]!; half >= 0; half = next[half]!) {
        const other = faceOf[half ^ 1]!;
        if (seen[other] === 1) continue;
        seen[other] = 1;
        queue.push(other);
        [water[other], tiles[other]] = [water[face]!, tiles[face]!];
        this.#inside[other] = this.#inside[face]!;
        let into = -1;
        for (const [number, back] of lines.ownersOf(half >> 1)) {
          const owner = this.#owners[number]!;
          // What a line goes round is on its right: into it, seen from the left.
          const isInto = ((half & 1) === 0) === back;
          if (owner.kind === "sea") water[other]! += isInto ? 1 : -1;
          else if (owner.kind === "frame") tiles[other]! += isInto ? 1 : -1;
          else if (owner.kind !== "outline") continue;
          else if (isInto) into = owner.area;
          else if (this.#inside[other] === owner.area) this.#inside[other] = -1;
        }
        if (into >= 0) this.#inside[other] = into;
      }
    for (let face = 0; face < count; face++) {
      this.#isWater[face] = water[face]! > 0 ? 1 : 0;
      this.#isOn[face] = tiles[face]! > 0 ? 1 : 0;
    }
  }

  #hasOwner(segment: number, kind: Owner["kind"]): boolean {
    for (const [number] of this.#faces.lines.ownersOf(segment))
      if (this.#owners[number]!.kind === kind) return true;
    return false;
  }

  /** Whether a segment is more than a shore or the edge of the tiles: something that parts land. */
  #parts(segment: number): boolean {
    for (const [number] of this.#faces.lines.ownersOf(segment)) {
      const { kind } = this.#owners[number]!;
      if (kind !== "sea" && kind !== "frame") return true;
    }
    return false;
  }

  /** Slivers of land between two lines that should be one belong to what they lie longest beside. */
  #withoutGaps(loose: number): Same {
    const { lines, count, faceOf, size, round } = this.#faces;
    const piece = new Same(count);
    const isLand = (face: number): boolean =>
      this.#isOn[face] === 1 && this.#isWater[face] === 0;
    const isRound = new Uint8Array(count);
    for (let half = 0; half < faceOf.length; half++)
      if (this.#hasOwner(half >> 1, "outline")) isRound[faceOf[half]!] = 1;
    const isGap = (face: number): boolean => {
      if (!isLand(face)) return false;
      const wide = (2 * size[face]!) / round[face]!;
      if (wide < loose) return true;
      return isRound[face] === 1 && wide < WIDER * loose && round[face]! > LONG * wide;
    };
    /** How long each gap lies beside each other face. */
    const beside = new Map<number, Map<number, number>>();
    for (let s = 0; s < lines.from.length; s++) {
      const [right, left] = [faceOf[2 * s]!, faceOf[2 * s + 1]!];
      if (right === left) continue;
      if (!isLand(right) || !isLand(left)) {
        // The water of two tiles.
        const isWater = this.#isWater[right]! + this.#isWater[left]! === 2;
        if (isWater && !this.#parts(s)) piece.join(right, left);
        continue;
      }
      const long = this.#faces.lengthOf(2 * s);
      for (const [face, other] of [
        [right, left],
        [left, right],
      ] as const) {
        if (!isGap(face)) continue;
        const sides = beside.get(face) ?? new Map<number, number>();
        beside.set(face, sides);
        sides.set(other, (sides.get(other) ?? 0) + long);
      }
    }
    for (const [face, sides] of [...beside].sort(([a], [b]) => size[a]! - size[b]!)) {
      // Rather what is no gap itself.
      const [best] = [...sides].sort(
        ([a, m], [b, n]) => Number(isGap(a)) - Number(isGap(b)) || n - m || a - b,
      );
      if (best !== undefined) piece.join(face, best[0]);
    }
    return piece;
  }

  /** The pieces on the right and on the left of a segment; -1 is outside the tiles. */
  #sides(segment: number): readonly [right: number, left: number] {
    const { faceOf } = this.#faces;
    const side = (half: number): number => {
      const face = faceOf[half]!;
      return this.#isOn[face] === 0 ? -1 : this.#piece.of(face);
    };
    return [side(2 * segment), side(2 * segment + 1)];
  }

  /** What each piece is. */
  #tell(): Told[] {
    const { lines, count } = this.#faces;
    const known = new Set(this.#coarse.near.map(({ id }) => id));
    /** What the borders round a piece say, by its number; and the pieces beside it. */
    const said = new Map<number, Votes>();
    const beside = new Map<number, Set<number>>();
    /** The segments that are borders between two countries, whichever they are. */
    const borders: number[] = [];
    for (let s = 0; s < lines.from.length; s++) {
      const [right, left] = this.#sides(s);
      if (right === left) continue;
      for (const [one, other] of [
        [right, left],
        [left, right],
      ] as const) {
        const list = beside.get(one);
        if (list === undefined) beside.set(one, new Set([other]));
        else list.add(other);
      }
      const long = this.#faces.lengthOf(2 * s);
      let isBorder = false;
      for (const [number, back] of lines.ownersOf(s)) {
        const owner = this.#owners[number]!;
        if (owner.kind !== "border") continue;
        isBorder ||= !owner.facts.isAtSea;
        const { left: l, right: r } = owner.facts;
        for (const [piece, code] of [
          [right, back ? l : r],
          [left, back ? r : l],
        ] as const) {
          // Another word for it than ours: the bases on Cyprus are the United Kingdom's.
          if (piece < 0 || code === null || !known.has(`c:${code}`)) continue;
          votesOf(said, piece).add(`c:${code}`, long);
        }
      }
      if (isBorder) borders.push(s);
    }
    const open = new Set<number>();
    for (const s of looseEnds(lines, this.#owners).values()) open.add(this.#sides(s)[0]);
    const seen = this.#look();
    const sides = new Sides(this.#faces, this.#owners);

    const bySea = (piece: number): string | null => {
      const votes = said.get(piece)?.best;
      if (votes == null || votes.next > DOUBT * votes.count) return null;
      return votes.word;
    };
    const tell = (piece: number): Told => {
      const area = this.#area[piece]!;
      if (area >= 0) return { id: this.#source.outlines[area]!.id, by: "outline" };
      const votes = said.get(piece)?.best;
      if (votes != null)
        return votes.next > DOUBT * votes.count || goesOn(seen.get(piece), votes.word)
          ? NOBODY
          : { id: votes.word, by: "border" };
      return this.#byCoarse(
        seen.get(piece),
        open.has(piece),
        // The waters an island lies in say more than what lies nearest to it.
        [...(beside.get(piece) ?? [])].every((other) => this.#isWater[other] === 1)
          ? ([...beside.get(piece)!].map(bySea).find((id) => id !== null) ??
              sides.at(seen.get(piece)?.corner ?? 0, known))
          : null,
      );
    };
    const told = Array.from({ length: count }, (_, face): Told => {
      if (this.#isOn[face] === 0 || this.#piece.of(face) !== face) return NOBODY;
      if (this.#isWater[face] === 0) return tell(face);
      const id = bySea(face);
      return id === null ? NOBODY : { id, by: "border" };
    });

    // Two countries lie on the two sides of a border: where both seem to be the same,
    // the coarse data does not know of the one. But a disputed border beside an outline
    // is only another word for that.
    const isRound = new Set<number>();
    for (let s = 0; s < lines.from.length; s++)
      if (this.#hasOwner(s, "outline"))
        for (const piece of this.#sides(s)) isRound.add(piece);
    const isOther = (s: number): boolean =>
      [...lines.ownersOf(s)].some(([number]) => {
        const owner = this.#owners[number]!;
        return owner.kind === "border" && !owner.facts.isDisputed;
      });
    for (const s of borders) {
      const [right, left] = this.#sides(s);
      if (right < 0 || left < 0) continue;
      if (this.#isWater[right] === 1 || this.#isWater[left] === 1) continue;
      const [a, b] = [told[right]!, told[left]!];
      if (a.id === null || a.id !== b.id) continue;
      if (!isOther(s) && (isRound.has(right) || isRound.has(left))) continue;
      if (
        a.by === "coarse" &&
        (b.by !== "coarse" || this.#size[right]! < this.#size[left]!)
      )
        told[right] = NOBODY;
      else if (b.by === "coarse") told[left] = NOBODY;
    }
    return told.map((_, face) =>
      this.#isOn[face] === 0 ? NOBODY : told[this.#piece.of(face)]!,
    );
  }

  /** What the coarse data has at all the places in each piece of land. */
  #look(): Map<number, Looked> {
    const { grid, ids, there, nearest, inwards } = this.#coarse;
    const seen = new Map<number, Looked>();
    const note = (piece: number, at: number): void => {
      const known = seen.get(piece) ?? {
        votes: new Votes(),
        there: new Votes(),
        deep: new Votes(),
        sure: new Votes(),
        at,
        corner: 0,
      };
      seen.set(piece, known);
      if (there[at]! >= 0) {
        known.votes.add(ids[there[at]!]!, 1);
        known.there.add(ids[there[at]!]!, 1);
        if (inwards[at]! > DEEP) known.deep.add(ids[there[at]!]!, 1);
        if (inwards[at]! > SURE) known.sure.add(ids[there[at]!]!, 1);
      } else if (nearest[at]! >= 0) known.votes.add(ids[nearest[at]!]!, BESIDE);
    };
    for (const [at, face] of this.#faces.at(grid).entries())
      if (this.#isOn[face] === 1 && this.#isWater[face] === 0)
        note(this.#piece.of(face), at);
    const { lines, faceOf } = this.#faces;
    for (let half = 0; half < faceOf.length; half++) {
      const face = faceOf[half]!;
      if (this.#isOn[face] === 0 || this.#isWater[face] === 1) continue;
      const piece = this.#piece.of(face);
      const point = this.#faces.startOf(half);
      // What lies between the places: one of its corners.
      if (!seen.has(piece))
        note(piece, this.#coarse.lookAt(lines.xs[point]!, lines.ys[point]!));
      seen.get(piece)!.corner = point;
    }
    return seen;
  }

  #byCoarse(looked: Looked | undefined, isOpen: boolean, waters: string | null): Told {
    const best = looked?.votes.best;
    if (looked === undefined || best == null) return NOBODY;
    const { word: id, count } = best;
    const share = count / looked.votes.all;
    const isThere = looked.there.of(id) >= looked.votes.all / 2;
    if (waters !== null)
      return waters !== id && isThere && looked.there.all >= 4
        ? NOBODY
        : { id: waters, by: "border" };
    // An island the coarse data does not have is told by what lies about it: all of it.
    const isUnseen = looked.there.all === 0;
    if (share < (isOpen || isUnseen ? CLEAR_OPEN : CLEAR)) return NOBODY;
    if (isUnseen ? !this.#coarse.isClear(looked.at) : looked.sure.of(id) === 0)
      return NOBODY;
    return goesOn(looked, id) ? NOBODY : { id, by: "coarse" };
  }

  /** The coarse borders between two areas, with their kinds. */
  #kindsOf([one, other]: CountryBorder["between"]): readonly SourceItem[] {
    return this.#source.borders.filter(
      ({ between: [a, b] = [null, null] }) =>
        (a === one && b === other) || (a === other && b === one),
    );
  }

  told(degrees: (x: number, y: number) => Position): Countries {
    const { lines, next, faceOf } = this.#faces;
    const told = this.#tell();
    const places = new Map<number, Position>();
    const place = (point: number): Position => {
      let at = places.get(point);
      if (at === undefined)
        places.set(point, (at = degrees(lines.xs[point]!, lines.ys[point]!)));
      return at;
    };
    /** What is on the right of a half in one word: "" for all that is not land. */
    const words = told.map(({ id }, face) =>
      this.#isOn[face] === 0 || this.#isWater[face] === 1
        ? ""
        : (id ?? `?${this.#piece.of(face)}`),
    );
    const word = (half: number): string => words[faceOf[half]!]!;

    const pieces = new Map<string, Position[][]>();
    const done = new Uint8Array(next.length);
    const isEdge = (half: number): boolean => word(half) !== word(half ^ 1);
    for (let start = 0; start < next.length; start++) {
      const own = word(start);
      if (done[start] === 1 || own === "" || !isEdge(start)) continue;
      const ring: Position[] = [];
      let half = start;
      do {
        done[half] = 1;
        ring.push(place(this.#faces.startOf(half)));
        half = next[half]!;
        // Round the point, over the lines that have the same on both sides.
        while (!isEdge(half)) half = next[half ^ 1]!;
      } while (half !== start);
      const id = own.startsWith("?") ? "" : own;
      const list = pieces.get(id);
      if (list === undefined) pieces.set(id, [ring]);
      else list.push(ring);
    }

    const groups = new Map<
      string,
      {
        readonly between: CountryBorder["between"];
        readonly isDisputed: boolean;
        readonly halves: number[];
      }
    >();
    for (let s = 0; s < lines.from.length; s++) {
      const [right, left] = [faceOf[2 * s]!, faceOf[2 * s + 1]!];
      if (this.#isOn[right] === 0 || this.#isOn[left] === 0) continue;
      let [isDrawn, isDisputed] = [false, false];
      for (const [number] of lines.ownersOf(s)) {
        const owner = this.#owners[number]!;
        if (owner.kind !== "border") continue;
        isDrawn ||= !owner.facts.isAtSea;
        isDisputed ||= owner.facts.isDisputed;
      }
      const isWater = this.#isWater[right]! + this.#isWater[left]!;
      const [a, b] = [told[left]!, told[right]!];
      // In a fjord the border is drawn too, where it is known whose waters it parts.
      if (
        isWater === 1 ||
        (isWater === 2 && !(isDrawn && a.id !== null && b.id !== null))
      )
        continue;
      if (isWater === 0 ? !isEdge(2 * s) : a.id === b.id) continue;
      // The line as it runs from the area with the first name, always the same way.
      const isBack = (a.id ?? "") > (b.id ?? "");
      const between = isBack ? ([b.id, a.id] as const) : ([a.id, b.id] as const);
      // Where the coarse data has the border, that says what sort it is.
      isDisputed &&= this.#kindsOf(between).length === 0;
      const key = JSON.stringify([between, isDisputed]);
      const group = groups.get(key);
      const half = isBack ? 2 * s + 1 : 2 * s;
      if (group === undefined) groups.set(key, { between, isDisputed, halves: [half] });
      else group.halves.push(half);
    }
    return {
      land: [...pieces]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([id, rings]) => ({ id: id === "" ? null : id, rings })),
      borders: [...groups.values()].flatMap(({ between, isDisputed, halves }) => {
        const kinds = this.#kindsOf(between);
        return chains(this.#faces, halves).map((points) => {
          const line = points.map(place);
          // What the tiles say is only for where there is nobody to ask: they have the
          // whole border between Belgium and the Netherlands as disputed.
          const kind = nearestKind(line, kinds) ?? (isDisputed ? "unsettled" : "border");
          return { between, class: kind, line };
        });
      }),
    };
  }
}

/** The kind that most of a line has: that of the coarse border nearest to each of some of its places. */
function nearestKind(
  line: readonly Position[],
  borders: readonly SourceItem[],
): string | null {
  const [first] = borders;
  if (first === undefined) return null;
  if (borders.every((one) => one.class === first.class)) return first.class ?? "border";
  const votes = new Votes();
  const step = Math.max(1, Math.floor(line.length / 16));
  for (let i = 0; i < line.length; i += step) {
    const [x, y] = line[i]!;
    const across = Math.cos((y * Math.PI) / 180);
    let [best, kind] = [Infinity, "border"];
    for (const { geometry, class: name = "border" } of borders) {
      if (geometry?.type !== "MultiLineString") continue;
      for (const [px, py] of geometry.coordinates.flat()) {
        const wide = px - x - 360 * Math.round((px - x) / 360);
        const far = Math.hypot(wide * across, py - y);
        if (far < best) [best, kind] = [far, name];
      }
    }
    votes.add(kind, 1);
  }
  return votes.best!.word;
}

/** What the coarse data has in a piece of land: in it and beside it, and in it alone. */
interface Looked {
  readonly votes: Votes;
  readonly there: Votes;
  /** The same of the places that are far into a country. */
  readonly deep: Votes;
  /** And of those far enough into it that it must be that country. */
  readonly sure: Votes;
  /** One of the places. */
  readonly at: number;
  /** A point on its edge. */
  corner: number;
}

/**
 * Whether a piece of land is of one country and goes on far into another: there should have
 * been a border. An enclave the coarse data does not know is all in the other.
 */
const goesOn = (looked: Looked | undefined, id: string): boolean =>
  looked !== undefined &&
  looked.there.of(id) > 0 &&
  looked.deep.all - looked.deep.of(id) > MOST_DEEP * looked.votes.all;

/** The borders that say whose their sides are, to see on which side of the nearest a place is. */
class Sides {
  readonly #faces: Faces;
  readonly #all: {
    readonly segment: number;
    readonly right: string | null;
    readonly left: string | null;
  }[] = [];
  /** How many of them meet in each point. */
  readonly #meeting: Uint8Array;
  #looks = 0;

  constructor(faces: Faces, owners: readonly Owner[]) {
    this.#faces = faces;
    const { lines } = faces;
    this.#meeting = new Uint8Array(lines.xs.length);
    for (let segment = 0; segment < lines.from.length; segment++)
      for (const [number, back] of lines.ownersOf(segment)) {
        const owner = owners[number]!;
        if (owner.kind !== "border") continue;
        const { left, right } = owner.facts;
        this.#all.push({
          segment,
          right: back ? left : right,
          left: back ? right : left,
        });
        for (const point of [lines.from[segment]!, lines.to[segment]!])
          if (this.#meeting[point]! < 2) this.#meeting[point]!++;
        break;
      }
  }

  /** The country a point is on the side of; null where the nearest border does not say, or ends there. */
  at(point: number, known: ReadonlySet<string | undefined>): string | null {
    const { xs, ys, from, to } = this.#faces.lines;
    const [x, y] = [xs[point]!, ys[point]!];
    this.#looks += this.#all.length;
    if (this.#looks > MOST_SIDES) return null;
    let best = { far: Infinity, off: 0, code: null as string | null, isEnd: false };
    for (const { segment, right, left } of this.#all) {
      const [a, b] = [from[segment]!, to[segment]!];
      const [ax, ay] = [xs[a]!, ys[a]!];
      const [dx, dy] = [xs[b]! - ax, ys[b]! - ay];
      const long = Math.hypot(dx, dy);
      const along = ((x - ax) * dx + (y - ay) * dy) / (long * long);
      const t = Math.max(0, Math.min(1, along));
      const far = Math.hypot(ax + t * dx - x, ay + t * dy - y);
      // How far it is off the line the stretch lies on, right of it more than 0. Of two that
      // meet where the line bends, the one it is farther off tells the side.
      const off = ((y - ay) * dx - (x - ax) * dy) / long;
      if (far > best.far + 1e-6) continue;
      if (far > best.far - 1e-6 && Math.abs(off) <= Math.abs(best.off)) continue;
      const end = t === 0 ? a : t === 1 ? b : -1;
      best = {
        far,
        off,
        code: off > 0 ? right : left,
        isEnd: end >= 0 && this.#meeting[end]! < 2,
      };
    }
    const id = `c:${best.code}`;
    return best.isEnd || best.code === null || !known.has(id) ? null : id;
  }
}

function votesOf(all: Map<number, Votes>, one: number): Votes {
  let votes = all.get(one);
  if (votes === undefined) all.set(one, (votes = new Votes()));
  return votes;
}

/** Segments joined to lines, as points: from each to the next, where only one goes on. */
function chains(faces: Faces, halves: readonly number[]): number[][] {
  const starts = new Map<number, number[]>();
  const ends = new Map<number, number>();
  for (const half of halves) {
    const [from, to] = [faces.startOf(half), faces.endOf(half)];
    const list = starts.get(from);
    if (list === undefined) starts.set(from, [half]);
    else list.push(half);
    ends.set(to, (ends.get(to) ?? 0) + 1);
  }
  const isThrough = (point: number): boolean =>
    starts.get(point)?.length === 1 && ends.get(point) === 1;
  const done = new Set<number>();
  const out: number[][] = [];
  const walk = (start: number): void => {
    const line = [faces.startOf(start)];
    let half: number | undefined = start;
    while (half !== undefined && !done.has(half)) {
      done.add(half);
      const end = faces.endOf(half);
      line.push(end);
      half = isThrough(end) ? starts.get(end)![0] : undefined;
    }
    out.push(line);
  };
  for (const half of halves) if (!isThrough(faces.startOf(half))) walk(half);
  // What is left goes round.
  for (const half of halves) if (!done.has(half)) walk(half);
  return out;
}
