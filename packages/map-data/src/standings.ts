// SPDX-License-Identifier: GPL-3.0-or-later

// What the areas that are not simply states can be shown as: disputed areas, and
// territories that belong to a state far away. Who recognizes what is not agreed on, so
// there are sets of borders: the ones the United Nations go by, and those of the EU and
// of single states. A set says how that party itself has the areas, not who is right. A
// map says which set it follows, and the user can choose something else for one area.

import type { DegreeBox, MapItem, MapLayer } from "./layer.ts";
import { isRecord, isTexts } from "./unpack.ts";

/**
 * How an area is shown, as it is saved in a map: with its dispute marked, as an area of
 * its own, or as part of a country (`"of:c:UKR"`).
 */
export type Placing = "marked" | "own" | `of:${string}`;

/** The set every other one is compared with, and that a new map follows. */
export const DEFAULT_RECOGNITION = "un";

/** A set of borders, after who recognizes them. */
export interface Recognition {
  /** `"un"`, `"eu"`, or the id of a country: `"c:NOR"`. Saved in maps. */
  readonly id: string;
  readonly names: { readonly nb: string; readonly nn: string; readonly en: string };
}

export interface Standing {
  /**
   * How each set of borders has it, by the set's id. `"marked"` is where those the set
   * is of leave it open. Always there for `"un"`. Where a set has no value, no source was
   * found for how that party has the area, and it is shown as `"un"` has it; one that is
   * known to agree with `"un"` has the same value.
   */
  readonly placements: Readonly<Record<string, Placing>>;
  /**
   * The countries that hold it, wholly or in part; `"self"` for a government of its own
   * that is not a state everywhere. For a territory, the state it belongs to. Empty when
   * nobody does.
   */
  readonly controlledBy: readonly string[];
  /** The countries that claim it, with the one that holds it when that does. */
  readonly claimedBy: readonly string[];
  /**
   * The country it is when it stands alone, when there is one with an id: Gaza and the
   * West Bank are both `c:PSE`. Without it, the area is a country by itself.
   */
  readonly country?: string;
}

export interface Standings {
  /** The sets of borders there are, the default one first. */
  readonly recognitions: readonly Recognition[];
  /** Every area that has a standing, by id. All others are simply themselves. */
  readonly areas: Readonly<Record<string, Standing>>;
  /**
   * Areas of an earlier edition that have been divided, and what they are now. What a
   * user chose for the old one holds for each of the new.
   */
  readonly replaced: Readonly<Record<string, readonly string[]>>;
}

/** The standings in a layer of land. What is damaged is left out. */
export function standings(land: MapLayer): Standings {
  const extra = land.extra["standings"];
  const { recognitions, areas, replaced } = isRecord(extra) ? extra : {};
  return {
    recognitions: Array.isArray(recognitions) ? recognitions.filter(isRecognition) : [],
    areas: Object.fromEntries(
      Object.entries(isRecord(areas) ? areas : {}).flatMap(([id, value]) => {
        const standing = readStanding(value);
        return standing ? [[id, standing]] : [];
      }),
    ),
    replaced: Object.fromEntries(
      Object.entries(isRecord(replaced) ? replaced : {}).flatMap(([id, value]) =>
        isTexts(value) ? [[id, value]] : [],
      ),
    ),
  };
}

function readStanding(value: unknown): Standing | undefined {
  if (!isRecord(value) || !isRecord(value["placements"])) return undefined;
  const { controlledBy, claimedBy, country } = value;
  if (!isTexts(controlledBy) || !isTexts(claimedBy)) return undefined;
  const placements = Object.fromEntries(
    Object.entries(value["placements"]).filter((entry): entry is [string, Placing] =>
      isPlacing(entry[1]),
    ),
  );
  if (!Object.hasOwn(placements, DEFAULT_RECOGNITION)) return undefined;
  return {
    placements,
    controlledBy,
    claimedBy,
    ...(typeof country === "string" ? { country } : {}),
  };
}

export const isPlacing = (value: unknown): value is Placing =>
  value === "marked" ||
  value === "own" ||
  (typeof value === "string" && value.startsWith("of:") && value.length > 3);

function isRecognition(value: unknown): value is Recognition {
  if (!isRecord(value) || typeof value["id"] !== "string") return false;
  const { names } = value;
  return (
    isRecord(names) && ["nb", "nn", "en"].every((key) => typeof names[key] === "string")
  );
}

/** How a set of borders has an area: its own value, or else that of `"un"`. */
export function placingOf(standing: Standing, recognition: string): Placing {
  const { placements } = standing;
  return (
    (Object.hasOwn(placements, recognition) ? placements[recognition] : undefined) ??
    placements[DEFAULT_RECOGNITION] ??
    "own"
  );
}

export interface Shown {
  /**
   * The country or the area it is shown as part of: the one that has its colour. A
   * country can have no item of its own in the layer, when all its land is disputed
   * areas (`c:PSE`); its name is in the file of names.
   */
  readonly as: string;
  /** Whether it is hatched, with a dashed border. */
  readonly marked: boolean;
}

/** What an area is shown as: by the user's own choice for it, or else by the set. */
export function shownAs(
  id: string,
  all: Standings,
  recognition: string = DEFAULT_RECOGNITION,
  choice?: Placing,
): Shown {
  const standing = Object.hasOwn(all.areas, id) ? all.areas[id] : undefined;
  const placing = choice ?? (standing ? placingOf(standing, recognition) : "own");
  if (placing === "marked") return { as: id, marked: true };
  if (placing === "own") return { as: standing?.country ?? id, marked: false };
  return { as: placing.slice(3), marked: false };
}

/** Whether the sets of borders do not all have an area the same way. */
export function isDisagreedOn(standing: Standing, all: Standings): boolean {
  return new Set(all.recognitions.map(({ id }) => placingOf(standing, id))).size > 1;
}

/** The areas in a rectangle that the sets of borders do not agree on. */
export function disagreements(land: MapLayer, all: Standings, box: DegreeBox): MapItem[] {
  return land.inside(box).filter(({ id, kind }) => {
    if (kind !== "area" || id === undefined || !Object.hasOwn(all.areas, id))
      return false;
    return isDisagreedOn(all.areas[id]!, all);
  });
}
