// SPDX-License-Identifier: GPL-3.0-or-later

// The worker that makes cuts and finds places, so that the page goes on while
// the world is projected and its names are searched. client.ts starts it with
// the first map. It keeps the data files it has read, so the next map is made
// from memory; that is why it is told to stop what nobody waits for, and not
// ended.

import { makeCut, type CutRequest } from "./cut.ts";
import type { MapSource } from "./source.ts";
import { findPlaces, type FoundPlace, type SearchRequest } from "./search.ts";
import { WorldSource, readFile } from "./world.ts";

/** What the page sends, and what it gets back for it, by number. */
export type WorkerRequest =
  | { readonly id: number; readonly request: CutRequest }
  | { readonly id: number; readonly search: SearchRequest }
  | { readonly id: number; readonly stop: true };
export type WorkerAnswer =
  | {
      readonly id: number;
      readonly bytes: Uint8Array<ArrayBuffer>;
      /** The finest data was not to be had: there is no network. */
      readonly coarser: boolean;
    }
  | { readonly id: number; readonly found: readonly FoundPlace[] }
  | { readonly id: number; readonly error: string };

/** The parts of a dedicated worker's scope used here (the DOM's types have the page's). */
interface WorkerScope {
  onmessage: ((event: { readonly data: WorkerRequest }) => void) | null;
  postMessage(answer: WorkerAnswer, transfer: Transferable[]): void;
}
const scope = globalThis as unknown as WorkerScope;

const source = new WorldSource(readFile);

const running = new Map<number, AbortController>();

async function cut(id: number, request: CutRequest): Promise<void> {
  const stop = new AbortController();
  running.set(id, stop);
  let coarser = false;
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
  try {
    const bytes = await makeCut(request, noted, stop.signal);
    scope.postMessage({ id, bytes, coarser }, [bytes.buffer]);
  } finally {
    running.delete(id);
  }
}

async function search(id: number, request: SearchRequest): Promise<void> {
  scope.postMessage({ id, found: findPlaces(await source.names(), request) }, []);
}

scope.onmessage = ({ data }) => {
  if ("stop" in data) {
    running.get(data.id)?.abort();
    return;
  }
  const work =
    "request" in data ? cut(data.id, data.request) : search(data.id, data.search);
  work.catch((error: unknown) =>
    scope.postMessage({ id: data.id, error: String(error) }, []),
  );
};
