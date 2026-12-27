// SPDX-License-Identifier: GPL-3.0-or-later

// The form of the data files, shared by the script that writes them and the reader.
// docs/adr/0072-the-map-data-package.md describes it. The files are read only by the
// version of the program they come with, so the form can be changed with the reader.
//
//   bytes 0-3   "GMD1"
//   the rest    raw deflate of: the header's length (32 bits, little endian), the
//               header (JSON, UTF-8), and the blocks it lists, one after the other
//
// All numbers in the blocks are variable-length whole numbers: seven bits per byte, the
// lowest first, the top bit set on all but the last. Numbers that can be negative are
// folded first (0, -1, 1, -2, …).

export const MAGIC = "GMD1";

/** What the files say they were built from. Another name is a rebuild of them all. */
export const SOURCE_SET = "ne5.1.2-1";

/**
 * The names of the data sets there have been, the oldest first: Natural Earth's version,
 * and our own count of changes. A map says which it is made of. There is a new one when
 * maps get something they did not, or something else: a layer, a border, a name.
 *
 * - `-1`: land, water, roads and names, with the sets of borders.
 * - `-2`: forest, relief and height colours too.
 * - `-3`: some thousand names put right, and towns that were in the wrong place.
 */
export const DATA_SETS = ["ne5.1.2-1", "ne5.1.2-2", "ne5.1.2-3"] as const;
/** The one that maps are made of now. */
export const DATA_SET = DATA_SETS[DATA_SETS.length - 1]!;

/** Whether something was made of an earlier data set than there is now. */
export const isOlderData = (data: string): boolean =>
  data !== DATA_SET && DATA_SETS.some((name) => name === data);

/** Steps round the globe in the files; the same step is used from south to north. */
export const STEPS = 10_000_000;

export type ItemKind = "area" | "line" | "point";

export interface Header {
  readonly v: 1;
  /** What it was built from. */
  readonly data: string;
  readonly layer: string;
  readonly level: string;
  /** How many items and arcs the blocks have. */
  readonly items: number;
  readonly arcs: number;
  /** Name and kind of each class an item can have. */
  readonly classes: readonly (readonly [name: string, kind: ItemKind])[];
  /** Ids of the first items. Items beyond the list have none. */
  readonly ids: readonly string[];
  /** Ids that `between` and `in` point to; when missing, `ids`. */
  readonly refs?: readonly string[];
  /** Name and length in bytes of each block, in the order they lie. */
  readonly blocks: readonly (readonly [name: BlockName, bytes: number])[];
  /** What a layer has beside its items. */
  readonly extra?: Readonly<Record<string, unknown>>;
}

/** The header of a file of names; the lists run beside `ids`. */
export interface NamesHeader {
  readonly v: 1;
  readonly data: string;
  readonly layer: "names";
  readonly level: string;
  readonly ids: readonly string[];
  /** Ids that `in` points to. */
  readonly refs: readonly string[];
  /** Empty where there is none. */
  readonly nb: readonly string[];
  /** Empty where there is none, or where it is the same as Bokmål. */
  readonly nn: readonly string[];
  readonly en: readonly string[];
  /** Other spellings, with "|" between. */
  readonly also: readonly string[];
  /** `rank`, `in`, `population` and `box` (four numbers), one per id. */
  readonly blocks: readonly (readonly [name: BlockName, bytes: number])[];
}

/**
 * - `class`: per item, its place in `classes`
 * - `rank`: per item, ten times its rank
 * - `box`: per item that is not a point, west and south (folded, from the item before),
 *   width and height
 * - `shape`: per item. A point: x and y, folded, from the point before. A line: the
 *   number of arcs, then the arcs. An area: the number of polygons, for each the number
 *   of rings, for each the number of arcs, then the arcs. An arc is its number folded
 *   from the number before it in the item, times two, plus one when it runs backwards
 * - `between`: per item of kind line, two places in `refs` plus one; 0 is no area
 * - `in`: per item, a place in `refs` plus one; 0 is none
 * - `population`: per item
 * - `tint`: per item of kind area
 * - `lengths`: per arc, its bytes in `points`
 * - `points`: per arc, x and y of the first point, then the steps to each next point;
 *   all folded
 * - `heights`: the only block of a file of heights (heights.ts), whose header also has
 *   `west`, `south`, `east` and `north` in degrees, `perDegree` and `step`. Per cell,
 *   row by row from the north-west, the difference from what is expected, folded
 */
export type BlockName =
  | "class"
  | "rank"
  | "box"
  | "shape"
  | "between"
  | "in"
  | "population"
  | "tint"
  | "lengths"
  | "points"
  | "heights";

export const fold = (value: number): number => (value < 0 ? -2 * value - 1 : 2 * value);
export const unfold = (value: number): number =>
  value % 2 === 0 ? value / 2 : -(value + 1) / 2;

/** A longitude in steps as the same longitude in [-STEPS / 2, STEPS / 2). */
export function wrapSteps(x: number): number {
  const half = STEPS / 2;
  if (x >= -half && x < half) return x;
  return ((((x + half) % STEPS) + STEPS) % STEPS) - half;
}
