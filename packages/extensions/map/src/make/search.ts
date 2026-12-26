// SPDX-License-Identifier: GPL-3.0-or-later

// Finding a place by its name, for choosing what a map shows
// (docs/adr/0074-inserting-a-map.md): the search of @galatsa/map-data, with
// what the user is shown of each: its name in the program's language, what it
// is, and where it lies.

import {
  foldName,
  nameIn,
  searchNames,
  type MapNames,
  type NameEntry,
  type NameLanguage,
} from "@galatsa/map-data";
import type { DegreeBox } from "./project.ts";

/** What sort of place something is, by the letter its id begins with. */
const KINDS = {
  c: "country",
  d: "area",
  g: "region",
  p: "town",
  s: "province",
  m: "sea",
  l: "lake",
  r: "river",
} as const;
export type PlaceKind = (typeof KINDS)[keyof typeof KINDS];

/** A place that was found. */
export interface FoundPlace {
  readonly id: string;
  readonly name: string;
  readonly kind: PlaceKind;
  /** The name of the country a town or a province lies in. */
  readonly in?: string;
  /** What to show of the globe. */
  readonly box: DegreeBox;
}

export interface SearchRequest {
  readonly text: string;
  /** The language of the names shown; all are searched. */
  readonly language: string;
  /** How many to give at most. */
  readonly limit: number;
}

/** The order of places that have the very name that was written: as `KINDS` has them. */
const ORDER = Object.keys(KINDS).join("");

/** The places whose names fit what is written, the likeliest first. */
export function findPlaces(
  files: readonly MapNames[],
  { text, language, limit }: SearchRequest,
): FoundPlace[] {
  const query = foldName(text);
  const shown: NameLanguage = language === "nb" || language === "nn" ? language : "en";
  const entry = (id: string): NameEntry | undefined =>
    files.map((file) => file.get(id)).find((found) => found !== undefined);
  // The country Georgia before the state, the country Luxembourg before its
  // town: of those with the name itself, by what they are; the rest follow as
  // the search has them. More than asked for are looked at, for that order.
  const found = searchNames(files, text, { limit: 4 * limit });
  const same = (one: NameEntry): boolean =>
    [one.nb, one.nn, one.en].some((name) => name !== undefined && foldName(name) === query);
  const kindOf = (one: NameEntry): number => ORDER.indexOf(one.id.slice(0, 1));
  const exact = found.filter(same).sort((a, b) => kindOf(a) - kindOf(b));
  const rest = found.filter((one) => !same(one));
  const places: FoundPlace[] = [];
  const seen = new Set<string>();
  for (const one of [...exact, ...rest]) {
    const kind = KINDS[one.id.slice(0, 1) as keyof typeof KINDS] as PlaceKind | undefined;
    if (kind === undefined) continue;
    const name = nameIn(one, shown);
    const country = one.in === undefined ? undefined : entry(one.in);
    const where = country === undefined ? undefined : nameIn(country, shown);
    // The pieces of one river are several to the data and one to the user.
    const key = `${kind} ${name} ${where ?? ""} ${kind === "river" ? "" : one.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    places.push({
      id: one.id,
      name,
      kind,
      ...(where === undefined ? {} : { in: where }),
      box: one.box,
    });
    if (places.length === limit) break;
  }
  return places;
}
