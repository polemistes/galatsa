// SPDX-License-Identifier: GPL-3.0-or-later

// What a map file says about what is in it, guessed from the names of its fields
// (docs/adr/0086-importing-map-files.md): which one is the name, which ones are the
// years something was so, and whom the file is to be credited to. The user sees the
// guesses and can choose another name.

import { wellFormed } from "@galatsa/core";
import { isRecord, own, type Thing } from "./things.ts";

/** A field's name without what differs between programs: "FromYear" and "from_year". */
const plain = (key: string): string =>
  key.toLowerCase().replace(/[^\p{Letter}\p{Number}:]/gu, "");

type Properties = Thing["properties"];

/** A text of a file as it can be written in a presentation: on one line, and no longer than `most`. */
export const cleaned = (text: string, most: number): string =>
  wellFormed(
    text
      .replace(/[\s\p{Cc}]+/gu, " ")
      .trim()
      .slice(0, most),
  );

/** The longest name anything gets. */
const LONGEST = 200;

/** What a field says in words; null where it says nothing. */
export function wordsOf(properties: Properties, key: string): string | null {
  const value = own(properties, key);
  if (typeof value === "number") return String(value);
  if (typeof value !== "string") return null;
  const words = cleaned(value, LONGEST);
  return words === "" ? null : words;
}

// ---------------------------------------------------------------------------
// The name
// ---------------------------------------------------------------------------

/** Names of the field a name is in, the surest first; the language of the program goes before them all. */
const NAMES = [
  "name",
  "navn",
  "title",
  "tittel",
  "label",
  "namelong",
  "admin",
  "nameen",
  "name:en",
  "countryname",
  "cntryname",
  "country",
  "land",
  "kommunenavn",
  "fylkesnavn",
  "nam",
  "name1",
  "name2",
  "name0",
  "state",
  "region",
];
/** How a language is written after "name" in files. */
const IN_LANGUAGE: Readonly<Record<string, readonly string[]>> = {
  nb: ["name:nb", "namenb", "name:no", "nameno", "navnnb"],
  en: ["name:en", "nameen"],
};

export interface NameField {
  readonly key: string;
  /** Some of what is in it. */
  readonly examples: readonly string[];
}

/** How many fields the user can choose among, and how many things are looked at to find them. */
const FIELDS = 60;
const LOOKED_AT = 5000;
const EXAMPLES = 3;
/** How long an example is shown. */
const LONG = 40;

/** The fields that can be names, the one that likely is first. */
export function nameFields(things: readonly Thing[], language: string): NameField[] {
  const found = new Map<string, { words: Set<string>; count: number }>();
  const step = Math.max(1, Math.floor(things.length / LOOKED_AT));
  for (let i = 0; i < things.length; i += step)
    for (const key of Object.keys(things[i]!.properties)) {
      const words = wordsOf(things[i]!.properties, key);
      if (words === null) continue;
      let field = found.get(key);
      if (field === undefined) {
        // A file can have a field of its own for each thing: no more than can be shown.
        if (found.size >= 10 * FIELDS) continue;
        found.set(key, (field = { words: new Set(), count: 0 }));
      }
      field.count++;
      if (field.words.size < 200) field.words.add(words.slice(0, LONG));
    }
  const wanted = [...(IN_LANGUAGE[language] ?? []), ...NAMES];
  const most = Math.max(1, ...[...found.values()].map(({ count }) => count));
  const place = (key: string): number => {
    const at = wanted.indexOf(plain(key));
    // One that most of the things do not have, as a language some are translated to, is not it.
    return at < 0 || found.get(key)!.count < most / 2 ? wanted.length : at;
  };
  /** How like a name what is in a field is: letters, seldom the same again, and there for most. */
  const likeness = (key: string): number => {
    const { words, count } = found.get(key)!;
    const lettered = [...words].filter((one) => /\p{Letter}{2}/u.test(one)).length;
    const apart = Math.min(1, words.size / Math.min(count, 200));
    return (lettered / words.size) * apart * (count / most);
  };
  return [...found.keys()]
    .map((key) => ({ key, at: place(key), like: likeness(key) }))
    .sort((a, b) => a.at - b.at || b.like - a.like)
    .slice(0, FIELDS)
    .map(({ key }) => ({
      key,
      examples: [...found.get(key)!.words].slice(0, EXAMPLES),
    }));
}

/** Whether a field is likely a name; one that is only the best there is, may be a number. */
export function isLikelyName({ key, examples }: NameField): boolean {
  return (
    NAMES.includes(plain(key)) ||
    /name|navn/i.test(key) ||
    examples.some((one) => /\p{Letter}{2}/u.test(one))
  );
}

// ---------------------------------------------------------------------------
// The years
// ---------------------------------------------------------------------------

const FROM = new Set([
  "fromyear",
  "yearfrom",
  "startyear",
  "yearstart",
  "beginyear",
  "firstyear",
  "gwsyear",
  "start",
  "startdate",
  "begin",
  "begindate",
  "from",
  "datefrom",
  "validfrom",
  "inhabitedsince",
  "since",
  "fraår",
  "fra",
]);
const TO = new Set([
  "toyear",
  "yearto",
  "endyear",
  "yearend",
  "lastyear",
  "gweyear",
  "end",
  "enddate",
  "to",
  "dateto",
  "validto",
  "validuntil",
  "inhabiteduntil",
  "until",
  "tilår",
  "til",
]);
const IN = new Set(["year", "yr", "date", "år", "aar"]);
/** What the things of a file are asked for: a year in history, not a number of something else. */
const FARTHEST = 200_000;

/** The year of a number or a date ("1914", "-500", "1914-08-01"); null for none, undefined for something else. */
export function yearOf(value: unknown): number | null | undefined {
  if (value === null || value === undefined || value === "") return null;
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string") return undefined;
  const found = /^\s*([-+]?\d{1,6})(?:-\d{1,2}.*|\.0*)?\s*$/.exec(text);
  const year = found === null ? NaN : Number(found[1]);
  return Math.abs(year) <= FARTHEST ? year : undefined;
}

/** The fields that say when each thing of a file was so. */
export interface YearFields {
  readonly from: string | null;
  readonly to: string | null;
  /** The one year each thing is for. */
  readonly in: string | null;
}

/** What years a file has things for. */
export type Years =
  | { readonly form: "span"; readonly first: number; readonly last: number }
  /** Each thing is for one year: the years there are. */
  | { readonly form: "list"; readonly years: readonly number[] };

/** How many of the things must have a year there for a field to be one of years. */
const MOST = 0.9;
/** More years than this are not a list to choose from. */
const LISTED = 1000;

export function yearsIn(
  things: readonly Thing[],
): { readonly fields: YearFields; readonly years: Years } | null {
  const [first] = things;
  if (first === undefined) return null;
  const isYears = (key: string, isOpen: boolean): boolean => {
    let count = 0;
    for (const { properties } of things) {
      const year = yearOf(own(properties, key));
      if (typeof year === "number" || (isOpen && year === null)) count++;
    }
    return count >= MOST * things.length;
  };
  const keys = Object.keys(first.properties);
  const fieldIn = (names: ReadonlySet<string>, isOpen: boolean): string | null =>
    keys.find((key) => names.has(plain(key)) && isYears(key, isOpen)) ?? null;
  const [from, to] = [fieldIn(FROM, true), fieldIn(TO, true)];
  const all = (key: string | null): number[] =>
    key === null
      ? []
      : things.flatMap(({ properties }) => yearOf(own(properties, key)) ?? []);
  if (from !== null || to !== null) {
    const [starts, ends] = [new Set(all(from)), new Set(all(to))];
    // Everything in it is for the same time: there is nothing to choose.
    if (starts.size > 1 || ends.size > 1) {
      const years = [...starts, ...ends];
      const least = years.reduce((a, b) => Math.min(a, b), Infinity);
      const most = years.reduce((a, b) => Math.max(a, b), -Infinity);
      return {
        fields: { from, to, in: null },
        years: { form: "span", first: least, last: most },
      };
    }
  }
  const one = fieldIn(IN, false);
  const years = [...new Set(all(one))].sort((a, b) => a - b);
  return years.length > 1 && years.length <= LISTED
    ? { fields: { from: null, to: null, in: one }, years: { form: "list", years } }
    : null;
}

/** Whether a thing was so in a year. */
export function isInYear(
  { properties }: Thing,
  fields: YearFields,
  year: number,
): boolean {
  const at = (key: string | null): number | null =>
    key === null ? null : (yearOf(own(properties, key)) ?? null);
  if (fields.in !== null) return at(fields.in) === year;
  const [from, to] = [at(fields.from), at(fields.to)];
  return (from === null || from <= year) && (to === null || year <= to);
}

/** The year in a file's name: "world_1914", "world_bc500"; null for none. */
export function yearInName(name: string): number | null {
  const found =
    /(?:^|[^\p{Letter}\p{Number}])(bc)?(\d{1,6})(?![\p{Letter}\p{Number}])/iu.exec(
      name.replace(/\.[^.]*$/, ""),
    );
  if (found === null) return null;
  const year = Number(found[2]);
  if (found[1] !== undefined) return -year;
  return year >= 100 && year <= 2100 ? year : null;
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

const CREDITS = [
  "attribution",
  "copyright",
  "credit",
  "credits",
  "source",
  "license",
  "licence",
];
/** The longest credit that is written on a map. */
const CREDIT = 200;

/** Whom a file says it is from, as text; empty where it does not say. */
export function creditOf(about: ReadonlyMap<string, unknown>): string {
  const metadata = about.get("metadata");
  const places = [...about, ...(isRecord(metadata) ? Object.entries(metadata) : [])];
  const found = CREDITS.flatMap((wanted) =>
    places.flatMap(([key, value]) =>
      plain(key) === wanted && typeof value === "string" ? [value] : [],
    ),
  );
  // Links and tags are taken away; what is between them is the text.
  const words = [...new Set(found)]
    .map((text) => cleaned(text.replace(/<[^<>]*>/g, ""), CREDIT))
    .filter((text) => text !== "");
  return cleaned(words.join(". "), CREDIT);
}

// ---------------------------------------------------------------------------
// The coordinate system
// ---------------------------------------------------------------------------

/**
 * Coordinate systems in degrees that differ from the globe of the maps by a metre or
 * two at the most, by their numbers in the EPSG register (https://epsg.org).
 */
const DEGREES = new Set([4326, 4979, 4258, 4937, 4269, 4674, 4283, 7844, 4490, 6668]);

/**
 * What a file calls a coordinate system that is not in degrees, by the `crs` of files
 * from before RFC 7946; null where it is, or where the file does not say.
 */
export function otherSystem(about: ReadonlyMap<string, unknown>): string | null {
  const crs = about.get("crs");
  if (!isRecord(crs)) return null;
  const properties = own(crs, "properties");
  if (!isRecord(properties)) return null;
  if (own(crs, "type") === "plane") return cleaned(String(own(properties, "name")), 80);
  const code = own(properties, "code");
  const name =
    own(properties, "name") ?? (code === undefined ? undefined : `EPSG:${String(code)}`);
  if (typeof name !== "string") return null;
  if (/CRS:?(84|83)h?$/i.test(name)) return null;
  const found =
    /EPSG:(?:[\d.]*:)?(\d+)$/i.exec(name) ?? /EPSG\/[\d.]+\/(\d+)$/i.exec(name);
  // A name of another kind: the places themselves show whether they are degrees.
  if (found === null) return null;
  return DEGREES.has(Number(found[1])) ? null : name.slice(0, 80);
}
