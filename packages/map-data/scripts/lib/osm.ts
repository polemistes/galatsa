// SPDX-License-Identifier: GPL-3.0-or-later

// Asks OpenStreetMap, through a server of its Overpass API, for the lines of some of its
// relations as they were at a given time, so that the answer is the same every time
// (docs/adr/0090-fine-borders.md). What is kept is only what is needed: for each
// relation its lines, in the order the relation has them.

import type { Downloads, SourceCollection, SourceFile } from "./download.ts";
import { USER_AGENT } from "./download.ts";

/** A question for the server, and the name the answer is kept by. */
export interface OsmQuery {
  readonly name: string;
  /** The time the lines are as of. */
  readonly date: string;
  readonly relations: readonly number[];
}

/** The lines of each relation, by its number: longitude and latitude of every point. */
export type OsmLines = Readonly<Record<string, readonly (readonly OsmPoint[])[]>>;
export type OsmPoint = readonly [longitude: number, latitude: number];

interface Answer {
  readonly remark?: string;
  readonly elements: readonly {
    readonly id: number;
    readonly members: readonly {
      readonly type: string;
      readonly geometry?: readonly { readonly lon: number; readonly lat: number }[];
    }[];
  }[];
}

/** Asks a question. Throws unless every relation is answered for. */
export async function askOsm(address: string, query: OsmQuery): Promise<Uint8Array> {
  const { date, relations } = query;
  const data = `[out:json][timeout:280][date:"${date}"];rel(id:${relations.join()});out geom;`;
  const response = await fetch(address, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT },
    body: new URLSearchParams({ data }),
  });
  if (!response.ok) throw new Error(`${address} answered ${response.status}.`);
  const answer = (await response.json()) as Answer;
  // Said when it ran out of time or memory, with half an answer.
  if (answer.remark !== undefined) throw new Error(answer.remark);
  const lines: Record<string, readonly (readonly OsmPoint[])[]> = {};
  for (const id of relations.toSorted((a, b) => a - b)) {
    const found = answer.elements.find((element) => element.id === id);
    if (!found) throw new Error(`OpenStreetMap had no relation ${id} at ${date}.`);
    lines[id] = found.members.flatMap(({ type, geometry }) =>
      type === "way" && geometry !== undefined && geometry.length > 1
        ? [geometry.map(({ lon, lat }) => [lon, lat] as const)]
        : [],
    );
  }
  return new TextEncoder().encode(JSON.stringify(lines));
}

/** All the lines there are, of the answers that are kept. */
export async function readOsm(
  queries: readonly OsmQuery[],
  downloads: Downloads,
): Promise<OsmLines> {
  const all: Record<string, readonly (readonly OsmPoint[])[]> = {};
  for (const { name } of queries)
    Object.assign(all, JSON.parse(await downloads.text(name)));
  return all;
}

/** How `Downloads` gets the answers. */
export const osmGetter =
  (queries: readonly OsmQuery[], { address }: SourceCollection) =>
  (file: SourceFile): Promise<Uint8Array> => {
    const query = queries.find(({ name }) => name === file.name);
    if (!query) throw new Error(`Nothing is asked for ${file.name}.`);
    return askOsm(address, query);
  };
