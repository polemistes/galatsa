// SPDX-License-Identifier: GPL-3.0-or-later

// Coordinates as people write them (docs/adr/0082-places-and-pins.md): "60.39, 5.32",
// "60,39 5,32", "60°23′34″N 5°19′12″Ø". The latitude first, unless letters say
// otherwise.

import type { Geo } from "./pin.ts";

/** A number of degrees, with minutes and seconds, and a letter before or after. */
const PART =
  /([NSEWØOV])?\s*(-?\d+(?:\.\d+)?)\s*°?\s*(?:(\d+(?:\.\d+)?)\s*['′’]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:["″”]|'')\s*)?([NSEWØOV](?![\p{Letter}\d]))?/giu;

/** East and west in English and Norwegian. */
const DIRECTIONS: { readonly [letter: string]: readonly [axis: 0 | 1, sign: 1 | -1] } = {
  N: [1, 1],
  S: [1, -1],
  E: [0, 1],
  Ø: [0, 1],
  O: [0, 1],
  W: [0, -1],
  V: [0, -1],
};

/** The place some text gives the coordinates of; null for text that does not. */
export function readCoordinates(text: string): Geo | null {
  // A comma is a decimal one, or what stands between two numbers.
  const decimal = /\d\.\d/.test(text) ? text : text.replace(/(?<=\d),(?=\d)/g, ".");
  const plain = decimal.replace(/[,;]/g, " ");
  const parts = [...plain.matchAll(PART)];
  if (parts.length !== 2) return null;
  // Nothing else is written.
  const rest = parts.reduce((left, [part]) => left.replace(part, " "), plain);
  if (rest.trim() !== "") return null;
  const found: [number | null, number | null] = [null, null];
  const read = parts.map(([, before, degrees, minutes, seconds, after]) => {
    if (before !== undefined && after !== undefined) return null;
    const letter = (before ?? after)?.toUpperCase();
    const [m, s] = [Number(minutes ?? 0), Number(seconds ?? 0)];
    if (m >= 60 || s >= 60) return null;
    const sign = degrees!.startsWith("-") ? -1 : 1;
    const value = sign * (Math.abs(Number(degrees)) + m / 60 + s / 3600);
    return { value, direction: letter === undefined ? undefined : DIRECTIONS[letter]! };
  });
  for (const [i, one] of read.entries()) {
    if (one === null) return null;
    const [axis, sign] = one.direction ?? [i === 0 ? 1 : 0, 1];
    if (found[axis] !== null) return null;
    found[axis] = one.value * sign;
  }
  const [longitude, latitude] = found;
  if (longitude === null || latitude === null) return null;
  return Math.abs(longitude) <= 180 && Math.abs(latitude) <= 90
    ? [longitude, latitude]
    : null;
}
