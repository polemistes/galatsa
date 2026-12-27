// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Finds room for the names on a map (docs/adr/0080-names-on-a-map.md): what has a
// name (names-on-map.ts) comes here in order, the most important first, and each
// gets the best place that is free, or none. Everything is in line units
// (`lineUnit` in draw.ts: a pixel on a map of 1 920 by 1 080), so the same map has
// the same names whatever its size, how near the camera is, and in every browser:
// widths come from a table (letters.ts), and nothing is measured.
//
// Three rounds:
//
// 1. Room is found for what the map's data says, wide enough for the name in
//    Bokmål, Nynorsk and English alike: a change between them moves nothing and
//    takes no town away.
// 2. The names are put there in the map's language. Another language may need more
//    room, and is given another place where there is none, or smaller letters. The
//    towns are the same in every language.
// 3. What the user has moved or rewritten, and the map's notes (notes.ts), have
//    their places, whatever is there, and what is in the way of them finds
//    another. The rest stay where they were, and so they do when a name is hidden:
//    no other takes its place.

import { CELL, Counts, OUTSIDE, WATER, type Ground, type Spot } from "./ground.ts";
import {
  ASCENT,
  DESCENT,
  LEADING,
  broken,
  type Broken,
  type NameFace,
} from "./letters.ts";
import type { NameChoice } from "./model.ts";

/** The layers that are names. */
export type NameLayer =
  | "countryNames"
  | "seaNames"
  | "placeNames"
  | "regionNames"
  | "lakeNames"
  | "provinceNames"
  | "riverNames";

export type NameBox = readonly [x0: number, y0: number, x1: number, y1: number];

/** Where a name may stand. */
export type Room =
  /** On an area: the squares of the ground whose areas are in `areas`. */
  | {
      readonly kind: "area";
      readonly ground: Ground;
      readonly areas: ReadonlySet<number>;
      /** Its largest piece, where none of it is a square's size. */
      readonly spot: Spot | null;
      /** The least part of the name that must be on it, or on water. */
      readonly most: number;
    }
  /** On the water, no further from a point than its room. */
  | {
      readonly kind: "water";
      readonly x: number;
      readonly y: number;
      readonly room: number;
    }
  /** About a point, across what is there: a mountain range. */
  | {
      readonly kind: "about";
      readonly x: number;
      readonly y: number;
      readonly room: number;
    }
  /** Beside something: a lake, one of several places along a river. */
  | {
      readonly kind: "beside";
      readonly spots: readonly Spot[];
      readonly isRoomy: boolean;
    }
  /** Beside a town's symbol. */
  | {
      readonly kind: "town";
      readonly x: number;
      readonly y: number;
      readonly radius: number;
      readonly symbol: TownSymbol;
      /** How far it must be from the towns there are already; 0 for one that is shown beside any. */
      readonly apart: number;
    };

export type TownSymbol = "capital" | "town";

/** Something that is to have its name on the map. */
export interface Wish {
  readonly id: string;
  readonly layer: NameLayer;
  readonly face: NameFace;
  /** Its name in each of the languages room is kept for. */
  readonly names: readonly string[];
  /** Its name in the map's language. */
  readonly text: string;
  /** The sizes it may have, the largest first. */
  readonly sizes: readonly number[];
  readonly room: Room;
  /** A town whose name is not to be shown: only its symbol. */
  readonly isSilent?: boolean;
}

/** One line of a name: where it is held, and its baseline. */
export interface NameLine {
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

export interface MapName {
  readonly id: string;
  readonly layer: NameLayer;
  readonly face: NameFace;
  readonly size: number;
  /** Which end of its lines is at `x`. */
  readonly align: "left" | "center" | "right";
  readonly lines: readonly NameLine[];
  readonly box: NameBox;
  /** The name as it is read. */
  readonly text: string;
  /** Where `NameChoice.move` is counted from: `x` and the first baseline of a name that is not moved. */
  readonly home: readonly [x: number, y: number];
}

export interface MapTown {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly symbol: TownSymbol;
}

/** What is written on a map, and where, in line units. */
export interface NamePlan {
  readonly names: readonly MapName[];
  readonly towns: readonly MapTown[];
}

/** The empty edge of the map, the space between two names, and round a town's symbol. */
const EDGE = 5;
const APART_X = 5;
const APART_Y = 1;
const APART_TOWN = 2;
/** From something to the name beside it, in the size of the name. */
const GAP = 0.28;
/** From the middle of small letters to their baseline, in the size of the name. */
const MIDDLE = 0.29;
/** How much smaller a name may be written in a language it is too long in. */
const SMALLER = [1, 0.9, 0.8, 0.7] as const;
/** The first so many towns are those a country's name keeps clear of the most. */
const IMPORTANT = 30;
/** A name on an area is broken over this many lines at the most. */
const MOST_LINES = 3;
/** How much worse it is for each line more than one; and where a word is broken at a hyphen. */
const LINE_COST = 0.05;
const HYPHEN_COST = 0.1;
/** How much better a place must be for a name to be written smaller for it: for half the size. */
const SMALLER_COST = 1;

// ---------------------------------------------------------------------------
// Placing one
// ---------------------------------------------------------------------------

type Align = MapName["align"];

/** How a name could stand: held at a point, over some lines, in a size. */
interface Stand {
  readonly align: Align;
  readonly x: number;
  /** The baseline of the first line; `lines` say how many there is room for. */
  readonly y: number;
  readonly lines: number;
  readonly size: number;
  readonly box: NameBox;
}

function standAt(
  align: Align,
  x: number,
  y: number,
  size: number,
  lines: number,
  width: number,
): Stand {
  const wide = width * size;
  const x0 = align === "left" ? x : align === "center" ? x - wide / 2 : x - wide;
  const box: NameBox = [
    x0,
    y - ASCENT * size,
    x0 + wide,
    y + ((lines - 1) * LEADING + DESCENT) * size,
  ];
  return { align, x, y, lines, size, box };
}

/** The first baseline of a name whose middle is at `y`. */
const firstBaseline = (y: number, size: number, lines: number): number =>
  y + ((ASCENT - DESCENT - (lines - 1) * LEADING) / 2) * size;

/** How tall a name is over so many lines. */
const heightOf = (size: number, lines: number): number =>
  ((lines - 1) * LEADING + ASCENT + DESCENT) * size;

/** The eight places beside something, and how much better the first is than each. */
const SIDES = [
  { x: 1, y: 0, cost: 0 },
  { x: 1, y: -1, cost: 0.06 },
  { x: 1, y: 1, cost: 0.09 },
  { x: -1, y: 0, cost: 0.12 },
  { x: -1, y: -1, cost: 0.17 },
  { x: -1, y: 1, cost: 0.2 },
  { x: 0, y: -1, cost: 0.22 },
  { x: 0, y: 1, cost: 0.25 },
] as const;

/** The place on one side of something that reaches `rx` and `ry` from its middle. */
function beside(
  { x, y }: { readonly x: number; readonly y: number },
  rx: number,
  ry: number,
  side: (typeof SIDES)[number],
  size: number,
  width: number,
): Stand {
  const gap = GAP * size;
  // At a corner the name goes nearer, as the thing is mostly round.
  const near = side.x !== 0 && side.y !== 0 ? 0.6 : 1;
  const align = side.x > 0 ? "left" : side.x < 0 ? "right" : "center";
  const at = x + side.x * (rx + gap) * near;
  const baseline =
    side.y === 0
      ? y + MIDDLE * size
      : side.y < 0
        ? y - ry * near - (DESCENT - 0.06) * size
        : y + ry * near + (ASCENT + 0.02) * size;
  return standAt(align, at, baseline, size, 1, width);
}

const meets = (a: NameBox, b: NameBox, apartX: number, apartY: number): boolean =>
  a[0] < b[2] + apartX &&
  b[0] < a[2] + apartX &&
  a[1] < b[3] + apartY &&
  b[1] < a[3] + apartY;

/** Whether two names are too near each other. */
export const collide = (a: NameBox, b: NameBox): boolean => meets(a, b, APART_X, APART_Y);

/** The square of side `2 r` a town's symbol takes. */
const symbolBox = ({ x, y, radius }: Pick<MapTown, "x" | "y" | "radius">): NameBox => [
  x - radius,
  y - radius,
  x + radius,
  y + radius,
];

// ---------------------------------------------------------------------------
// All of them
// ---------------------------------------------------------------------------

/** A wish that was given room. */
interface Given {
  readonly wish: Wish;
  /** Null for a town without a name. */
  stand: Stand | null;
  name: MapName | null;
}

/** A place for a name: how bad it is, and how much of the name is off what it is for. */
type Offer = (align: Align, x: number, y: number, cost: number, shape: number) => void;

/** What a name over some lines takes in the languages room is kept for. */
type Over = Pick<Broken, "width" | "hyphens">;

interface Found {
  readonly stand: Stand;
  readonly cost: number;
  readonly shape: number;
}

class Planner {
  readonly #w: number;
  readonly #h: number;
  readonly #ground: Ground;
  readonly #water: Counts;
  /** The towns that are to come, by their weights: other names keep clear of them where they can. */
  readonly #coming: Counts;
  readonly #overs = new Map<Wish, readonly (Over | null)[]>();
  given: Given[] = [];
  /** What else is written on the map (`plan`): no name is over it. */
  #notes: readonly NameBox[] = [];

  constructor(w: number, h: number, ground: Ground, wishes: readonly Wish[]) {
    this.#w = w;
    this.#h = h;
    this.#ground = ground;
    const { owner, cols, rows } = ground;
    this.#water = new Counts(0, 0, cols, rows, (c, r) =>
      owner[r * cols + c] === WATER ? 1 : 0,
    );
    const weights = new Uint8Array(cols * rows);
    let count = 0;
    for (const { room } of wishes) {
      if (room.kind !== "town") continue;
      const weight = room.symbol === "capital" ? 30 : count++ < IMPORTANT ? 15 : 5;
      const at = Math.floor(room.y / CELL) * cols + Math.floor(room.x / CELL);
      if (weight > weights[at]!) weights[at] = weight;
    }
    this.#coming = new Counts(0, 0, cols, rows, (c, r) => weights[r * cols + c]!);
  }

  /** Whether a name can stand somewhere: on the map, and clear of what is there. */
  #isFree(box: NameBox, but?: Given): boolean {
    if (box[0] < EDGE || box[1] < EDGE) return false;
    if (box[2] > this.#w - EDGE || box[3] > this.#h - EDGE) return false;
    if (this.#notes.some((note) => collide(box, note))) return false;
    for (const other of this.given) {
      if (other === but) continue;
      const there = other.name?.box ?? other.stand?.box;
      if (there !== undefined && collide(box, there)) return false;
      const { room } = other.wish;
      if (room.kind === "town" && meets(box, symbolBox(room), APART_TOWN, APART_TOWN))
        return false;
    }
    return true;
  }

  /** A name over so many lines, as wide as it is in any language room is kept for; null where none needs them. */
  #over(wish: Wish, lines: number): Over | null {
    let overs = this.#overs.get(wish);
    if (overs === undefined) {
      const { names, face } = wish;
      overs = Array.from({ length: isOneLine(wish) ? 1 : MOST_LINES }, (_, i) => {
        const all = names.map((name) => broken(name, face, i + 1));
        if (!all.some((one) => one.lines.length === i + 1)) return null;
        return {
          width: Math.max(...all.map(({ width }) => width)),
          hyphens: Math.max(...all.map(({ hyphens }) => hyphens)),
        };
      });
      this.#overs.set(wish, overs);
    }
    return overs[lines - 1] ?? null;
  }

  /** The best free place for a name of this size over so many lines; undefined where there is none. */
  #search(
    { room }: Wish,
    size: number,
    lines: number,
    width: number,
    poor: number,
    but?: Given,
  ): Found | undefined {
    let best: Found | undefined;
    const offer: Offer = (align, x, y, cost, shape) => {
      if (shape > poor || (best !== undefined && cost >= best.cost)) return;
      const stand = standAt(align, x, y, size, lines, width);
      if (this.#isFree(stand.box, but)) best = { stand, cost, shape };
    };
    switch (room.kind) {
      case "town":
        this.#beside(room, room.radius, size, width, 0, offer);
        break;
      case "beside":
        for (const [i, spot] of room.spots.entries()) {
          if (room.isRoomy && width * size < spot.w && size < spot.h * 0.7)
            offer("center", spot.x, firstBaseline(spot.y, size, 1), 0, 0);
          this.#beside(spot, 60, size, width, 0.02 + 0.1 * i, offer);
        }
        break;
      case "area":
        this.#onArea(room, size, lines, width, offer);
        break;
      default:
        this.#about(room, size, lines, width, offer);
    }
    return best;
  }

  /** The eight places beside something. */
  #beside(
    at: {
      readonly x: number;
      readonly y: number;
      readonly w?: number;
      readonly h?: number;
    },
    most: number,
    size: number,
    width: number,
    cost: number,
    offer: Offer,
  ): void {
    const rx = at.w === undefined ? most : Math.min(at.w / 2, most);
    const ry = at.h === undefined ? most : Math.min(at.h / 2, most);
    for (const side of SIDES) {
      const { align, x, y, box } = beside(at, rx, ry, side, size, width);
      offer(align, x, y, cost + side.cost + this.#across(at, box), 0);
    }
  }

  /** How much of a name lies over the coast and in other countries than what it stands beside, and on towns to come. */
  #across({ x, y }: { readonly x: number; readonly y: number }, box: NameBox): number {
    const { owner, cols, rows } = this.#ground;
    const c0 = Math.max(0, Math.floor(box[0] / CELL));
    const r0 = Math.max(0, Math.floor(box[1] / CELL));
    const c1 = Math.min(cols, Math.ceil(box[2] / CELL));
    const r1 = Math.min(rows, Math.ceil(box[3] / CELL));
    const all = (c1 - c0) * (r1 - r0);
    if (all <= 0) return 0;
    const water = this.#water.in(c0, r0, c1, r1) / all;
    // Best all on land or all on water; worst half of each.
    let cost = 0.5 * water * (1 - water);
    const col = Math.min(cols - 1, Math.max(0, Math.floor(x / CELL)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor(y / CELL)));
    const own = owner[row * cols + col]!;
    if (own >= 0) {
      let others = 0;
      for (let r = r0; r < r1; r++)
        for (let c = c0; c < c1; c++) {
          const there = owner[r * cols + c]!;
          if (there >= 0 && there !== own) others++;
        }
      cost += (0.3 * others) / all;
    }
    // Not itself, which is a town to come too.
    const itself = col >= c0 && col < c1 && row >= r0 && row < r1;
    return cost + (itself ? 0 : this.#coming.in(c0, r0, c1, r1) / 200);
  }

  /** On an area: where it has most of the name on itself, near its middle. */
  #onArea(
    room: Extract<Room, { kind: "area" }>,
    size: number,
    lines: number,
    width: number,
    offer: Offer,
  ): void {
    const body = this.#bodyOf(room);
    if (body === null) {
      if (room.spot !== null && lines === 1)
        this.#beside(room.spot, 40, size, width, 0, offer);
      return;
    }
    const { counts, x, y, reach } = body;
    const { owner, cols } = room.ground;
    const [halfWide, tall] = [(width * size) / 2, heightOf(size, lines)];
    // Longer than the area is wide: over its neighbours, wherever it stands.
    const over = 0.12 * Math.max(0, (width * size) / reach - 1);
    const step = Math.max(1, Math.ceil(Math.sqrt((counts.cols * counts.rows) / 500)));
    for (let r = 0; r < counts.rows; r += step)
      for (let c = 0; c < counts.cols; c += step) {
        const [col, row] = [counts.col0 + c, counts.row0 + r];
        const there = owner[row * cols + col]!;
        if (there !== WATER && !room.areas.has(there)) continue;
        const cx = (col + 0.5) * CELL;
        const cy = (row + 0.5) * CELL;
        const c0 = Math.floor((cx - halfWide) / CELL);
        const c1 = Math.ceil((cx + halfWide) / CELL);
        const r0 = Math.floor((cy - tall / 2) / CELL);
        const r1 = Math.ceil((cy + tall / 2) / CELL);
        const own = counts.in(c0, r0, c1, r1);
        if (own === 0) continue;
        const all = (c1 - c0) * (r1 - r0);
        const shape = (all - own - 0.65 * this.#water.in(c0, r0, c1, r1)) / all;
        const [dx, dy] = [0.8 * (cx - x), cy - y];
        const cost = shape + over + (0.22 * Math.sqrt(dx * dx + dy * dy)) / reach;
        const hidden = this.#coming.in(c0, r0, c1, r1) / 100;
        offer("center", cx, firstBaseline(cy, size, lines), cost + hidden, shape);
      }
  }

  readonly #bodies = new Map<Room, Body | null>();

  /** What an area is made of here: its squares, and the middle of its largest piece. */
  #bodyOf(room: Extract<Room, { kind: "area" }>): Body | null {
    let body = this.#bodies.get(room);
    if (body === undefined) this.#bodies.set(room, (body = bodyOf(room)));
    return body;
  }

  /** On water, or on whatever is there, about a point. */
  #about(
    { kind, x, y, room }: Extract<Room, { kind: "water" | "about" }>,
    size: number,
    lines: number,
    width: number,
    offer: Offer,
  ): void {
    const radius = Math.max(room, 2 * CELL);
    const steps = Math.min(8, Math.ceil(radius / (CELL / 2)));
    const [halfWide, tall] = [(width * size) / 2, heightOf(size, lines)];
    for (let i = -steps; i <= steps; i++)
      for (let j = -steps; j <= steps; j++) {
        const far = Math.sqrt(i * i + j * j) / steps;
        if (far > 1) continue;
        const cx = x + (j / steps) * radius;
        const cy = y + (i / steps) * radius;
        const c0 = Math.floor((cx - halfWide) / CELL);
        const c1 = Math.ceil((cx + halfWide) / CELL);
        const r0 = Math.floor((cy - tall / 2) / CELL);
        const r1 = Math.ceil((cy + tall / 2) / CELL);
        const water = this.#water.in(c0, r0, c1, r1) / ((c1 - c0) * (r1 - r0));
        const shape = kind === "water" ? 1 - water : 0.3 * water;
        const hidden = this.#coming.in(c0, r0, c1, r1) / 100;
        const cost = 2 * shape + 0.25 * far + hidden;
        offer("center", cx, firstBaseline(cy, size, lines), cost, shape);
      }
  }

  /** Finds room for a wish, and says where it would stand if it were alone. */
  give(wish: Wish): void {
    const { room } = wish;
    if (room.kind === "town") {
      const at = symbolBox(room);
      // No symbol over another, too near one, nor over a name that is there.
      const isTaken = this.given.some(({ wish: { room: other }, stand }) => {
        if (other.kind === "town") {
          const [dx, dy] = [other.x - room.x, other.y - room.y];
          if (dx * dx + dy * dy < room.apart * room.apart) return true;
          if (meets(at, symbolBox(other), APART_TOWN, APART_TOWN)) return true;
        }
        return stand !== null && meets(at, stand.box, APART_TOWN, APART_TOWN);
      });
      if (isTaken) return;
      if (wish.isSilent) {
        this.given.push({ wish, stand: null, name: null });
        return;
      }
    }
    const stand = this.#find(wish);
    if (stand !== undefined) this.given.push({ wish, stand, name: null });
  }

  #find(wish: Wish): Stand | undefined {
    const { room } = wish;
    const good = room.kind === "area" ? 0.06 : 0.03;
    const poor = poorest(room);
    let kept: Found | undefined;
    for (const size of wish.sizes) {
      let best: Found | undefined;
      for (let lines = 1; lines <= MOST_LINES; lines++) {
        const over = this.#over(wish, lines);
        if (over === null) break;
        const found = this.#search(wish, size, lines, over.width, poor);
        if (found === undefined) continue;
        const cost = found.cost + LINE_COST * (lines - 1) + HYPHEN_COST * over.hyphens;
        if (best === undefined || cost < best.cost) best = { ...found, cost };
      }
      if (best === undefined) continue;
      if (best.shape <= good) return best.stand;
      // Smaller letters where they fit better.
      const smaller = kept === undefined ? 0 : 1 - size / kept.stand.size;
      if (kept === undefined || best.cost < kept.cost - SMALLER_COST * smaller)
        kept = best;
    }
    return kept?.stand;
  }

  /** Where a name stands that the user moves: apart from all others, so that it stays. */
  homeOf(wish: Wish, size = wish.sizes[0]!): Stand {
    const { room } = wish;
    if (room.kind === "town") {
      const width = this.#over(wish, 1)?.width ?? 0;
      return beside(room, room.radius, room.radius, SIDES[0], size, width);
    }
    const middle = this.#middleOf(room);
    return standAt("center", middle[0], firstBaseline(middle[1], size, 1), size, 1, 0);
  }

  #middleOf(room: Room): readonly [number, number] {
    switch (room.kind) {
      case "area": {
        const at = this.#bodyOf(room) ?? room.spot;
        return at === null ? [this.#w / 2, this.#h / 2] : [at.x, at.y];
      }
      case "beside":
        return [room.spots[0]!.x, room.spots[0]!.y];
      default:
        return [room.x, room.y];
    }
  }

  /** The second round: the names themselves, where there is room for them. */
  write(): void {
    for (const one of [...this.given]) {
      const { wish, stand } = one;
      if (stand === null) continue;
      const { names, face, room } = wish;
      const text = broken(wish.text, face, stand.lines);
      one.name = this.#named(one, stand, text);
      if (names.includes(wish.text) || this.#isFree(one.name.box, one)) continue;
      // Longer than room is kept for: elsewhere, or a little smaller.
      const isWritten = SMALLER.some((share) => {
        one.stand = { ...stand, size: stand.size * share };
        one.name = this.#named(one, one.stand, text);
        return this.#isFree(one.name.box, one) || this.#again(one, text);
      });
      if (isWritten) continue;
      if (room.kind === "town") {
        // There is always room for this one, so a map has the same towns in every language.
        one.stand = stand;
        one.name = this.#named(one, stand, broken(names.at(-1)!, face, 1));
      } else this.given.splice(this.given.indexOf(one), 1);
    }
  }

  /** Another place for a name that is in the way where it is. */
  #again(one: Given, text: Broken): boolean {
    const { wish, stand } = one;
    if (stand === null) return true;
    const { lines, width } = text;
    const poor = Math.min(0.5, poorest(wish.room));
    const best = this.#search(wish, stand.size, lines.length, width, poor, one);
    if (best === undefined) return false;
    one.stand = best.stand;
    one.name = this.#named(one, best.stand, text);
    return true;
  }

  #named({ wish }: Given, stand: Stand, { lines, width }: Broken): MapName {
    const { id, layer, face } = wish;
    const { align, x, size } = stand;
    // Fewer lines than there is room for stand in the middle of it.
    const y = stand.y + ((stand.lines - lines.length) * LEADING * size) / 2;
    const home = this.homeOf(wish, size);
    return {
      id,
      layer,
      face,
      size,
      align,
      lines: lines.map((text, i) => ({ text, x, y: y + i * LEADING * size })),
      box: standAt(align, x, y, size, lines.length, width).box,
      text: lines.join(" ").replace(/([-–]) /g, "$1"),
      home: [home.x, home.y],
    };
  }

  /** The third round: what the user has moved and rewritten, the map's notes, and what is in the way of them. */
  #choose(choices: ReadonlyMap<string, NameChoice>, wishes: readonly Wish[]): void {
    const held = new Set<Given>();
    for (const wish of wishes) {
      const { move, text: own, hide } = choices.get(wish.id) ?? {};
      // What is not seen is in nobody's way.
      if (hide === true) continue;
      if ((move === undefined && own === undefined) || wish.isSilent === true) continue;
      let one = this.given.find((other) => other.wish === wish);
      const known = one?.stand ?? null;
      if (one === undefined) this.given.push((one = { wish, stand: null, name: null }));
      const home = this.homeOf(wish, known?.size);
      const { size, lines } = known ?? home;
      const said = own?.trim() ? own.trim() : wish.text;
      const text =
        own === undefined
          ? broken(said, wish.face, lines)
          : brokenLike(said, wish, isOneLine(wish) ? 1 : MOST_LINES);
      const count = text.lines.length;
      let at: Stand;
      if (move === undefined) at = { ...(known ?? home), y: 0 };
      else at = { ...home, x: home.x + move[0] * size, y: home.y + move[1] * size };
      // Where its middle was, or where the middle of one line was moved to.
      const middle =
        move === undefined
          ? (known ?? home).y + (((known ?? home).lines - count) * LEADING * size) / 2
          : at.y - ((count - 1) * LEADING * size) / 2;
      one.stand = { ...at, y: middle, lines: count };
      one.name = this.#named(one, one.stand, text);
      held.add(one);
    }
    if (held.size === 0 && this.#notes.length === 0) return;
    const names = [...[...held].map((one) => one.name!.box), ...this.#notes];
    const symbols = [...held].flatMap(({ wish: { room } }) =>
      room.kind === "town" ? [symbolBox(room)] : [],
    );
    for (const one of [...this.given]) {
      if (held.has(one)) continue;
      const { room, text, face } = one.wish;
      const box = one.name?.box;
      const isUnder =
        room.kind === "town" && names.some((name) => meets(name, symbolBox(room), 0, 0));
      const isMet =
        box !== undefined &&
        (names.some((name) => collide(name, box)) ||
          symbols.some((at) => meets(at, box, APART_TOWN, APART_TOWN)));
      if (!isUnder && !isMet) continue;
      if (!isUnder && this.#again(one, broken(text, face, one.stand?.lines ?? 1)))
        continue;
      this.given.splice(this.given.indexOf(one), 1);
    }
  }

  /** The third round, and what comes of all; the first two stay as they are. */
  plan(
    choices: ReadonlyMap<string, NameChoice>,
    wishes: readonly Wish[],
    notes: readonly NameBox[],
  ): NamePlan {
    const before = this.given;
    this.given = before.map((one) => ({ ...one }));
    this.#notes = notes;
    try {
      this.#choose(choices, wishes);
      const shown = this.given.filter(({ wish }) => choices.get(wish.id)?.hide !== true);
      return {
        names: shown.flatMap(({ name }) => (name === null ? [] : [name])),
        towns: shown.flatMap(({ wish: { id, room } }) =>
          room.kind === "town"
            ? [{ id, x: room.x, y: room.y, radius: room.radius, symbol: room.symbol }]
            : [],
        ),
      };
    } finally {
      this.given = before;
      this.#notes = [];
    }
  }
}

/** Whether a name is never broken: one that stands beside something. */
const isOneLine = ({ room }: Pick<Wish, "room">): boolean =>
  room.kind === "town" || room.kind === "beside";

/** How much of a name may be off what it is for, and the name still be there. */
const poorest = (room: Room): number =>
  room.kind === "area" ? room.most : room.kind === "water" ? 0.12 : 1;

/** The user's own words over as few lines as are not much wider than the map's. */
function brokenLike(text: string, { names, face }: Wish, most: number): Broken {
  const wide = Math.max(6, ...names.map((name) => broken(name, face, most).width));
  for (let lines = 1; lines < most; lines++) {
    const one = broken(text, face, lines);
    if (one.width <= wide || one.lines.length < lines) return one;
  }
  return broken(text, face, most);
}

/** The squares of an area that is to have a name. */
interface Body {
  readonly counts: Counts;
  /** The middle of its largest piece, or of all of it where that is no more than a part. */
  readonly x: number;
  readonly y: number;
  /** About how far it goes from there. */
  readonly reach: number;
}

function bodyOf({ ground, areas }: Extract<Room, { kind: "area" }>): Body | null {
  const { owner, cols, rows, sizes, boxes } = ground;
  let [c0, r0, c1, r1, cells] = [cols, rows, -1, -1, 0];
  for (const area of areas) {
    if (!(sizes[area]! > 0)) continue;
    cells += sizes[area]!;
    c0 = Math.min(c0, boxes[4 * area]!);
    r0 = Math.min(r0, boxes[4 * area + 1]!);
    c1 = Math.max(c1, boxes[4 * area + 2]!);
    r1 = Math.max(r1, boxes[4 * area + 3]!);
  }
  if (cells < 2) return null;
  const is = (col: number, row: number): boolean => {
    const there = owner[row * cols + col]!;
    return there >= 0 && areas.has(there);
  };
  const wide = c1 - c0 + 1;
  const counts = new Counts(c0, r0, wide, r1 - r0 + 1, (c, r) => (is(c, r) ? 1 : 0));
  // The pieces: squares that touch at a side.
  const seen = new Uint8Array(wide * (r1 - r0 + 1));
  let best = { cells: 0, x: 0, y: 0 };
  let [allX, allY] = [0, 0];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] === 1 || !is(c0 + (start % wide), r0 + Math.floor(start / wide)))
      continue;
    let [count, x, y] = [0, 0, 0];
    const next = [start];
    seen[start] = 1;
    for (let at = next.pop(); at !== undefined; at = next.pop()) {
      const c = at % wide;
      const r = (at - c) / wide;
      count++;
      x += c0 + c + 0.5;
      y += r0 + r + 0.5;
      for (const [i, isIn] of [
        [at - 1, c > 0],
        [at + 1, c < wide - 1],
        [at - wide, r > 0],
        [at + wide, at + wide < seen.length],
      ] as const) {
        if (!isIn || seen[i] === 1) continue;
        if (!is(c0 + (i % wide), r0 + Math.floor(i / wide))) continue;
        seen[i] = 1;
        next.push(i);
      }
    }
    allX += x;
    allY += y;
    if (count > best.cells) best = { cells: count, x: x / count, y: y / count };
  }
  const isOne = best.cells >= 0.5 * cells;
  return {
    counts,
    x: (isOne ? best.x : allX / cells) * CELL,
    y: (isOne ? best.y : allY / cells) * CELL,
    reach: Math.sqrt(cells) * CELL,
  };
}

/** How many line units an area is across: the side of a square as large; 0 where it is smaller than a square. */
export function acrossOf(ground: Ground, areas: ReadonlySet<number>): number {
  let cells = 0;
  for (const area of areas) cells += ground.sizes[area]!;
  return cells < 2 ? 0 : Math.sqrt(cells) * CELL;
}

/** Whether a place is on the globe, on a map that goes past its edge. */
export function isOnGlobe({ owner, cols, rows }: Ground, x: number, y: number): boolean {
  const col = Math.min(cols - 1, Math.max(0, Math.floor(x / CELL)));
  const row = Math.min(rows - 1, Math.max(0, Math.floor(y / CELL)));
  return owner[row * cols + col] !== OUTSIDE;
}

/** The names there is room for on a map, before the user has done anything with them. */
export class NameRoom {
  readonly #planner: Planner;
  readonly #wishes: readonly Wish[];

  /** A map `w` by `h` line units; the first of `wishes` gets its place first. */
  constructor(w: number, h: number, ground: Ground, wishes: readonly Wish[]) {
    this.#wishes = wishes;
    this.#planner = new Planner(w, h, ground, wishes);
    for (const wish of wishes) this.#planner.give(wish);
    this.#planner.write();
  }

  /** What is written, with what the user has hidden, moved and rewritten, and clear of the map's notes. */
  plan(
    choices: ReadonlyMap<string, NameChoice>,
    notes: readonly NameBox[] = [],
  ): NamePlan {
    return this.#planner.plan(choices, this.#wishes, notes);
  }
}
