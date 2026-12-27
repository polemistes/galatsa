// SPDX-License-Identifier: GPL-3.0-or-later

// A map file that is read, and what is made of it (docs/adr/0086-importing-map-files.md):
// what the user can choose, how much a choice gives, and the areas, lines and places
// themselves. Runs in the file's own worker (worker.ts), and in the tests in Node.

import { lookAt, type Look } from "../make/look.ts";
import { boundsOf, type DegreeBox } from "../make/project.ts";
import type { Position } from "../make/source.ts";
import type { MapWindow } from "../model.ts";
import { wholesIn } from "./wholes.ts";
import { planeOf, type MapPlane } from "../pin.ts";
import { thinnedLines, tinted, together, type Limits } from "./borders.ts";
import {
  creditOf,
  isInYear,
  nameFields,
  otherSystem,
  wordsOf,
  yearsIn,
  type NameField,
  type Years,
} from "./facts.ts";
import { areaOnGlobe, isLineOnEarth, isOnEarth, linesOnGlobe, placeAt } from "./globe.ts";
import { MOST } from "./file-limits.ts";
import { FileError } from "./json.ts";
import { readMapFile } from "./read.ts";
import type { Contents, Line, Thing } from "./things.ts";

/**
 * The most points one area is made with, as one made of the map data (docs/adr/0084);
 * and all of them together, so that the canvas can still be moved about on.
 */
const LIMITS: Limits = { each: 9_500, all: 150_000 };
/** A longer name is cut. */
const LONGEST = 200;

export interface FileFacts {
  readonly years: Years | null;
  /** The fields a name can be taken from, the likeliest first. */
  readonly names: readonly NameField[];
  /** Whom the file says it is from. */
  readonly credit: string;
  /** Features without a place, or with one that is not on Earth. */
  readonly nowhere: number;
  readonly isCut: boolean;
  readonly layer: string | null;
}

/** What of a file the user wants. */
export interface FileChoice {
  readonly year: number | null;
  /** The field the names are in; null for no names. */
  readonly name: string | null;
  /** Only what a map shows. */
  readonly window: { readonly view: MapWindow; readonly aspect: number } | null;
  /** Also areas that are others of the file put together. */
  readonly wholes: boolean;
  /** Things that are not to come, by their numbers. */
  readonly without: readonly number[];
  /** The language they are listed in. */
  readonly language: string;
}

/** One of the things a choice gives. */
export interface Listed {
  readonly id: number;
  readonly name: string;
  readonly kind: "area" | "line" | "place";
}

export interface Counted {
  /** Areas that are others put together, whether they are to come or not. */
  readonly wholes: number;
  readonly areas: number;
  readonly lines: number;
  readonly places: number;
  /** All of them, by name; null where there are more than are made in one import. */
  readonly list: readonly Listed[] | null;
}

export interface MadeOfFile {
  /** The largest first, so that the small ones lie over them. */
  readonly areas: readonly {
    readonly name: string;
    readonly rings: readonly (readonly Position[])[];
    /** The number of a colour that none of its neighbours has. */
    readonly tint: number;
  }[];
  readonly lines: readonly {
    readonly name: string;
    readonly runs: readonly (readonly Position[])[];
  }[];
  readonly places: readonly { readonly name: string; readonly at: Position }[];
  /** A map of all of it. */
  readonly look: Look;
  /** How far the outlines are from the file's at the most, in radii of the globe. */
  readonly off: number;
  /** Areas that cover more than half of the Earth, or have no size. */
  readonly undrawn: number;
  /** What was left out since there were too many. */
  readonly tooMany: number;
}

/** The height of a new map by its width. */
export const ASPECT = 9 / 16;

/** How many colours areas are told apart with (AREA_COLOURS). */
const TINTS = 6;

/** A thing with what is found out about it when it is first asked for. */
interface Known {
  readonly id: number;
  readonly thing: Thing;
  /** What each of its parts reaches over. */
  readonly boxes: readonly DegreeBox[];
}

const lengthOf = (lines: readonly Line[]): number =>
  lines.reduce((sum, { length }) => sum + length, 0);

/** The degrees some things reach over, the shorter way round the globe; east may be past 180. */
export function around(boxes: readonly DegreeBox[]): DegreeBox {
  const south = boxes.reduce((least, box) => Math.min(least, box[1]), 90);
  const north = boxes.reduce((most, box) => Math.max(most, box[3]), -90);
  const spans = boxes.map(([west, , east]) => [west, east]).sort((a, b) => a[0]! - b[0]!);
  // The widest stretch without any is what is behind the map.
  let [gap, west, east] = [-1, -180, 180];
  let end = -Infinity;
  for (const [i, [from, to]] of spans.entries()) {
    if (i > 0 && from! - end > gap) [gap, west, east] = [from! - end, from!, end + 360];
    end = Math.max(end, to!);
  }
  const [first] = spans;
  if (first !== undefined && first[0]! + 360 - end > gap)
    [gap, west, east] = [first[0]! + 360 - end, first[0]!, end];
  return gap <= 0 ? [-180, south, 180, north] : [west, south, east, north];
}

/** The longitudes of a line, going on past 180 degrees where it crosses the date line without being cut there. */
function unrolled(line: Line): Float64Array {
  const out = new Float64Array(line.length / 2);
  let by = 0;
  for (let i = 0; i < out.length; i++) {
    const [x, before] = [line[2 * i]!, i === 0 ? line[0]! : line[2 * i - 2]!];
    // From one end of the sheet of the file to the other, it goes along it.
    if (Math.abs(x - before) > 180 && Math.abs(x - before) !== 360)
      by -= 360 * Math.round((x - before) / 360);
    out[i] = x + by;
  }
  return out;
}

function boxOf(line: Line): DegreeBox {
  let [west, south, east, north] = [Infinity, 90, -Infinity, -90];
  unrolled(line).forEach((x, i) => {
    west = Math.min(west, x);
    east = Math.max(east, x);
    south = Math.min(south, line[2 * i + 1]!);
    north = Math.max(north, line[2 * i + 1]!);
  });
  return east - west >= 360 ? [-180, south, 180, north] : [west, south, east, north];
}

const boxesOf = ({ polygons, lines, points }: Thing): DegreeBox[] => [
  ...polygons.map(([outline]) => boxOf(outline!)),
  ...lines.map(boxOf),
  ...points.map(([x, y]): DegreeBox => [x, y, x, y]),
];

const meet = (a: DegreeBox, b: DegreeBox): boolean =>
  a[1] <= b[3] &&
  b[1] <= a[3] &&
  // Where one of them is across the date line, or past it, as well.
  [-360, 0, 360].some((turn) => a[0] + turn <= b[2] && b[0] <= a[2] + turn);

/** Whether a place is inside the rings of an area, on the flat sheet of the file. */
function isInside(rings: readonly Line[], [x, y]: Position): boolean {
  const lines = rings.map((ring) => ({ ring, xs: unrolled(ring) }));
  return [x - 360, x, x + 360].some((at) => {
    let inside = false;
    for (const { ring, xs } of lines)
      for (let i = 0, j = xs.length - 1; i < xs.length; j = i, i++) {
        const [ay, by] = [ring[2 * i + 1]!, ring[2 * j + 1]!];
        if (ay > y === by > y) continue;
        if (at < ((xs[j]! - xs[i]!) * (y - ay)) / (by - ay) + xs[i]!) inside = !inside;
      }
    return inside;
  });
}

/** What a map shows, to be asked of thing after thing. */
class Window {
  readonly #plane: MapPlane | null;
  readonly #aspect: number;
  readonly #bounds: DegreeBox;
  /** Places on the map, in its corners and between them. */
  readonly #looks: Position[] = [];
  readonly #known = new Map<number, boolean>();

  constructor(view: MapWindow, aspect: number) {
    this.#aspect = aspect;
    this.#plane = planeOf({ view, box: { x: 0, y: 0, w: 1, h: aspect } });
    this.#bounds = boundsOf(view, aspect);
    for (const x of [0.01, 0.25, 0.5, 0.75, 0.99])
      for (const y of [0.01, 0.25, 0.5, 0.75, 0.99]) {
        const place = this.#plane?.toGeo({ x, y: y * aspect });
        if (place) this.#looks.push([place[0], place[1]]);
      }
  }

  shows({ id, thing, boxes }: Known): boolean {
    let shows = this.#known.get(id);
    if (shows === undefined) {
      const isNear = boxes.some((box) => meet(box, this.#bounds));
      this.#known.set(id, (shows = isNear && this.#look(thing)));
    }
    return shows;
  }

  #look({ polygons, lines, points }: Thing): boolean {
    if (points.some(([x, y]) => this.#isSeen(x, y))) return true;
    if (lines.some((line) => this.#passes(line, false))) return true;
    return polygons.some(
      (rings) =>
        rings.some((ring) => this.#passes(ring, true)) ||
        // All of the map is inside it.
        this.#looks.some((place) => isInside(rings, place)),
    );
  }

  #isSeen(x: number, y: number): boolean {
    const at = this.#plane?.toMap(placeAt(x, y));
    return at != null && at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= this.#aspect;
  }

  /** Whether some of a line is on the map: one of its places, or of those between two that are far apart. */
  #passes(line: Line, isRing: boolean): boolean {
    for (let i = 0; i < line.length; i += 2)
      if (this.#isSeen(line[i]!, line[i + 1]!)) return true;
    return linesOnGlobe([line]).some((places) => {
      const count = line.length / 2 + (isRing ? 1 : 0);
      return places.length > count && places.some(([x, y]) => this.#isSeen(x, y));
    });
  }
}

export class MapFile {
  readonly #contents: Contents;
  readonly #things: readonly Known[];
  readonly #years: ReturnType<typeof yearsIn>;
  /** The numbers of those that are others put together, by the year. */
  readonly #wholes = new Map<number | null, ReadonlySet<number>>();
  #window: { readonly key: string; readonly window: Window } | null = null;

  constructor(bytes: Uint8Array, progress: (fraction: number) => void = () => {}) {
    const contents = readMapFile(bytes, progress);
    this.#contents = contents;
    const system = otherSystem(contents.about);
    if (system !== null) throw new FileError("coordinates", system);
    const there = contents.things.filter(
      ({ polygons, lines, points }) =>
        [...polygons.flat(), ...lines].every(isLineOnEarth) &&
        points.every(([x, y]) => isOnEarth(x, y)),
    );
    if (there.length === 0) throw new FileError("coordinates");
    contents.nowhere += contents.things.length - there.length;
    this.#things = there.map((thing, id) => ({ id, thing, boxes: boxesOf(thing) }));
    this.#years = yearsIn(there);
  }

  /** What can be chosen; `language` is the one names are looked for in. */
  facts(language: string): FileFacts {
    const { about, nowhere, isCut, layer = null } = this.#contents;
    return {
      years: this.#years?.years ?? null,
      names: nameFields(
        this.#things.map(({ thing }) => thing),
        language,
      ),
      credit: creditOf(about),
      nowhere,
      isCut,
      layer,
    };
  }

  /** The things there were in a year. */
  #inYear(year: number | null): readonly Known[] {
    const fields = this.#years?.fields;
    return fields === undefined || year === null
      ? this.#things
      : this.#things.filter(({ thing }) => isInYear(thing, fields, year));
  }

  /** The numbers of the areas of a year that are others put together. */
  #wholesOf(year: number | null): ReadonlySet<number> {
    let wholes = this.#wholes.get(year);
    if (wholes === undefined) {
      const there = this.#inYear(year).filter(({ thing }) => thing.polygons.length > 0);
      // Of two that are the same, the first is the whole: the one in parentheses.
      const [field] = nameFields(
        there.map(({ thing }) => thing),
        "",
      );
      const isAside = ({ thing }: Known): number =>
        Number(
          field !== undefined && /^\(/.test(wordsOf(thing.properties, field.key) ?? ""),
        );
      there.sort((a, b) => isAside(b) - isAside(a));
      // Of more than can come, the user has to choose first: it would take long.
      const found =
        there.length > MOST ? [] : [...wholesIn(there.map(({ thing }) => thing))];
      wholes = new Set(found.map((i) => there[i]!.id));
      this.#wholes.set(year, wholes);
    }
    return wholes;
  }

  /** The things of a choice, but for whether there are too many. */
  #chosen({ year, window, without, wholes }: FileChoice): Known[] {
    const parted = wholes ? null : this.#wholesOf(year);
    const taken = new Set(without);
    let seen: Window | null = null;
    if (window !== null) {
      const key = JSON.stringify(window);
      if (this.#window?.key !== key)
        this.#window = { key, window: new Window(window.view, window.aspect) };
      seen = this.#window.window;
    }
    return this.#inYear(year).filter(
      (known) =>
        !taken.has(known.id) &&
        parted?.has(known.id) !== true &&
        (seen === null || seen.shows(known)),
    );
  }

  #nameOf({ thing: { properties } }: Known, { name }: FileChoice): string {
    return name === null ? "" : (wordsOf(properties, name) ?? "").slice(0, LONGEST);
  }

  /** How much a choice gives, and what. */
  count(choice: FileChoice): Counted {
    const things = this.#chosen(choice);
    let [areas, lines, places] = [0, 0, 0];
    for (const { thing } of things) {
      if (thing.polygons.length > 0) areas++;
      if (thing.lines.length > 0) lines++;
      places += thing.points.length;
    }
    // With what the user has taken out, so that it can be taken in again.
    const all =
      choice.without.length === 0 ? things : this.#chosen({ ...choice, without: [] });
    const order = new Intl.Collator(choice.language);
    const list =
      all.length > MOST
        ? null
        : all
            .map((known): Listed => {
              const { polygons, lines: runs } = known.thing;
              return {
                id: known.id,
                name: this.#nameOf(known, choice),
                kind: polygons.length > 0 ? "area" : runs.length > 0 ? "line" : "place",
              };
            })
            .sort((a, b) => order.compare(a.name, b.name));
    return { areas, lines, places, list, wholes: this.#wholesOf(choice.year).size };
  }

  make(choice: FileChoice): MadeOfFile {
    const things = this.#chosen(choice);
    const lines: { name: string; runs: Position[][]; size: number }[] = [];
    const places: { name: string; at: Position }[] = [];
    let undrawn = 0;
    let areas = things.flatMap((known) => {
      const { polygons, lines: runs, points } = known.thing;
      const name = this.#nameOf(known, choice);
      const drawn = linesOnGlobe(runs);
      if (drawn.length > 0) lines.push({ name, runs: drawn, size: lengthOf(runs) });
      else if (runs.length > 0) undrawn++;
      for (const [x, y] of points) places.push({ name, at: placeAt(x, y) });
      if (polygons.length === 0) return [];
      const area = areaOnGlobe(polygons);
      if (area === null) undrawn++;
      return area === null ? [] : [{ name, known, ...area }];
    });
    areas.sort((a, b) => b.size - a.size);
    // The largest areas, then the longest lines, then the first places.
    const count = areas.length + lines.length + places.length;
    if (count > MOST) {
      areas = areas.slice(0, MOST);
      lines.sort((a, b) => b.size - a.size);
      lines.length = Math.min(lines.length, MOST - areas.length);
      places.length = Math.min(places.length, MOST - areas.length - lines.length);
    }
    const thinner = together(
      areas.map(({ rings }) => rings),
      LIMITS,
    );
    const roads = thinnedLines(
      lines.map(({ runs }) => runs),
      LIMITS,
    );
    const boxes = areas.map(({ known }) => around(known.boxes));
    const tints = tinted(thinner.beside, (a, b) => meet(boxes[a]!, boxes[b]!), TINTS);
    return {
      areas: areas.flatMap(({ name }, i) => {
        const rings = thinner.areas[i]!;
        return rings.length === 0 ? [] : [{ name, rings, tint: tints[i]! }];
      }),
      lines: lines.map(({ name }, i) => ({ name, runs: roads.lines[i]! })),
      places,
      look: lookAt(around(things.flatMap(({ boxes: all }) => all)), ASPECT),
      off: Math.max(thinner.off, roads.off),
      undrawn,
      tooMany: Math.max(0, count - MOST),
    };
  }
}
