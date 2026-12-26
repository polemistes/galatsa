// SPDX-License-Identifier: GPL-3.0-or-later

// Which of Natural Earth's river lines are the same river. The main file numbers its
// rivers but gives one river another number where its name changes at a border, and the
// files with more rivers for Europe, North America and Australia have a lasting number
// per line. Lines with the same name that touch are one river here.
//
// Only rivers with a name have an id. It is made of the lowest number among the lines
// of the river in the main file, or else of the lowest lasting number.

import { Points } from "./grid.ts";
import { type Feature, lines, number, text } from "./natural-earth.ts";

/** Numbers that the main file has given to more than one river: the name decides. */
const SHARED_NUMBERS = new Set([0, 103, 303]);

export interface RiverSource {
  readonly feature: Feature;
  /** Whether it comes from the main file, with its own numbers. */
  readonly main: boolean;
}

export function riverIds(sources: readonly RiverSource[]): Map<Feature, string> {
  const parent = sources.map((_, index) => index);
  const find = (index: number): number => {
    let at = index;
    while (parent[at] !== at) at = parent[at]!;
    return at;
  };
  const join = (a: number, b: number): void => {
    const [low, high] = [find(a), find(b)].sort((x, y) => x - y);
    parent[high!] = low!;
  };
  const points = new Points(3);
  const byNumber = new Map<string, number>();
  const at = new Map<string, number>();
  for (const [index, { feature, main }] of sources.entries()) {
    const name = riverName(feature);
    if (name === "") continue;
    const own = number(feature, main ? "rivernum" : "ne_id");
    if (own !== undefined) {
      const key = main && !SHARED_NUMBERS.has(own) ? String(own) : `${own} ${name}`;
      const known = byNumber.get(key);
      if (known === undefined) byNumber.set(key, index);
      else join(known, index);
    }
    for (const line of lines(feature)) {
      for (const [x, y] of line) {
        const key = `${points.add(x, y)} ${name.toLocaleLowerCase("en")}`;
        const known = at.get(key);
        if (known === undefined) at.set(key, index);
        else join(known, index);
      }
    }
  }
  const members = new Map<number, number[]>();
  for (const index of sources.keys()) {
    if (riverName(sources[index]!.feature) === "") continue;
    const group = find(index);
    const list = members.get(group);
    if (list) list.push(index);
    else members.set(group, [index]);
  }
  const ids = new Map<Feature, string>();
  const used = new Set<string>();
  for (const list of members.values()) {
    const numbers = (main: boolean): number[] =>
      list
        .filter((index) => sources[index]!.main === main)
        .map((index) => number(sources[index]!.feature, main ? "rivernum" : "ne_id") ?? 0)
        .filter((value) => value > 0 && !(main && SHARED_NUMBERS.has(value)))
        .sort((a, b) => a - b);
    const name = riverName(sources[list[0]!]!.feature);
    // The few rivers that have no number to themselves are called by their name.
    const free = [...numbers(true), ...numbers(false)].find((n) => !used.has(`r:${n}`));
    const id = free === undefined ? `r:${slug(name)}` : `r:${free}`;
    if (used.has(id)) throw new Error(`Two rivers have the id ${id} (${name}).`);
    used.add(id);
    for (const index of list) ids.set(sources[index]!.feature, id);
  }
  return ids;
}

/** The name as Natural Earth has it. Its English one has lost its accented letters. */
export const riverName = (feature: Feature): string => text(feature, "name");

const slug = (name: string): string =>
  name
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLocaleLowerCase("en")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "");
