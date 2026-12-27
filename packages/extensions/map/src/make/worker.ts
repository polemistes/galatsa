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
import { buffersOf, makeLines, type MadeLines } from "./lines.ts";
import { makeRelief, type MadeRelief, type TerrainRequest } from "./relief.ts";
import type { HeightSource, LinesRequest, MapSource, MissingData } from "./source.ts";
import { findPlaces, type FoundPlace, type SearchRequest } from "./search.ts";
import { WorldSource, readFile } from "./world.ts";

/** What the page sends, and what it gets back for it, by number. */
export type WorkerRequest =
  | { readonly id: number; readonly request: CutRequest }
  | { readonly id: number; readonly relief: TerrainRequest }
  | { readonly id: number; readonly bands: TerrainRequest }
  | { readonly id: number; readonly search: SearchRequest }
  | { readonly id: number; readonly area: AreaRequest }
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
    }
  | {
      readonly id: number;
      readonly relief: MadeRelief;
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

/** The heights, and whether the fine ones were to be had. */
function notedHeights(): HeightSource & { coarser: MissingData | false } {
  return {
    coarser: false,
    data: source.data,
    heightSources: source.heightSources,
    async heights(area) {
      const field = await source.heights(area);
      this.coarser = field.coarser;
      return field;
    },
    land: (area) => source.land(area),
  };
}

const relief = (id: number, request: TerrainRequest): Promise<void> =>
  stoppable(id, async (signal) => {
    const heights = notedHeights();
    const made = await makeRelief(request, heights, signal);
    const { coarser } = heights;
    scope.postMessage({ id, relief: made, coarser }, [made.bytes.buffer]);
  });

const bands = (id: number, request: TerrainRequest): Promise<void> =>
  stoppable(id, async (signal) => {
    const heights = notedHeights();
    const bytes = await makeBands(request, heights, signal);
    const { coarser, heightSources: sources } = heights;
    scope.postMessage({ id, bytes, coarser, sources }, [bytes.buffer]);
  });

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
            : "lines" in data
              ? lines(id, data.lines)
              : search(id, data.search);
  work.catch((error: unknown) => scope.postMessage({ id, error: String(error) }, []));
};
