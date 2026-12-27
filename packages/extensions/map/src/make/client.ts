// SPDX-License-Identifier: GPL-3.0-or-later

// Asks the worker (worker.ts) for cuts, reliefs, height bands, areas and places.
// Nothing of the maker is loaded with the page: the projections and the map data
// come with the worker, when the first map is made.

import type { CutSource } from "../cut.ts";
import type { AreaRequest, MadeArea } from "./area.ts";
import type { CutRequest } from "./cut.ts";
import type { UndrawnAreas } from "./fetched-details.ts";
import type { FlatLines, MadeLines } from "./lines.ts";
import type { MadeRelief, TerrainRequest } from "./relief.ts";
import type { FoundPlace, SearchRequest } from "./search.ts";
import type { LinesRequest, MissingData } from "./source.ts";
import type {
  FetchFailure,
  FinerPlan,
  FinerRequest,
  WorkerAnswer,
  WorkerRequest,
} from "./worker.ts";

/** What the worker makes of a view: its cut, or its height bands. */
export interface MadeCut {
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** The finest data was not to be had, and why. */
  readonly coarser: MissingData | false;
  /** Of height bands: where the heights come from. */
  readonly sources?: readonly CutSource[];
  /** Of height bands made of fetched heights: how long a cell of them is, in degrees. */
  readonly cell?: number;
  /** Of a cut made of fetched details: the level of their tiles. */
  readonly level?: number;
  readonly undrawn?: UndrawnAreas;
}

/** A relief, as MadeCut has a cut. */
export interface FoundRelief extends MadeRelief {
  readonly coarser: MissingData | false;
  readonly cell?: number;
}

/** The places a search found. */
export interface Places {
  readonly found: readonly FoundPlace[];
  /** Only the larger ones were looked among, and why: so will the map be coarser. */
  readonly coarser: MissingData | false;
}

type Answer = Exclude<
  WorkerAnswer,
  { readonly error: string } | { readonly step: unknown }
>;
type Steps = (done: number, all: number) => void;

export class CutMaker {
  #worker: Worker | null = null;
  #next = 0;
  readonly #waiting = new Map<
    number,
    { resolve(answer: Answer): void; reject(error: Error): void; step?: Steps }
  >();

  /**
   * Makes the bytes of a view's cut. Rejects when the map data cannot be read,
   * and at once when `signal` says stop; the worker then gives up what it is making.
   */
  async make(request: CutRequest, signal?: AbortSignal): Promise<MadeCut> {
    const answer = await this.#ask((id) => ({ id, request }), signal);
    if (!("bytes" in answer)) throw new Error("Not a cut");
    const { bytes, coarser, level, undrawn } = answer;
    return {
      bytes,
      coarser,
      ...(level === undefined ? {} : { level }),
      ...(undrawn === undefined ? {} : { undrawn }),
    };
  }

  /** Makes the relief of a view, as `make` does its cut. */
  async relief(relief: TerrainRequest, signal?: AbortSignal): Promise<FoundRelief> {
    const answer = await this.#ask((id) => ({ id, relief }), signal);
    if (!("relief" in answer)) throw new Error("Not a relief");
    const { coarser, cell } = answer;
    return { ...answer.relief, coarser, ...(cell === undefined ? {} : { cell }) };
  }

  /** Makes the bytes of a view's height bands, a cut with one layer. */
  async bands(bands: TerrainRequest, signal?: AbortSignal): Promise<MadeCut> {
    const answer = await this.#ask((id) => ({ id, bands }), signal);
    if (!("bytes" in answer)) throw new Error("Not height bands");
    const { bytes, coarser, sources = [], cell } = answer;
    return { bytes, coarser, sources, ...(cell === undefined ? {} : { cell }) };
  }

  /** What there is to fetch for a view. Nobody is asked for anything. */
  async planFiner(plan: FinerRequest): Promise<FinerPlan> {
    const answer = await this.#ask((id) => ({ id, plan }));
    if (!("plan" in answer)) throw new Error("Not a plan");
    return answer.plan;
  }

  /** Fetches it, when the user has said yes. Null when all is here, else why it is not. */
  async fetchFiner(
    fetch: FinerRequest,
    signal: AbortSignal,
    step: Steps,
  ): Promise<FetchFailure | null> {
    const answer = await this.#ask((id) => ({ id, fetch }), signal, step);
    if (!("fetched" in answer)) throw new Error("Not fetched");
    return answer.fetched;
  }

  /** Lets go of all that has been fetched from a service. */
  async forgetFetched(forget: string): Promise<void> {
    await this.#ask((id) => ({ id, forget }));
  }

  /** Finds places by what is written. */
  async search(search: SearchRequest): Promise<Places> {
    const answer = await this.#ask((id) => ({ id, search }));
    if (!("found" in answer)) throw new Error("Not places");
    return { found: answer.found, coarser: answer.coarser };
  }

  /** Makes one area of several; null where the map data has none of them. */
  async area(
    area: AreaRequest,
    signal?: AbortSignal,
  ): Promise<(MadeArea & { readonly coarser: MissingData | false }) | null> {
    const answer = await this.#ask((id) => ({ id, area }), signal);
    if (!("area" in answer)) throw new Error("Not an area");
    return answer.area === null ? null : { ...answer.area, coarser: answer.coarser };
  }

  /** Puts together the lines a map shows, to be followed: the world's, or its own. */
  async lines(lines: LinesRequest | FlatLines): Promise<MadeLines> {
    const answer = await this.#ask((id) =>
      "points" in lines ? { id, flat: lines } : { id, lines },
    );
    if (!("lines" in answer)) throw new Error("Not lines");
    return answer.lines;
  }

  #ask(
    message: (id: number) => WorkerRequest,
    signal?: AbortSignal,
    step?: Steps,
  ): Promise<Answer> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted === true) {
        reject(new DOMException("Stopped", "AbortError"));
        return;
      }
      const id = this.#next++;
      const stop = (): void => {
        this.#waiting.delete(id);
        this.#send({ id, stop: true });
        reject(new DOMException("Stopped", "AbortError"));
      };
      signal?.addEventListener("abort", stop, { once: true });
      const done = (): void => signal?.removeEventListener("abort", stop);
      this.#waiting.set(id, {
        resolve: (answer) => {
          done();
          resolve(answer);
        },
        reject: (error) => {
          done();
          reject(error);
        },
        ...(step === undefined ? {} : { step }),
      });
      this.#send(message(id));
    });
  }

  dispose(): void {
    this.#stop(new Error("The maker of maps was closed"));
  }

  #send(message: WorkerRequest): void {
    this.#start().postMessage(message);
  }

  #start(): Worker {
    if (this.#worker !== null) return this.#worker;
    const worker = new Worker(new URL("./worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data }: MessageEvent<WorkerAnswer>) => {
      const waiting = this.#waiting.get(data.id);
      if ("step" in data) {
        waiting?.step?.(data.step.done, data.step.all);
        return;
      }
      this.#waiting.delete(data.id);
      if ("error" in data) waiting?.reject(new Error(data.error));
      else waiting?.resolve(data);
    };
    // The worker could not be loaded, or fell over: the next map starts a new one.
    worker.onerror = (event) =>
      this.#stop(new Error(event.message || "The maker of maps could not start"));
    this.#worker = worker;
    return worker;
  }

  #stop(error: Error): void {
    this.#worker?.terminate();
    this.#worker = null;
    const waiting = [...this.#waiting.values()];
    this.#waiting.clear();
    for (const { reject } of waiting) reject(error);
  }
}
