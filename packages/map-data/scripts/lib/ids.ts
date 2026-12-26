// SPDX-License-Identifier: GPL-3.0-or-later

// The list of ids that have been given out (sources/ids.tsv). Ids are saved in the
// users' presentations (the colour of a country, a hidden name), so one that has been
// given out is never taken away, and never given to something else. A build that would
// do so stops. An id whose thing is gone from the data stays on the list as retired.

import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";

export interface KnownId {
  readonly id: string;
  /** What it is: the English name, or for a nameless lake where it is. */
  readonly name: string;
  /** Its item in Wikidata, which would find it again in another source. */
  readonly wikidata: string;
  readonly retired?: boolean;
}

const RETIRED = "retired";

export async function readIds(path: string): Promise<KnownId[]> {
  if (!existsSync(path)) return [];
  return parseIds(await readFile(path, "utf8"));
}

export function parseIds(text: string): KnownId[] {
  return text
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => {
      const [id = "", name = "", wikidata = "", state = ""] = line.split("\t");
      return { id, name, wikidata, ...(state === RETIRED ? { retired: true } : {}) };
    });
}

/** What is wrong with the ids of a build, seen from the list. */
export function checkIds(
  list: readonly KnownId[],
  built: readonly KnownId[],
  acceptNew: boolean,
): string[] {
  const problems: string[] = [];
  const known = new Map(list.map((entry) => [entry.id, entry]));
  const now = new Map<string, KnownId>();
  for (const entry of built) {
    if (now.has(entry.id)) problems.push(`${entry.id} is given out twice.`);
    now.set(entry.id, entry);
    const before = known.get(entry.id);
    if (!before) {
      if (!acceptNew) problems.push(`${entry.id} (${entry.name}) is new: --accept-ids.`);
    } else if (before.retired) {
      problems.push(`${entry.id} is retired (${before.name}) and may not be used again.`);
    } else if (before.name !== entry.name && before.wikidata !== entry.wikidata) {
      problems.push(`${entry.id} was ${before.name} and is now ${entry.name}.`);
    }
  }
  for (const entry of list) {
    if (!entry.retired && !now.has(entry.id)) {
      problems.push(`${entry.id} (${entry.name}) is gone: mark it retired in ids.tsv.`);
    }
  }
  return problems;
}

/** Writes the list: the built ids with their names now, and the retired ones. */
export async function writeIds(path: string, built: readonly KnownId[]): Promise<void> {
  const retired = (await readIds(path)).filter((entry) => entry.retired);
  const rows = [...built, ...retired]
    .sort((a, b) => compareIds(a.id, b.id))
    .map((entry) =>
      [entry.id, entry.name, entry.wikidata, entry.retired ? RETIRED : ""]
        .join("\t")
        .trimEnd(),
    );
  await writeFile(
    path,
    [
      "# Ids of the map data. They are saved in presentations: never remove or reuse one.",
      "# id\tname\twikidata\tstate",
      ...rows,
      "",
    ].join("\n"),
  );
}

export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
