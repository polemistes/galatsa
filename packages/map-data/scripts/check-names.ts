// SPDX-License-Identifier: GPL-3.0-or-later

// Lists the names in Norwegian that are likely to be wrong, for somebody to look up:
//
//   node scripts/check-names.ts            every name in data/
//   node scripts/check-names.ts --places   the towns that are far from where Wikidata has them
//   node scripts/check-names.ts m g        only the kinds whose ids begin so (seas, regions)
//
// What is wrong goes into sources/own-names.tsv and sources/fixes.json. A name with a
// line of its own in the list has been looked up, and is not named here again; those that
// are named have not been, or have no name in Norwegian that anybody has found. What the
// signs of a wrong name are, is in lib/doubts.ts.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { nameIn, type NameEntry, openNames } from "../src/names.ts";
import { type Doubt, doubtsOf } from "./lib/doubts.ts";
import { USER_AGENT } from "./lib/download.ts";
import { readIds } from "./lib/ids.ts";
import { parseOwnNames } from "./lib/own-names.ts";

const root = join(import.meta.dirname, "..");
const words = process.argv.slice(2);
const kinds = words.filter((word) => !word.startsWith("--"));

const entries: NameEntry[] = [];
for (const level of ["50m", "10m"]) {
  const names = await openNames(await readFile(join(root, "data", `names-${level}.gmd`)));
  if (!names.ok) throw new Error(`names-${level}.gmd: ${names.problem}`);
  entries.push(...names.value.entries);
}
const asked = entries.filter(
  ({ id }) => kinds.length === 0 || kinds.includes(id.slice(0, 1)),
);

if (words.includes("--places")) await listFarPlaces(asked);
else {
  const own = parseOwnNames(
    await readFile(join(root, "sources", "own-names.tsv"), "utf8"),
  );
  const lookedUp = new Set(own.map(({ id, language }) => `${id} ${language}`));
  const found = new Map<Doubt, string[]>();
  for (const entry of asked)
    for (const language of ["nb", "nn"] as const) {
      // Nynorsk without a name of its own shows the one in Bokmål.
      if (language === "nn" && entry.nn === undefined) continue;
      if (lookedUp.has(`${entry.id} ${language}`)) continue;
      for (const doubt of doubtsOf(entry, language))
        found.set(doubt, [
          ...(found.get(doubt) ?? []),
          `${entry.id}\t${language}\t${nameIn(entry, language)}`,
        ]);
    }
  for (const [doubt, lines] of found)
    console.log(`${doubt}: ${lines.length}\n${lines.join("\n")}\n`);
  if (found.size === 0) console.log("Nothing to look at.");
}

/** Towns more than fifteen kilometres from where Wikidata has them, the farthest first. */
async function listFarPlaces(all: readonly NameEntry[]): Promise<void> {
  const items = new Map(
    (await readIds(join(root, "sources", "ids.tsv"))).map((one) => [
      one.id,
      one.wikidata,
    ]),
  );
  const towns = all.filter(({ id }) => id.startsWith("p:") && items.get(id));
  const lines: { readonly far: number; readonly line: string }[] = [];
  for (let start = 0; start < towns.length; start += 400) {
    const part = towns.slice(start, start + 400);
    const places = await placesOf(part.map(({ id }) => items.get(id)!));
    for (const { id, en, box } of part) {
      const [x, y] = box;
      const far = (places.get(items.get(id)!) ?? []).map((at) => kilometres([x, y], at));
      if (far.length === 0 || Math.min(...far) < 15) continue;
      const least = Math.round(Math.min(...far));
      lines.push({ far: least, line: `${least} km\t${id}\t${en}\t${items.get(id)}` });
    }
    await new Promise((done) => setTimeout(done, 3000));
  }
  lines.sort((a, b) => b.far - a.far);
  console.log(lines.map(({ line }) => line).join("\n"));
}

/** Where Wikidata has things; some are in more than one place. */
async function placesOf(
  ids: readonly string[],
): Promise<Map<string, [number, number][]>> {
  const query = `SELECT ?i ?c WHERE { VALUES ?i { ${ids.map((id) => `wd:${id}`).join(" ")} } ?i wdt:P625 ?c }`;
  const response = await fetch("https://query.wikidata.org/sparql", {
    method: "POST",
    headers: { "User-Agent": USER_AGENT, Accept: "application/sparql-results+json" },
    body: new URLSearchParams({ query }),
  });
  if (!response.ok) throw new Error(`Wikidata answered ${response.status}.`);
  const { results } = (await response.json()) as {
    results: { bindings: { i: { value: string }; c: { value: string } }[] };
  };
  const places = new Map<string, [number, number][]>();
  for (const { i, c } of results.bindings) {
    const id = i.value.slice(i.value.lastIndexOf("/") + 1);
    const at = /^Point\((\S+) (\S+)\)$/.exec(c.value);
    if (at) places.set(id, [...(places.get(id) ?? []), [Number(at[1]), Number(at[2])]]);
  }
  return places;
}

function kilometres(
  [ax, ay]: readonly [number, number],
  [bx, by]: readonly [number, number],
): number {
  const radians = Math.PI / 180;
  const half =
    Math.sin(((by - ay) * radians) / 2) ** 2 +
    Math.cos(ay * radians) *
      Math.cos(by * radians) *
      Math.sin(((bx - ax) * radians) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(half)));
}
