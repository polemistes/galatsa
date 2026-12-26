// SPDX-License-Identifier: GPL-3.0-or-later

// Names from Wikidata. It changes every day, so what was used is kept in the
// repository (sources/wikidata.tsv) with the day it was read, and the data is always
// built from that file. Only names Natural Earth points to are asked for.

import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { USER_AGENT } from "./download.ts";

/** Label languages, in the order of the columns. `mul`: the same in every language. */
export const LABELS = ["nb", "nn", "no", "mul", "en"] as const;
export type Label = (typeof LABELS)[number];
export type Labels = Partial<Record<Label, string>>;

const API = "https://www.wikidata.org/w/api.php";
const PER_REQUEST = 50;
/**
 * Wikidata lets a program that does not say who runs it ask ten times a minute
 * (https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits, read 2026-12-26). This
 * one says nothing about that on purpose, and keeps to the ten.
 */
const PAUSE = 6500;

export async function readLabels(path: string): Promise<Map<string, Labels>> {
  const labels = new Map<string, Labels>();
  if (!existsSync(path)) return labels;
  for (const line of (await readFile(path, "utf8")).split("\n")) {
    if (line === "" || line.startsWith("#")) continue;
    const [id, ...names] = line.split("\t");
    const entry: Labels = {};
    for (const [index, label] of LABELS.entries()) {
      if (names[index]) entry[label] = names[index];
    }
    labels.set(id!, entry);
  }
  return labels;
}

/** Asks for the labels of ids that are not known, few at a time and one by one. */
export async function fetchLabels(
  ids: Iterable<string>,
  known: Map<string, Labels>,
  path: string,
  today: string,
): Promise<void> {
  const wanted = [...new Set(ids)].filter((id) => !known.has(id));
  for (let start = 0; start < wanted.length; start += PER_REQUEST) {
    const part = wanted.slice(start, start + PER_REQUEST);
    const answer = await ask(part);
    for (const id of part) known.set(id, answer.get(id) ?? {});
    // Written as it goes, so that a run that is stopped goes on from there.
    console.log(`  Wikidata: ${start + part.length} of ${wanted.length}`);
    await writeLabels(path, known, today);
    await wait(PAUSE);
  }
  await writeLabels(path, known, today);
}

async function ask(ids: readonly string[]): Promise<Map<string, Labels>> {
  const query = new URLSearchParams({
    action: "wbgetentities",
    format: "json",
    props: "labels",
    languages: LABELS.join("|"),
    maxlag: "5",
    ids: ids.join("|"),
  });
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${API}?${query}`, {
      headers: { "User-Agent": USER_AGENT },
    });
    const body = (await response.json().catch(() => undefined)) as
      | {
          error?: { code?: string };
          entities?: Record<
            string,
            { labels?: Record<string, { value: string }>; redirects?: { from: string } }
          >;
        }
      | undefined;
    if (response.ok && body?.entities && !body.error) {
      const answer = new Map<string, Labels>();
      for (const [key, entity] of Object.entries(body.entities)) {
        const labels: Labels = {};
        for (const label of LABELS) {
          const value = entity.labels?.[label]?.value;
          if (value) labels[label] = value.replace(/\s+/gu, " ").trim();
        }
        answer.set(entity.redirects?.from ?? key, labels);
      }
      return answer;
    }
    if (attempt === 8) {
      throw new Error(
        `Wikidata does not answer: ${response.status} ${body?.error?.code ?? ""}`,
      );
    }
    const seconds = Number(response.headers.get("retry-after")) || attempt * 10;
    await wait(seconds * 1000);
  }
}

async function writeLabels(
  path: string,
  labels: ReadonlyMap<string, Labels>,
  today: string,
): Promise<void> {
  const rows = [...labels]
    .sort((a, b) => Number(a[0].slice(1)) - Number(b[0].slice(1)))
    .map(([id, entry]) =>
      [id, ...LABELS.map((label) => entry[label] ?? "")].join("\t").trimEnd(),
    );
  const head = [
    `# Labels from Wikidata (https://www.wikidata.org), read ${today}. CC0 1.0.`,
    `# id\t${LABELS.join("\t")}`,
  ];
  await writeFile(path, [...head, ...rows, ""].join("\n"));
}

const wait = (milliseconds: number): Promise<void> =>
  new Promise((done) => setTimeout(done, milliseconds));
