// SPDX-License-Identifier: GPL-3.0-or-later

// The worker that makes cuts, reliefs, height bands and areas and finds places, so
// that the page goes on while the world is projected and its names are searched.
// client.ts starts it with the first map. It keeps the data files it has read, so the next map is made
// from memory; that is why it is told to stop what nobody waits for, and not
// ended.

import type { CutSource } from "../cut.ts";
import type { MapWindow } from "../model.ts";
import { makeArea, type AreaRequest, type MadeArea } from "./area.ts";
import { makeBands } from "./bands.ts";
import { makeCut, type CutRequest } from "./cut.ts";
import { FetchedDetails, type DetailsPlan } from "./fetched-details.ts";
import { FetchedHeights, type HeightPlan } from "./fetched-heights.ts";
import {
  buffersOf,
  makeLines,
  netOnMap,
  type FlatLines,
  type MadeLines,
} from "./lines.ts";
import { makeRelief, type MadeRelief, type TerrainRequest } from "./relief.ts";
import type { HeightSource, LinesRequest, MapSource, MissingData } from "./source.ts";
import { findPlaces, type FoundPlace, type SearchRequest } from "./search.ts";
import { WorldSource, readFile } from "./world.ts";
import { TilesMissing, type FetchProblem } from "../tiles/fetch.ts";
import { MAPTERHORN, OPENFREEMAP } from "../tiles/service.ts";

/** What can be fetched for a map: its details, finer heights, or both. */
export interface FinerWanted {
  readonly details: boolean;
  readonly heights: boolean;
}

export interface FinerRequest {
  readonly view: MapWindow;
  /** The height of the map divided by its width. */
  readonly aspect: number;
  readonly wanted: FinerWanted;
}

/** What each of them would be; null for what was not asked about. */
export interface FinerPlan {
  readonly details: DetailsPlan | null;
  readonly heights: HeightPlan | null;
}

/** What went wrong, and with which service. */
export interface FetchFailure {
  readonly service: string;
  readonly why: FetchProblem;
}

/** What the page sends, and what it gets back for it, by number. */
export type WorkerRequest =
  | { readonly id: number; readonly request: CutRequest }
  | { readonly id: number; readonly relief: TerrainRequest }
  | { readonly id: number; readonly bands: TerrainRequest }
  | { readonly id: number; readonly search: SearchRequest }
  | { readonly id: number; readonly area: AreaRequest }
  /** What there is to fetch for a view. Nobody is asked for anything. */
  | { readonly id: number; readonly plan: FinerRequest }
  /** Fetches it: the user has said yes. */
  | { readonly id: number; readonly fetch: FinerRequest }
  /** Lets go of all that has been fetched from a service. */
  | { readonly id: number; readonly forget: string }
  | { readonly id: number; readonly lines: LinesRequest }
  /** The same of lines that are on the map already. */
  | { readonly id: number; readonly flat: FlatLines }
  | { readonly id: number; readonly stop: true };
export type WorkerAnswer =
  | {
      readonly id: number;
      readonly bytes: Uint8Array<ArrayBuffer>;
      /** The finest data was not to be had, and why. */
      readonly coarser: MissingData | false;
      /** Of height bands: where the heights come from. */
      readonly sources?: readonly CutSource[];
      /** Of height bands made of fetched heights: how long a cell of them is, in degrees. */
      readonly cell?: number;
      /** Of a cut made of fetched details: the level of their tiles, and the names of the disputed areas in view. */
      readonly level?: number;
      readonly disputed?: readonly (readonly string[])[];
    }
  | {
      readonly id: number;
      readonly relief: MadeRelief;
      /** Of one made of fetched heights: how long a cell of them is, in degrees. */
      readonly cell?: number;
      /** The fine heights were not to be had, and why. */
      readonly coarser: MissingData | false;
    }
  | {
      readonly id: number;
      readonly found: readonly FoundPlace[];
      /** Only the larger places were looked among: the names of the rest were not to be had. */
      readonly coarser: MissingData | false;
    }
  | {
      readonly id: number;
      /** Null: the map data has none of what was asked for. */
      readonly area: MadeArea | null;
      readonly coarser: MissingData | false;
    }
  | { readonly id: number; readonly plan: FinerPlan }
  /** How far the fetching has come. More answers follow. */
  | {
      readonly id: number;
      readonly step: { readonly done: number; readonly all: number };
    }
  /** It is over: null, all is here; else why not. */
  | { readonly id: number; readonly fetched: FetchFailure | null }
  | { readonly id: number; readonly forgotten: true }
  | { readonly id: number; readonly lines: MadeLines }
  | { readonly id: number; readonly error: string };

/** The parts of a dedicated worker's scope used here (the DOM's types have the page's). */
interface WorkerScope {
  onmessage: ((event: { readonly data: WorkerRequest }) => void) | null;
  postMessage(answer: WorkerAnswer, transfer: Transferable[]): void;
}
const scope = globalThis as unknown as WorkerScope;

const source = new WorldSource(readFile);

const running = new Map<number, AbortController>();

/** Does some work that a message with its number stops. */
async function stoppable(
  id: number,
  work: (signal: AbortSignal) => Promise<void>,
): Promise<void> {
  const stop = new AbortController();
  running.set(id, stop);
  try {
    await work(stop.signal);
  } finally {
    running.delete(id);
  }
}

const fetchedHeights = new FetchedHeights(source);
const fetchedDetails = new FetchedDetails(source);

/** What was found of the heights that were asked for. */
interface NotedHeights extends HeightSource {
  /** The fine ones were not to be had, and why. */
  coarser: MissingData | false;
  /** Of fetched ones: how long a cell is, in degrees. */
  cell?: number;
}

function notedHeights(request: TerrainRequest): NotedHeights {
  return {
    coarser: false,
    data: source.data,
    heightSources: source.heightSources,
    async heights(area) {
      const finer =
        request.service === MAPTERHORN.id ? await fetchedHeights.heights(request) : null;
      if (finer !== null) this.cell = finer.cell;
      const field = finer ?? (await source.heights(area));
      this.coarser = field.coarser;
      return field;
    },
    land: (area) => source.land(area),
    landCover: async (picture) =>
      request.details === OPENFREEMAP.id ? fetchedDetails.land(request, picture) : null,
  };
}

const cellOf = ({ cell }: NotedHeights) => (cell === undefined ? {} : { cell });

const relief = (id: number, request: TerrainRequest): Promise<void> =>
  stoppable(id, async (signal) => {
    const heights = notedHeights(request);
    const made = await makeRelief(request, heights, signal);
    const { coarser } = heights;
    scope.postMessage({ id, relief: made, coarser, ...cellOf(heights) }, [
      made.bytes.buffer,
    ]);
  });

const bands = (id: number, request: TerrainRequest): Promise<void> =>
  stoppable(id, async (signal) => {
    const heights = notedHeights(request);
    const { bytes, sources } = await makeBands(request, heights, signal);
    const { coarser } = heights;
    scope.postMessage({ id, bytes, coarser, sources, ...cellOf(heights) }, [
      bytes.buffer,
    ]);
  });

async function plan(id: number, request: FinerRequest): Promise<void> {
  const { wanted } = request;
  const [details, heights] = await Promise.all([
    wanted.details ? fetchedDetails.plan(request) : null,
    wanted.heights ? fetchedHeights.plan(request) : null,
  ]);
  scope.postMessage({ id, plan: { details, heights } }, []);
}

/** How many tiles are still to come. */
const missingOf = (one: DetailsPlan | HeightPlan | null): number =>
  one?.kind === "offer" ? one.missing : 0;

const fetchFiner = (id: number, request: FinerRequest): Promise<void> =>
  stoppable(id, async (signal) => {
    /** One after the other, so that no more is under way at a time than one of them allows. */
    const parts = [
      { service: OPENFREEMAP, from: fetchedDetails, isAsked: request.wanted.details },
      { service: MAPTERHORN, from: fetchedHeights, isAsked: request.wanted.heights },
    ].filter(({ isAsked }) => isAsked);
    const counts = await Promise.all(
      parts.map(async ({ from }) => ({
        done: 0,
        all: missingOf(await from.plan(request)),
      })),
    );
    for (const [i, { service, from }] of parts.entries())
      try {
        await from.fetch(request, {
          signal,
          progress(done, all) {
            counts[i] = { done, all };
            const sum = (key: "done" | "all"): number =>
              counts.reduce((total, one) => total + one[key], 0);
            scope.postMessage({ id, step: { done: sum("done"), all: sum("all") } }, []);
          },
        });
      } catch (error) {
        if (!(error instanceof TilesMissing)) throw error;
        console.warn(error.message);
        scope.postMessage({ id, fetched: { service: service.id, why: error.why } }, []);
        return;
      }
    scope.postMessage({ id, fetched: null }, []);
  });

async function forget(id: number, service: string): Promise<void> {
  if (service === MAPTERHORN.id) await fetchedHeights.forget();
  if (service === OPENFREEMAP.id) await fetchedDetails.forget();
  scope.postMessage({ id, forgotten: true }, []);
}

async function makesCut(
  id: number,
  request: CutRequest,
  signal: AbortSignal,
): Promise<void> {
  // A draft of coarser data is asked for by its level.
  if (request.details === OPENFREEMAP.id && request.level === undefined) {
    // Not here for all of what the map shows: then of the program's own data. The same
    // if they are more than can be made into a map here, so that there is one.
    const made = await fetchedDetails.make(request, signal).catch((error: unknown) => {
      signal.throwIfAborted();
      console.error(error);
      return null;
    });
    if (made !== null) {
      const { bytes, level, disputed } = made;
      scope.postMessage({ id, bytes, coarser: false, level, disputed }, [bytes.buffer]);
      return;
    }
  }
  let coarser: MissingData | false = false;
  const noted: MapSource = {
    data: source.data,
    sources: source.sources,
    recognitions: (languages) => source.recognitions(languages),
    async layers(asked) {
      const found = await source.found(asked);
      coarser = found.coarser;
      return found.layers;
    },
  };
  const bytes = await makeCut(request, noted, signal);
  scope.postMessage({ id, bytes, coarser }, [bytes.buffer]);
}

async function search(id: number, request: SearchRequest): Promise<void> {
  const { files, coarser } = await source.names();
  scope.postMessage({ id, found: findPlaces(files, request), coarser }, []);
}

async function area(id: number, request: AreaRequest): Promise<void> {
  const made = await makeArea(request, source);
  scope.postMessage({ id, area: made, coarser: made?.coarser ?? false }, []);
}

async function lines(id: number, request: LinesRequest | FlatLines): Promise<void> {
  const made =
    "points" in request
      ? { ...netOnMap(request), coarser: false as const }
      : await makeLines(request, source);
  scope.postMessage({ id, lines: made }, buffersOf(made));
}

scope.onmessage = ({ data }) => {
  if ("stop" in data) {
    running.get(data.id)?.abort();
    return;
  }
  const { id } = data;
  const work =
    "request" in data
      ? stoppable(id, (signal) => makesCut(id, data.request, signal))
      : "relief" in data
        ? relief(id, data.relief)
        : "bands" in data
          ? bands(id, data.bands)
          : "area" in data
            ? area(id, data.area)
            : "plan" in data
              ? plan(id, data.plan)
              : "fetch" in data
                ? fetchFiner(id, data.fetch)
                : "forget" in data
                  ? forget(id, data.forget)
                  : "lines" in data
                    ? lines(id, data.lines)
                    : "flat" in data
                      ? lines(id, data.flat)
                      : search(id, data.search);
  work.catch((error: unknown) => scope.postMessage({ id, error: String(error) }, []));
};
