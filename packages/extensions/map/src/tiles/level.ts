// SPDX-License-Identifier: GPL-3.0-or-later

// How fine the heights of a view have to be, and when fetched ones are worth having.

import type { MapWindow } from "../model.ts";
import { RELIEF_PIXELS, pixelsAcross } from "../topography.ts";

/**
 * Pixels of the relief to a cell of the fetched heights, at the most: with two the
 * picture was a little soft (looked at, a valley 40 km wide), and with fewer than
 * one and a half four times as much is fetched for what is hardly seen.
 */
const PIXELS_PER_CELL = 1.5;
/** A cell of the program's own fine heights, in degrees. */
const OWN_CELL = 1 / 60;
/** Fetched heights are worth it when their cells are this many times smaller than those. */
const WORTH = 1.5;
const DEGREES = 180 / Math.PI;
const EARTH_KM = 6371;

/** How long a cell of the heights may be at the most for a view, in degrees. */
export function cellWanted(view: Pick<MapWindow, "width">, aspect: number): number {
  const pixels = pixelsAcross(Infinity, aspect, RELIEF_PIXELS);
  return (view.width * DEGREES * PIXELS_PER_CELL) / pixels;
}

/** Whether cells this long would show more than the program's own heights do. */
export const isWorth = (cell: number): boolean => cell <= OWN_CELL / WORTH;

/** About how many kilometres a map this shape may be wide for fetched heights to be seen. */
export const mostKilometres = (aspect: number): number =>
  Number(
    ((OWN_CELL / WORTH / cellWanted({ width: 1 }, aspect)) * EARTH_KM).toPrecision(1),
  );
