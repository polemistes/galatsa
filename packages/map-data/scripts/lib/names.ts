// SPDX-License-Identifier: GPL-3.0-or-later

// The names of everything that has an id: Bokmål, Nynorsk and English, and the other
// languages Natural Earth has. Bokmål and Nynorsk come from Wikidata, which has them
// for nearly all countries and large towns, and from our own list (sources/names.json)
// where Wikidata has none or a wrong one.

import type { Feature } from "./natural-earth.ts";
import { text } from "./natural-earth.ts";
import type { Labels } from "./wikidata.ts";

export interface Names {
  readonly nb?: string;
  /** Missing where it is not known; a map then shows Bokmål. */
  readonly nn?: string;
  readonly en: string;
  /** Other spellings to find it by. */
  readonly also: readonly string[];
  /** Natural Earth's other languages, by code. */
  readonly others: Readonly<Record<string, string>>;
}

export interface OwnName {
  readonly id: string;
  readonly nb?: string;
  readonly nn?: string;
  readonly en?: string;
  readonly source: string;
}

/** The languages Natural Earth has names in, beside English. */
export const OTHER_LANGUAGES = [
  "ar",
  "bn",
  "de",
  "el",
  "es",
  "fa",
  "fr",
  "he",
  "hi",
  "hu",
  "id",
  "it",
  "ja",
  "ko",
  "nl",
  "pl",
  "pt",
  "ru",
  "sv",
  "tr",
  "uk",
  "ur",
  "vi",
  "zh",
  "zht",
] as const;

/** Letters that Norwegian and English names are written with. */
const LATIN = /^[\p{Script=Latin}\p{Mark}\p{Number}\p{Punctuation}\p{Symbol}\s]*$/u;

/**
 * A Wikidata label as a name on a map. Some have something after the name to tell two
 * places apart ("Sinop, Tyrkia", "Rusken (innsjø)"); that is not part of the name.
 */
export function asName(label: string | undefined, whole = false): string | undefined {
  if (!label || !LATIN.test(label)) return undefined;
  let name = label.trim();
  if (!whole) name = name.replace(/\s*\([^)]*\)$/u, "").replace(/, [^,]*$/u, "");
  if (name === "") return undefined;
  return name[0]!.toLocaleUpperCase("nb") + name.slice(1);
}

/** What the label of a district or a municipality has that the town's name has not. */
const NOT_A_TOWN =
  /\b(?:district|county|town|subdistrict|sub-district|banner|municipality|township|first nation|prefecture|kommune|distrikt|fylke|kreis|barangay|and the islands)\b/iu;

/** Names in capitals ("SOMALI PENINSULA") as names are written. */
export function fromCapitals(name: string): string {
  if (name !== name.toLocaleUpperCase("en") || !/\p{Letter}{3}/u.test(name)) return name;
  return name
    .toLocaleLowerCase("en")
    .replace(
      /(^|[\s\-'’(/])(\p{Letter})/gu,
      (_, before: string, letter: string) => before + letter.toLocaleUpperCase("en"),
    )
    .replace(/\b(Of|The|And|De|Du|Do|Da|La|Des|Di)\b/gu, (word, _, at: number) =>
      at === 0 ? word : word.toLowerCase(),
    );
}

export function namesOf(
  feature: Feature,
  labels: Labels | undefined,
  own: Omit<OwnName, "source"> | undefined,
): Names {
  const natural = fromCapitals(text(feature, "name")).replace(/\s+/gu, " ");
  // Wikidata's item is sometimes the district round a town. Then its names are not the
  // town's, and Natural Earth's own name is used.
  const isDistrict = (label: string | undefined): boolean =>
    label !== undefined &&
    /populated place|capital/i.test(text(feature, "featurecla")) &&
    NOT_A_TOWN.test(label) &&
    !NOT_A_TOWN.test(natural);
  const label = (language: keyof Labels): string | undefined => {
    const found = labels?.[language];
    return isDistrict(found) ? undefined : asName(found, natural.includes(","));
  };
  const en =
    own?.en ??
    label("en") ??
    label("mul") ??
    (fromCapitals(text(feature, "name_en")) || natural);
  const nb = own?.nb ?? label("nb") ?? label("mul") ?? label("no") ?? label("nn");
  const nn = own?.nn ?? label("nn") ?? (own?.nb === undefined ? label("mul") : undefined);
  const spellings = [
    natural,
    ...["name_long", "name_alt", "namealt", "nameascii"].flatMap((key) =>
      fromCapitals(text(feature, key)).split(/[|/;]/u),
    ),
  ];
  const known = new Set([nb, nn, en].map((name) => name && plain(name)));
  const also: string[] = [];
  for (const spelling of spellings) {
    const name = spelling.trim();
    if (name === "" || !LATIN.test(name) || known.has(plain(name))) continue;
    known.add(plain(name));
    also.push(name);
  }
  const others: Record<string, string> = {};
  for (const language of OTHER_LANGUAGES) {
    const name = text(feature, `name_${language}`);
    if (name !== "" && name !== en) others[language] = name;
  }
  return {
    ...(nb === undefined ? {} : { nb }),
    // The same as Bokmål says nothing that a missing one does not.
    ...(nn === undefined || nn === nb ? {} : { nn }),
    en,
    also,
    others,
  };
}

const plain = (name: string): string =>
  name
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLocaleLowerCase("en");
