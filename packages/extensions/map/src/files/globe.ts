// SPDX-License-Identifier: GPL-3.0-or-later

// From the areas and lines of a file to rings and lines on the globe
// (docs/adr/0086-importing-map-files.md).
//
// A file has the world as a flat sheet from 180 degrees west to 180 east (RFC 7946,
// section 3.1.1): a side between two corners is straight on that sheet, not the
// shortest way on the globe; what crosses the date line is cut in two there; and
// Antarctica has a side along the bottom of it. Here the seams are taken out again, so
// that a map with its middle in the Pacific has no line through Siberia. Files differ
// in which way round they have an outline, whatever the standard says, so that is
// worked out: an outline goes with the area on its right, and a hole against it.

import { joined } from "../make/rings.ts";
import type { Position } from "../make/source.ts";
import type { Line } from "./things.ts";

const RADIANS = Math.PI / 180;
/** No side is longer than this many degrees: between two corners a map has a straight line. */
const LONGEST = 1;
/** Half of the globe, for one with a radius of 1. */
const HEMISPHERE = 2 * Math.PI;

/** Beyond this, a place is not in degrees; a file may go on past 180 to cross the date line. */
export const isOnEarth = (x: number, y: number): boolean =>
  Math.abs(y) <= 90.000001 && Math.abs(x) <= 540;

/** Whether a line has only places that can be on Earth. */
export function isLineOnEarth(line: Line): boolean {
  for (let i = 0; i < line.length; i += 2)
    if (!isOnEarth(line[i]!, line[i + 1]!)) return false;
  return true;
}

/**
 * This near a pole, in degrees, is at it. Files have the bottom of their sheet at 90
 * degrees south, or a hundred metres short of it.
 */
const AT_POLE = 0.002;

/** A place on the globe: from -180 to 180, and one and the same place at each pole. */
export function placeAt(x: number, y: number): Position {
  if (Math.abs(y) >= 90 - AT_POLE) return [0, y > 0 ? 90 : -90];
  return [x >= -180 && x <= 180 ? x : x - 360 * Math.round(x / 360), y];
}

const isSeam = ([x]: Position): boolean => Math.abs(x) === 180;
const isPole = ([, y]: Position): boolean => Math.abs(y) === 90;
const isSame = (a: Position, b: Position): boolean =>
  a[1] === b[1] && (a[0] === b[0] || (isSeam(a) && isSeam(b)));

/**
 * The places from `a` to before `b` along the straight side between them on the sheet,
 * which is `dx` long. The same ones for whoever has the side the other way.
 */
function along(ax: number, ay: number, dx: number, by: number): Position[] {
  const count = Math.ceil(Math.max(Math.abs(dx), Math.abs(by - ay)) / LONGEST - 1e-9);
  const out: Position[] = [placeAt(ax, ay)];
  if (!(count > 1)) return out;
  const isBack = dx < 0 || (dx === 0 && by < ay);
  const [x0, y0, w, h] = isBack ? [ax + dx, by, -dx, ay - by] : [ax, ay, dx, by - ay];
  for (let i = 1; i < count; i++) {
    const t = (isBack ? count - i : i) / count;
    out.push(placeAt(x0 + t * w, y0 + t * h));
  }
  return out;
}

interface Way {
  readonly places: Position[];
  /** How far round the globe it goes, to the east, in turns. */
  readonly turns: number;
  /** The area on its right, of a ring that goes round no pole; negative where the area is on its left. */
  readonly area: number;
}

/** A ring or a line as places on the globe, near enough each other. */
function wayOf(line: Line, isRing: boolean): Way {
  let n = line.length / 2;
  // The first place is there again at the end of a ring.
  while (isRing && n > 1 && line[2 * n - 2] === line[0] && line[2 * n - 1] === line[1])
    n--;
  const [x, y] = [
    (i: number) => line[2 * (i % n)]!,
    (i: number) => line[2 * (i % n) + 1]!,
  ];
  const sides = isRing ? n : n - 1;
  const steps = new Float64Array(sides);
  /** From one end of the sheet of the file to the other: all the way round, or no way at all. */
  const isFull = (i: number): boolean =>
    Math.abs(x(i + 1) - x(i)) === 360 && Math.abs(x(i)) === 180;
  let round = 0;
  let full = 0;
  for (let i = 0; i < sides; i++) {
    const dx = x(i + 1) - x(i);
    if (isFull(i)) full += dx;
    else round += steps[i] = Math.abs(dx) > 180 ? dx - 360 * Math.round(dx / 360) : dx;
  }
  // Without them, the ring is closed: they are the same place, twice. Else one is a side
  // where the ring came along the edge of the sheet to it, or goes on along that.
  const isClosed = Math.abs(round) < 180 && Math.abs(full) > 180;
  const isEdge = (i: number): boolean => Math.abs(x((i + n) % n)) === 180;
  for (let i = 0; i < sides && !isClosed; i++)
    if (isFull(i) && (isEdge(i - 1) || isEdge(i + 2)))
      round += steps[i] = x(i + 1) - x(i);
  const turns = Math.round(round / 360);
  const places: Position[] = [];
  let area = 0;
  for (let i = 0; i < sides; i++) {
    const [from, to] = [y(i), y(i + 1)];
    const side = along(x(i), from, steps[i]!, to);
    const sine = (k: number): number =>
      Math.sin((from + (k / side.length) * (to - from)) * RADIANS);
    side.forEach((place, k) => {
      area += ((steps[i]! * RADIANS) / side.length) * ((sine(k) + sine(k + 1)) / 2);
      const last = places[places.length - 1];
      if (last === undefined || !isSame(last, place)) places.push(place);
    });
  }
  const end = placeAt(x(n - 1), y(n - 1));
  if (!isRing && !(places.length > 0 && isSame(places.at(-1)!, end))) places.push(end);
  if (isRing)
    while (places.length > 1 && isSame(places[0]!, places.at(-1)!)) places.pop();
  return { places, turns, area };
}

/** The sides along the date line with every place any of the rings has there. */
function withSeamPlaces(rings: readonly Position[][]): Position[][] {
  const seam = [
    ...new Set(rings.flatMap((ring) => ring.filter(isSeam).map(([, y]) => y))),
  ].sort((a, b) => a - b);
  return rings.map((ring) =>
    ring.flatMap((place, i): Position[] => {
      const next = ring[(i + 1) % ring.length]!;
      const isAlong = [place, next].every((one) => isSeam(one) || isPole(one));
      if (!isAlong || (isPole(place) && isPole(next))) return [place];
      const [x] = isSeam(place) ? place : next;
      const [from, to] = [place[1], next[1]];
      const between = seam.filter(
        (y) => y > Math.min(from, to) && y < Math.max(from, to),
      );
      if (from > to) between.reverse();
      return [place, ...between.map((y): Position => [x, y])];
    }),
  );
}

/** How many turns round the globe a ring of places goes. */
function turnsOf(ring: readonly Position[]): number {
  let round = 0;
  ring.forEach(([x], i) => {
    const dx = ring[(i + 1) % ring.length]![0] - x;
    round += dx - 360 * Math.round(dx / 360);
  });
  return Math.round(round / 360);
}

/** A ring with what it goes round on its right, and how large that is; null where it is no area. */
function sided(
  line: Line,
): { readonly right: Position[]; readonly covers: number } | null {
  const { places, turns, area } = wayOf(line, true);
  if (places.length < 3) return null;
  if (turns === 0)
    return { right: area > 0 ? places : places.reverse(), covers: Math.abs(area) };
  // Round a pole: the one on its side of the equator. Eastwards, the south is on the right.
  const isNorth = area * turns > 0;
  return {
    right: isNorth === turns < 0 ? places : places.reverse(),
    covers: Math.abs(HEMISPHERE - Math.abs(area)),
  };
}

/** An area on the globe. */
export interface GlobeArea {
  /** Outlines with the area on the right of the way, and holes against them; the last place is not the first again. */
  readonly rings: Position[][];
  /** Its size, for a globe with a radius of 1. */
  readonly size: number;
}

/**
 * The areas of a thing as one. Null where there is nothing to draw, or more than half
 * of the globe: a ring there is round the smaller of the two areas it parts
 * (docs/adr/0084-areas-on-a-map.md).
 */
export function areaOnGlobe(polygons: readonly (readonly Line[])[]): GlobeArea | null {
  const rings: Position[][] = [];
  let size = 0;
  for (const polygon of polygons) {
    const parts = polygon
      .map(sided)
      .filter((part) => part !== null)
      .sort((a, b) => b.covers - a.covers);
    // The largest is the outline, wherever in the list it is.
    const [outline, ...holes] = parts;
    if (outline === undefined || !(outline.covers <= HEMISPHERE)) continue;
    rings.push(outline.right, ...holes.map(({ right }) => right.reverse()));
    size += holes.reduce((left, { covers }) => left - covers, outline.covers);
  }
  if (rings.length === 0) return null;
  const hasSeam = rings.some((ring) =>
    ring.some((place) => isSeam(place) || isPole(place)),
  );
  if (!hasSeam) return { rings, size: Math.max(0, size) };
  const whole = joined([withSeamPlaces(rings)]).filter(({ length }) => length > 2);
  // A band round the globe has two edges, and no single ring has it inside: it keeps its seam.
  const isBand = whole.filter((ring) => turnsOf(ring) !== 0).length > 1;
  return { rings: isBand || whole.length === 0 ? rings : whole, size: Math.max(0, size) };
}

/** A line on the globe, in one or more pieces; empty where it has no length. */
export function linesOnGlobe(lines: readonly Line[]): Position[][] {
  return lines
    .map((line) => wayOf(line, false).places)
    .filter((places) => places.length > 1);
}
