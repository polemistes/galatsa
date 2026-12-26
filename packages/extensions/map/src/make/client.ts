// SPDX-License-Identifier: GPL-3.0-or-later

// Asks the worker (worker.ts) for cuts. Nothing of the maker is loaded with the
// page: the projections and the map data come with the worker, when the first
// map is made.

import type { CutRequest } from "./cut.ts";
import type { WorkerAnswer, WorkerRequest } from "./worker.ts";

export class CutMaker {
  #worker: Worker | null = null;
  #next = 0;
  readonly #waiting = new Map<
    number,
    { resolve(bytes: Uint8Array<ArrayBuffer>): void; reject(error: Error): void }
  >();

  /**
   * Makes the bytes of a view's cut. Rejects when the map data cannot be read,
   * and at once when `signal` says stop; the worker then gives up what it is making.
   */
  make(request: CutRequest, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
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
        resolve: (bytes) => {
          done();
          resolve(bytes);
        },
        reject: (error) => {
          done();
          reject(error);
        },
      });
      this.#send({ id, request });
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
      this.#waiting.delete(data.id);
      if ("bytes" in data) waiting?.resolve(data.bytes);
      else waiting?.reject(new Error(data.error));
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
