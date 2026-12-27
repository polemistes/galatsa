// SPDX-License-Identifier: GPL-3.0-or-later

// The files with names. Those of everything the two coarser levels have are in a file of
// their own, which the web edition keeps for use without a network; the names of the
// rest come with the finest level. The languages beside Norwegian and English are files
// by themselves: only a map in one of them needs them.

import { SOURCE_SET, fold, type NamesHeader } from "../../src/format.ts";
import type { Box } from "./boxes.ts";
import type { Place } from "./finding.ts";
import { compareIds } from "./ids.ts";
import { type Names, OTHER_LANGUAGES } from "./names.ts";
import { Numbers, pack } from "./write.ts";

export interface Named {
  readonly id: string;
  readonly names: Names;
  readonly rank: number;
  /** What to show when it is looked for; a town has a place instead. */
  readonly box?: Box;
  readonly at?: Place;
  /** The country or disputed area it lies in. */
  readonly in?: string;
  readonly population?: number;
}

export function namesFiles(
  all: readonly Named[],
  coarse: ReadonlySet<string>,
  areas: readonly string[],
): Map<string, Uint8Array> {
  const sorted = [...all].sort((a, b) => compareIds(a.id, b.id));
  const files = new Map<string, Uint8Array>();
  for (const level of ["50m", "10m"] as const) {
    const list = sorted.filter(({ id }) => coarse.has(id) === (level === "50m"));
    files.set(`names-${level}.gmd`, writeNames(list, level, areas));
    files.set(`languages-${level}.gmd`, writeLanguages(list, level));
  }
  return files;
}

function writeNames(
  list: readonly Named[],
  level: string,
  areas: readonly string[],
): Uint8Array {
  const places = new Map(areas.map((id, index) => [id, index + 1]));
  const rank = new Numbers();
  const inside = new Numbers();
  const population = new Numbers();
  const box = new Numbers();
  let x = 0;
  let y = 0;
  for (const entry of list) {
    const [west, south, width, height] = entry.box ?? [...entry.at!, 0, 0];
    rank.push(Math.round(entry.rank * 10));
    inside.push(entry.in === undefined ? 0 : places.get(entry.in)!);
    population.push(Math.max(0, Math.round(entry.population ?? 0)));
    for (const value of [fold(west - x), fold(south - y), width, height]) box.push(value);
    x = west;
    y = south;
  }
  const blocks = [
    ["rank", rank],
    ["in", inside],
    ["population", population],
    ["box", box],
  ] as const;
  const header: NamesHeader = {
    v: 1,
    data: SOURCE_SET,
    layer: "names",
    level,
    ids: list.map(({ id }) => id),
    refs: areas,
    // An empty name is a missing one: shorter than null, and packs as well.
    nb: list.map(({ names }) => names.nb ?? ""),
    nn: list.map(({ names }) => names.nn ?? ""),
    en: list.map(({ names }) => names.en),
    also: list.map(({ names }) => names.also.join("|")),
    blocks: blocks.map(([name, numbers]) => [name, numbers.length] as const),
  };
  return pack(
    header,
    blocks.map(([, numbers]) => numbers.bytes()),
  );
}

function writeLanguages(list: readonly Named[], level: string): Uint8Array {
  const withNames = list.filter(({ names }) => Object.keys(names.others).length > 0);
  return pack(
    {
      v: 1,
      data: SOURCE_SET,
      layer: "languages",
      level,
      ids: withNames.map(({ id }) => id),
      blocks: [],
      languages: Object.fromEntries(
        OTHER_LANGUAGES.map((language) => [
          language,
          withNames.map(({ names }) => names.others[language] ?? ""),
        ]),
      ),
    },
    [],
  );
}
