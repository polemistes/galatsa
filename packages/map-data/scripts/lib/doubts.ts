// SPDX-License-Identifier: GPL-3.0-or-later

// What is likely to be wrong with a name in Norwegian, for somebody to look at: a word
// of another language, a letter or an accent that is lost, something added to tell two
// places apart, a bay with the ending the users do not want. A program cannot say what
// the right name is, or whether there is one; that is looked up, and the answer goes
// into sources/own-names.tsv.

import { nameIn, type NameEntry } from "../../src/names.ts";

export const DOUBTS = ["foreign", "letters", "addition", "bukten"] as const;
export type Doubt = (typeof DOUBTS)[number];

/** Words for kinds of places in English, and in Russian as English writes it. */
const FOREIGN =
  /(?:^(?:lake|river|mount|gulf|bay|strait|cape|north|south|east|west|northern|southern|eastern|western|central|great|greater|lesser|upper|lower|middle|golfe|baie|ozero|cord\.) |[\s-](?:lakes?|rivers?|brook|creek|mountains?|mts\.|range|hills?|ridge|peaks?|sea|ocean|gulf|bay|bight|strait|sound|channel|passage|inlet|lagoon|islands?|isles?|atoll|archipelago|peninsula|cape|coast|shore|plains?|plateau|desert|basin|depression|lowlands?|highlands?|uplands?|valley|canyon|swamp|delta|reservoir|dam|glacier|town|village|county|district|province|region|municipality|governorate|station|base|national park|ozero|khrebet|protoka)$| (?:of|and|the) )/iu;
/** Signs that stand where a letter was. */
const LOST = /[?\uFFFD`_*#<>[\]{}|=]|\s\s/u;
const ADDITION =
  /\(|\)| - |^(?:byen|øya|elva|innsjøen|provinsen|kommunen|kategori:) ?|[\s-](?:by|kommune|fylke|distrikt|provins|oblast|län|guvernement|prefektur)$/iu;
/** Accents that Norwegian leaves out of names from here, as Store norske leksikon does. */
const WITHOUT_ACCENTS = new Set(
  "c:VNM c:LAO c:KHM c:GRC c:CYP c:NZL c:JPN c:KOR c:PRK c:IND c:LKA c:NPL c:EGY c:SDN c:YEM c:SAU c:IRN c:SYR c:IRQ c:LBN c:JOR c:PSE c:USA c:PRT d:taiwan".split(
    " ",
  ),
);
/**
 * Where English names are the places' own, as boxes in degrees: North America without
 * Mexico, Greenland and what is south of them; the British Isles; Australia and New
 * Zealand with the islands between and north-east of them; the south of Africa;
 * and Antarctica, where they are the ones that are used.
 */
const ENGLISH: readonly (readonly [number, number, number, number])[] = [
  [-180, 26, -56, 75],
  [-128, 60, -60, 84],
  [-11, 49.5, 2, 61],
  [110, -56, 180, -10],
  [-180, -56, -150, 5],
  [16, -35.5, 33, -22],
  [-180, -90, 180, -50],
];
const ENGLISH_IN = new Set(
  "c:USA c:CAN c:GBR c:IRL c:AUS c:NZL c:ZAF c:JAM c:TTO c:BHS c:BRB c:GRD c:LCA c:VCT c:KNA c:ATG c:DMA c:BLZ c:BMU c:NGA c:GHA c:LBR c:SLE c:GMB c:KEN c:UGA c:ZMB c:ZWE c:NAM c:BWA c:FJI c:PNG c:SLB c:PHL c:SGP c:MLT c:VIR c:VGB c:CYM c:TCA c:AIA c:MSR c:PCN c:FSM c:MHL c:PLW c:KIR c:SSD c:HKG d:essequibo".split(
    " ",
  ),
);

function hasEnglishNames({
  box: [west, south, east, north],
  in: inside,
}: NameEntry): boolean {
  if (
    inside !== undefined &&
    (ENGLISH_IN.has(inside) || inside.startsWith("d:antarctica"))
  )
    return true;
  const [x, y] = [(west + east) / 2, (south + north) / 2];
  return ENGLISH.some(([w, s, e, n]) => x >= w && x <= e && y >= s && y <= n);
}

const accents = (name: string): number =>
  [...name.normalize("NFD")].filter((sign) => /\p{Mark}/u.test(sign)).length +
  (name.match(/[ıłđħəß]/gu)?.length ?? 0);
const letters = (name: string): string =>
  name
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .replace(/[ıłđħəß]/gu, (letter) => "ildhas"["ıłđħəß".indexOf(letter)]!)
    .toLowerCase();

/** What there is to look at in the name a map shows in Bokmål or Nynorsk. */
export function doubtsOf(entry: NameEntry, language: "nb" | "nn"): Doubt[] {
  const name = nameIn(entry, language);
  const doubts: Doubt[] = [];
  if (FOREIGN.test(name) && !hasEnglishNames(entry)) doubts.push("foreign");
  const others = [entry.nb, entry.nn, entry.en, ...entry.also].filter(
    (other): other is string => other !== undefined && letters(other) === letters(name),
  );
  if (
    LOST.test(name) ||
    (!WITHOUT_ACCENTS.has(entry.in ?? "") &&
      /^[ps]:/.test(entry.id) &&
      others.some((other) => accents(other) > accents(name)))
  )
    doubts.push("letters");
  if (ADDITION.test(name)) doubts.push("addition");
  if (/bukten$/u.test(name)) doubts.push("bukten");
  return doubts;
}
