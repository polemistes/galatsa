// SPDX-License-Identifier: GPL-3.0-or-later

// The worker that makes cuts, reliefs, height bands and areas and finds places, so
// that the page goes on while the world is projected and its names are searched.
// client.ts starts it with the first map. It keeps the data files it has read, so the next map is made
// from memory; that is why it is told to stop what nobody waits for, and not
// ended.

import type { CutSource } from "../cut.ts";
import { makeArea, type AreaRequest, type MadeArea } from "./area.ts";
import { makeBands } from "./bands.ts";
import { makeCut, type CutRequest } from "./cut.ts";
import { FetchedHeights, type HeightPlan } from "./fetched-heights.ts";
import { buffersOf, makeLines, type MadeLines } from "./lines.ts";
import { makeRelief, type MadeRelief, type TerrainRequest } from "./relief.ts";
import type { HeightSource, LinesRequest, MapSource, MissingData } from "./source.ts";
import { findPlaces, type FoundPlace, type SearchRequest } from "./search.ts";
import { WorldSource, readFile } from "./world.ts";
import { TilesMissing, type FetchProblem } from "../tiles/fetch.ts";
import { MAPTERHORN } from "../tiles/service.ts";

/** What the page sends, and what it gets back for it, by number. */
export type WorkerRequest =
  | { readonly id: number; readonly request: CutRequest }
  | { readonly id: number; readonly relief: TerrainRequest }
  | { readonly id: number; readonly bands: TerrainRequest }
  | { readonly id: number; readonly search: SearchRequest }
  | { readonly id: number; readonly area: AreaRequest }
  /** What finer heights for a view would be. Nobody is asked for anything. */
  | { readonly id: number; readonly plan: TerrainRequest }
  /** Fetches them: the user has said yes. */
  | { readonly id: number; readonly fetch: TerrainRequest }
  /** Lets go of all that has been fetched. */
  | { readonly id: number; readonly forget: true }
  | { readonly id: number; readonly lines: LinesRequest }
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
  | { readonly id: number; readonly plan: HeightPlan }
  /** How far the fetching has come. More answers follow. */
  | {
      readonly id: number;
      readonly step: { readonly done: number; readonly all: number };
    }
  /** It is over: null, all is here; else why not. */
  | { readonly id: number; readonly fetched: FetchProblem | null }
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

const fetched = new FetchedHeights(source);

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
        request.service === MAPTERHORN.id ? await fetched.heights(request) : null;
      if (finer !== null) this.cell = finer.cell;
      const field = finer ?? (await source.heights(area));
      this.coarser = field.coarser;
      return field;
    },
    land: (area) => source.land(area),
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

const plan = async (id: number, request: TerrainRequest): Promise<void> =>
  scope.postMessage({ id, plan: await fetched.plan(request) }, []);

const fetchHeights = (id: number, request: TerrainRequest): Promise<void> =>
  stoppable(id, async (signal) => {
    let problem: FetchProblem | null = null;
    try {
      await fetched.fetch(request, {
        signal,
        progress: (done, all) => scope.postMessage({ id, step: { done, all } }, []),
      });
    } catch (error) {
      if (!(error instanceof TilesMissing)) throw error;
      console.warn(error.message);
      problem = error.why;
    }
    scope.postMessage({ id, fetched: problem }, []);
  });

async function forget(id: number): Promise<void> {
  await fetched.forget();
  scope.postMessage({ id, forgotten: true }, []);
}

async function makesCut(
  id: number,
  request: CutRequest,
  signal: AbortSignal,
): Promise<void> {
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

async function lines(id: number, request: LinesRequest): Promise<void> {
  const made = await makeLines(request, source);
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
                ? fetchHeights(id, data.fetch)
                : "forget" in data
                  ? forget(id)
                  : "lines" in data
                    ? lines(id, data.lines)
                    : search(id, data.search);
  work.catch((error: unknown) => scope.postMessage({ id, error: String(error) }, []));
};
