// SPDX-License-Identifier: GPL-3.0-or-later

// The quick choices of what a map shows (docs/adr/0074-inserting-a-map.md):
// rectangles of the globe drawn round each part of the world for how it looks
// on a map, not after any definition of where a continent ends.

import type { DegreeBox } from "./project.ts";

export type QuickKey =
  | "world"
  | "europe"
  | "nordic"
  | "africa"
  | "asia"
  | "north-america"
  | "south-america"
  | "oceania"
  | "antarctica";

/** Null: the whole world. */
export const QUICK_LOOKS: readonly {
  readonly key: QuickKey;
  readonly box: DegreeBox | null;
}[] = [
  { key: "world", box: null },
  { key: "europe", box: [-10, 36, 40, 70] },
  // With Iceland; Greenland and Svalbard would make the rest small.
  { key: "nordic", box: [-20, 55, 30, 70.5] },
  { key: "africa", box: [-18, -35, 51, 37] },
  { key: "asia", box: [40, 0, 140, 60] },
  { key: "north-america", box: [-145, 10, -60, 70] },
  { key: "south-america", box: [-81, -55, -35, 12] },
  { key: "oceania", box: [112, -46, 180, 0] },
  { key: "antarctica", box: [-180, -90, 180, -65] },
];
