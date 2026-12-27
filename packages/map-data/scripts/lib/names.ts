// SPDX-License-Identifier: GPL-3.0-or-later

// The names of everything that has an id: Bokmål, Nynorsk and English, and the other
// languages Natural Earth has. Bokmål and Nynorsk come from Wikidata, which has them
// for nearly all countries and large towns, and from our own list (own-names.ts) where
// Wikidata has none or a wrong one.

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

/** The names we give something ourselves, in the languages where we do. */
export interface OwnName {
  readonly id: string;
  readonly nb?: string;
  readonly nn?: string;
  readonly en?: string;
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

/** Letters that Norwegian and English names are written with, and signs like the ʻokina. */
const LATIN = /^[\p{Script=Latin}\p{Lm}\p{Mark}\p{Number}\p{Punctuation}\p{Symbol}\s]*$/u;

/** Where something is, after its name: "i Frankrike". */
const BESIDE = /(?<=\p{Letter}['’]?\p{Letter}?) (?:i|på|ved) \p{Lu}.*$/u;

/**
 * A Wikidata label as a name on a map. Some have something beside the name to tell two
 * places apart ("Sinop, Tyrkia", "Rusken (innsjø)", "Elva Lot"); that is not part of
 * the name.
 */
export function asName(label: string | undefined, whole = false): string | undefined {
  if (!label || !LATIN.test(label) || label.startsWith("Kategori:")) return undefined;
  let name = label.trim();
  if (!whole) {
    name = name
      .replace(/\s*\([^)]*\)$/u, "")
      .replace(/, [^,]*$/u, "")
      // In Nynorsk it is often written out: "Brest i Frankrike", "Byen Puebla".
      .replace(BESIDE, "")
      .replace(/^(?:Byen|Elva|Innsjøen|Øya|Øygruppa|Pulau) (?=\p{Lu})/u, "")
      // The word for a town in Japanese and Korean.
      .replace(/(?<=\p{Ll})-(?:shi|si)$/u, "");
  }
  if (name === "") return undefined;
  return name[0]!.toLocaleUpperCase("nb") + name.slice(1);
}

/** What kind of province something is, before and after its name. */
const KIND_BEFORE =
  /^(?:Delstaten|Departementet|Distriktet|Emiratet|Forbundslandet|Fylket|Guvernementet|Provinsen|Prefekturet|Regionen|Den autonome republikken|Republikken|Periferien|City of|Municipality of|(?:London|Metropolitan|Royal) Borough of) (?=\p{L})/u;
const KIND_AFTER =
  /(?:[ -](?:departementet|distriktet|fylket|guvernementet|prefekturet|provinsen|regionen|staten|voivodskapet)| (?:\p{Ll}*kommune|departement|department|distrikt|district|fylke?|comarca|county|governorate|grevskapsdistrikt|guvernement|kanton|kraj|len|län|maakond|municipality|novads|oblast|okres|okrug|parish|prefektur|province|provins|quarter|region|sone|state|voblast(?:s|ć)|voblasć|voivodskap))$/iu;
/** What is no name without the word for the kind: "Sør", "Schlesiske", "Den jødiske autonome". */
const NOT_ALONE =
  /^(?:(?:Nord|Sør|Øst|Aust|Vest|Sentral)(?:re|lige?|lege)?|(?:De[nti]|De) .*)$|(?:ske|skij|[sc]kaja|autonome|metropol)$/u;

/**
 * The name of a province without the word for what kind it is: "Lima" of "Lima provins"
 * and "Provinsen Lima". Labels have it or not as it happened, and on a map all of them
 * are provinces. `natural` is what Natural Earth calls it.
 */
export function ofProvince(name: string, natural: string): string {
  // Where the word is a part of the name: "Free State", "The Quarter".
  if (name === natural) return name;
  const alone = name.replace(KIND_BEFORE, "").replace(KIND_AFTER, "");
  if (alone === "" || NOT_ALONE.test(alone)) return name;
  // Swedish counties: "Hallands län".
  return alone === `${natural}s` ? natural : alone;
}

/**
 * A name in Bokmål with the endings of Nynorsk: "Batuøyene" is Batuøyane, and
 * "Mitumbafjellene" Mitumbafjella. Undefined where the two are the same, and where
 * more than the ending is another.
 */
function inNynorsk(name: string | undefined): string | undefined {
  if (name === undefined || name.includes(" ")) return undefined;
  const written = name.replace(/(?<=øy)ene$/u, "ane").replace(/(?<=fjell)ene$/u, "a");
  return written === name ? undefined : written;
}

/** What the label of a district or a municipality has that the town's name has not. */
const NOT_A_TOWN =
  /\b(?:district|county|town|village|borough|campament|subdistrict|sub-district|banner|encampment|governorate|municipality|territory|township|first nation|prefecture|kommune|distrikt|fylke|kreis|barangay|and the islands)\b/iu;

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

/**
 * The names of a thing. Natural Earth's own names in other languages come from the
 * Wikidata item it points to; when that is the item of something else (`isOther`), they
 * are the names of something else too, and only the plain name is used.
 */
export function namesOf(
  feature: Feature,
  labels: Labels | undefined,
  own: OwnName | undefined,
  isOther = false,
): Names {
  const whole = fromCapitals(text(feature, "name")).replace(/\s+/gu, " ");
  const natural = whole.replace(/\s*\([^)]*\)$/u, "");
  // Wikidata's item is sometimes the district round a town. Then its names are not the
  // town's, and Natural Earth's own name is used.
  const isDistrict = (label: string | undefined): boolean =>
    label !== undefined &&
    /populated place|capital/i.test(text(feature, "featurecla")) &&
    NOT_A_TOWN.test(label) &&
    !NOT_A_TOWN.test(natural);
  // "Mo i Rana" is the whole name, and Natural Earth has it so.
  const isWhole = natural.includes(",") || BESIDE.test(natural);
  const isProvince = text(feature, "adm1_code") !== "";
  const label = (language: keyof Labels): string | undefined => {
    const found = labels?.[language];
    if (isDistrict(found)) return undefined;
    const name = asName(found, isWhole);
    return name !== undefined && isProvince && language !== "en"
      ? ofProvince(name, natural)
      : name;
  };
  const given = isOther
    ? ""
    : fromCapitals(text(feature, "name_en")).replace(/\s+/gu, " ");
  // The English names of many rivers have lost their accented letters ("Gta lv").
  const isBroken = given === natural.replace(/[^ -~]/gu, "") && given !== natural;
  const en =
    own?.en ??
    label("en") ??
    label("mul") ??
    (isBroken || given === "" ? natural : given);
  // "Khulna District" without a name in Norwegian is Khulna, like the others.
  const kindless = isProvince ? ofProvince(en, natural) : en;
  const nb =
    own?.nb ??
    label("nb") ??
    label("mul") ??
    label("no") ??
    label("nn") ??
    (kindless === en ? undefined : kindless);
  const nn =
    own?.nn ??
    label("nn") ??
    (own?.nb === undefined ? label("mul") : undefined) ??
    inNynorsk(nb);
  const spellings = [
    whole,
    // People still write the name that ours stands instead of: "Biscayabukten".
    (own?.nb === undefined || isProvince ? undefined : label("nb")) ?? "",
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
  for (const language of isOther ? [] : OTHER_LANGUAGES) {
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
