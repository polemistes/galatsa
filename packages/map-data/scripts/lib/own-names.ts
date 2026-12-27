// SPDX-License-Identifier: GPL-3.0-or-later

// Our own list of names (sources/own-names.tsv): where Wikidata has none in Norwegian, or
// one that is wrong. A line gives one name in one language, what a map would have said
// without it, and where the name is taken from. When Wikidata or Natural Earth change so
// that a line no longer replaces what it was written for, the build stops and says which:
// somebody has to look whether it is still needed. A line whose name is the same as what
// it stands instead of changes nothing: the name was looked at and is as it should be.

import { type Names, namesOf, type OwnName } from "./names.ts";
import type { Feature } from "./natural-earth.ts";
import type { Labels } from "./wikidata.ts";

/** The languages of the list: those a map has names in without another file. */
export const OWN_LANGUAGES = ["nb", "nn", "en"] as const;
export type OwnLanguage = (typeof OWN_LANGUAGES)[number];

export interface OwnNameLine {
  readonly id: string;
  readonly language: OwnLanguage;
  readonly name: string;
  /** What a map in this language would say without the line. */
  readonly instead: string;
  readonly source: string;
}

export function parseOwnNames(text: string): OwnNameLine[] {
  const lines: OwnNameLine[] = [];
  const seen = new Set<string>();
  for (const line of text.split("\n")) {
    if (line === "" || line.startsWith("#")) continue;
    const [id = "", language = "", name = "", instead = "", source = "", ...rest] =
      line.split("\t");
    const known = OWN_LANGUAGES.find((one) => one === language);
    if (!known || !id || !name || !instead || !source || rest.length > 0)
      throw new Error(`own-names.tsv has a line that cannot be read: ${line}`);
    if (seen.has(`${id} ${language}`))
      throw new Error(`own-names.tsv has ${id} twice in ${language}.`);
    seen.add(`${id} ${language}`);
    lines.push({ id, language: known, name, instead, source });
  }
  return lines;
}

/** The lines by id, as namesOf() takes them. */
export function ownNamesById(lines: readonly OwnNameLine[]): Map<string, OwnName> {
  const byId = new Map<string, OwnName>();
  for (const { id, language, name } of lines)
    byId.set(id, { ...byId.get(id), id, [language]: name });
  return byId;
}

/** What a map says in a language, as nameIn() in src/names.ts has it. */
const shown = (names: Names, language: OwnLanguage): string =>
  language === "en"
    ? names.en
    : ((language === "nn" ? names.nn : undefined) ?? names.nb ?? names.nn ?? names.en);

/** What is wrong with the lines of one thing, seen from what the sources say now. */
export function checkOwnNames(
  lines: readonly OwnNameLine[],
  feature: Feature,
  labels: Labels | undefined,
  isOther: boolean,
): string[] {
  const own = (left: readonly OwnNameLine[]): OwnName | undefined =>
    ownNamesById(left).get(lines[0]!.id);
  return lines.flatMap(({ id, language, name, instead }) => {
    // Nynorsk without a name of its own takes ours in Bokmål, never the other way.
    const others = lines.filter((line) => language === "nn" && line.language === "nb");
    const now = shown(namesOf(feature, labels, own(others), isOther), language);
    if (now === instead) return [];
    return now === name
      ? [`${id} ${language}: it is ${name} without the line too.`]
      : [`${id} ${language}: ${name} was instead of ${instead}, but now it is ${now}.`];
  });
}
