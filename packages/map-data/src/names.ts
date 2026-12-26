// SPDX-License-Identifier: GPL-3.0-or-later

// The names of what is on the map, in Bokmål, Nynorsk and English, and a search among
// them. The names of everything the coarser levels have are in one file, those of the
// rest in another; a search takes as many of the two as there are.

import { STEPS } from "./format.ts";
import type { DegreeBox } from "./layer.ts";
import { failed, isRecord, isTexts, type Result, unpack } from "./unpack.ts";

export interface NameEntry {
  /**
   * The id of an item in a layer, but for countries whose land is disputed areas only
   * (`c:PSE`, `c:ESH`, `c:TWN`): theirs is what shownAs() gives for those areas.
   */
  readonly id: string;
  /** Undefined where no Norwegian name is known; then the English one is used. */
  readonly nb: string | undefined;
  /** Undefined where none is known, or where it is the same as in Bokmål. */
  readonly nn: string | undefined;
  readonly en: string;
  /** Other spellings it can be found by. */
  readonly also: readonly string[];
  /** The lower, the more important; on the scale of the zoom of a web map. */
  readonly rank: number;
  /** The country or disputed area a town or a province lies in. */
  readonly in: string | undefined;
  /** Of a town; 0 for everything else, and where it is not known. */
  readonly population: number;
  /**
   * What to show when somebody looks for it: for a country its main part (France
   * without the islands far away), for a town only the place.
   */
  readonly box: DegreeBox;
}

/** The languages every entry can be asked for. */
export type NameLanguage = "nb" | "nn" | "en";

/** The name in a language, or in the nearest one there is. */
export function nameIn(entry: NameEntry, language: NameLanguage): string {
  if (language === "en") return entry.en;
  return (language === "nn" ? entry.nn : undefined) ?? entry.nb ?? entry.nn ?? entry.en;
}

export class MapNames {
  readonly data: string;
  readonly entries: readonly NameEntry[];
  readonly #byId: ReadonlyMap<string, NameEntry>;
  /** Each entry's names as they are compared, made with the first search. */
  #folded: (readonly string[])[] | undefined;

  /** Use openNames(). */
  constructor(data: string, entries: readonly NameEntry[]) {
    this.data = data;
    this.entries = entries;
    this.#byId = new Map(entries.map((entry) => [entry.id, entry]));
  }

  get(id: string): NameEntry | undefined {
    return this.#byId.get(id);
  }

  /** The names of an entry without accents and capitals: the first three, the others. */
  folded(index: number): readonly string[] {
    this.#folded ??= this.entries.map((entry) =>
      [entry.nb ?? "", entry.nn ?? "", entry.en, ...entry.also].map(foldName),
    );
    return this.#folded[index] ?? [];
  }
}

export async function openNames(file: Uint8Array): Promise<Result<MapNames>> {
  const unpacked = await unpack(file);
  if (!unpacked.ok) return unpacked;
  const { header, ids, data, layer, block } = unpacked.value;
  const { nb, nn, en, also, refs } = header;
  if (layer !== "names" || !isTexts(refs)) return failed("damaged");
  if (!isTexts(nb) || !isTexts(nn) || !isTexts(en) || !isTexts(also)) {
    return failed("damaged");
  }
  if ([nb, nn, en, also].some((list) => list.length !== ids.length)) {
    return failed("damaged");
  }
  const blocks = {
    rank: block("rank"),
    in: block("in"),
    population: block("population"),
    box: block("box"),
  };
  const degrees = 360 / STEPS;
  let west = 0;
  let south = 0;
  const entries: NameEntry[] = [];
  for (const [index, id] of ids.entries()) {
    const place = blocks.in.next();
    const inside = place === 0 ? undefined : refs[place - 1];
    if (place !== 0 && inside === undefined) return failed("damaged");
    west += blocks.box.folded();
    south += blocks.box.folded();
    const east = west + blocks.box.next();
    const north = south + blocks.box.next();
    entries.push({
      id,
      nb: nb[index] || undefined,
      nn: nn[index] || undefined,
      en: en[index]!,
      also: also[index] ? also[index]!.split("|") : [],
      rank: blocks.rank.next() / 10,
      in: inside,
      population: blocks.population.next(),
      box: [west * degrees, south * degrees, east * degrees, north * degrees],
    });
  }
  if (Object.values(blocks).some((numbers) => numbers.short || numbers.more)) {
    return failed("damaged");
  }
  return { ok: true, value: new MapNames(data, entries) };
}

/** The names in the languages beside Norwegian and English. */
export class MapLanguages {
  readonly #index: ReadonlyMap<string, number>;
  readonly #names: Readonly<Record<string, readonly string[]>>;

  /** Use openLanguages(). */
  constructor(
    ids: readonly string[],
    names: Readonly<Record<string, readonly string[]>>,
  ) {
    this.#index = new Map(ids.map((id, index) => [id, index]));
    this.#names = names;
  }

  /** Natural Earth's codes: "de", "sv", "zh", and "zht" for traditional Chinese. */
  get languages(): string[] {
    return Object.keys(this.#names);
  }

  /** A name; undefined where there is none, or where it is the same as in English. */
  get(id: string, language: string): string | undefined {
    const index = this.#index.get(id);
    if (index === undefined || !Object.hasOwn(this.#names, language)) return undefined;
    return this.#names[language]![index] || undefined;
  }
}

export async function openLanguages(file: Uint8Array): Promise<Result<MapLanguages>> {
  const unpacked = await unpack(file);
  if (!unpacked.ok) return unpacked;
  const { header, ids, layer } = unpacked.value;
  const { languages } = header;
  if (layer !== "languages" || !isRecord(languages)) return failed("damaged");
  const names: Record<string, readonly string[]> = {};
  for (const [language, list] of Object.entries(languages)) {
    if (!isTexts(list) || list.length !== ids.length) return failed("damaged");
    names[language] = list;
  }
  return { ok: true, value: new MapLanguages(ids, names) };
}

// ---------------------------------------------------------------------------------------
// Search

const LETTERS: Readonly<Record<string, string>> = {
  æ: "ae",
  ø: "o",
  œ: "oe",
  ß: "ss",
  đ: "d",
  ð: "d",
  þ: "th",
  ł: "l",
  ı: "i",
  ə: "a",
};

/** A name as it is compared: without accents, capitals and signs. */
export function foldName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .replace(/[æøœßđðþłıə]/gu, (letter) => LETTERS[letter]!)
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

export interface SearchOptions {
  /** How many to give at most. */
  readonly limit?: number;
  /** Which kinds, by the letter their ids begin with: "c", "p", "m". All when missing. */
  readonly kinds?: readonly string[];
}

/**
 * What has a name that is, begins with, or has a word that begins with what is written,
 * in that order, and the most important first. Accents and capitals do not count, so
 * "sorvest" finds "Sørvest", and all three languages are searched at once.
 */
export function searchNames(
  files: readonly MapNames[],
  written: string,
  { limit = 20, kinds }: SearchOptions = {},
): NameEntry[] {
  const query = foldName(written);
  if (query === "") return [];
  const found: { entry: NameEntry; grade: number }[] = [];
  for (const file of files) {
    for (const [index, entry] of file.entries.entries()) {
      if (kinds && !kinds.includes(entry.id.slice(0, 1))) continue;
      let grade = Infinity;
      for (const [place, name] of file.folded(index).entries()) {
        const at = name.startsWith(query) ? 0 : name.indexOf(` ${query}`);
        if (at === -1) continue;
        // Another spelling counts a little less than a name on the map.
        const less = place < 3 ? 0 : 0.5;
        grade = Math.min(grade, less + (at > 0 ? 2 : name === query ? 0 : 1));
      }
      if (grade < Infinity) found.push({ entry, grade });
    }
  }
  return found
    .sort(
      (a, b) =>
        a.grade - b.grade ||
        a.entry.rank - b.entry.rank ||
        b.entry.population - a.entry.population ||
        (a.entry.id < b.entry.id ? -1 : 1),
    )
    .slice(0, limit)
    .map(({ entry }) => entry);
}
