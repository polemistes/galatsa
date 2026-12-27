// SPDX-License-Identifier: GPL-3.0-or-later

// A map file that is open: what the page asks its worker (worker.ts).

import type { Counted, FileChoice, FileFacts, MadeOfFile } from "./file.ts";
import { FileError } from "./json.ts";
import type { FileAnswer, FileRequest } from "./worker.ts";

export interface OpenFile {
  /** What can be chosen; `language` is the one names are looked for in. */
  facts(language: string): Promise<FileFacts>;
  count(choice: FileChoice): Promise<Counted>;
  make(choice: FileChoice): Promise<MadeOfFile>;
  /** Stops what is done with it, and gives back its memory. What was asked for is rejected. */
  close(): void;
}

export type Opener = (
  file: Blob,
  progress: (fraction: number) => void,
  signal: AbortSignal,
) => Promise<OpenFile>;

type Answer = Exclude<FileAnswer, { readonly progress: number }>;

/** Opens a file in a worker of its own. Rejects with a FileError where it cannot be read. */
const inWorker: Opener = async (file, progress, signal) => {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  let last = 0;
  const waiting = new Map<
    number,
    { resolve(answer: Answer): void; reject(error: Error): void }
  >();
  const ask = (message: (id: number) => FileRequest): Promise<Answer> =>
    new Promise((resolve, reject) => {
      const id = last++;
      waiting.set(id, { resolve, reject });
      worker.postMessage(message(id));
    });
  worker.onmessage = ({ data }: MessageEvent<FileAnswer>) => {
    if ("progress" in data) {
      progress(data.progress);
      return;
    }
    const asked = waiting.get(data.id);
    waiting.delete(data.id);
    if ("problem" in data) asked?.reject(new FileError(data.problem, data.detail));
    else asked?.resolve(data);
  };
  const fail = (error: Error): void => {
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };
  // It could not be loaded, or fell over.
  worker.onerror = (event) =>
    fail(new Error(event.message || "The reader of map files stopped"));
  const close = (): void => {
    worker.terminate();
    fail(new DOMException("Closed", "AbortError"));
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    await ask((id) => ({ id, open: file }));
    return {
      async facts(facts) {
        const answer = await ask((id) => ({ id, facts }));
        if (!("found" in answer)) throw new FileError("damaged");
        return answer.found;
      },
      async count(count) {
        const answer = await ask((id) => ({ id, count }));
        if (!("counted" in answer)) throw new FileError("damaged");
        return answer.counted;
      },
      async make(make) {
        const answer = await ask((id) => ({ id, make }));
        if (!("made" in answer)) throw new FileError("damaged");
        return answer.made;
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
};

let opener: Opener = inWorker;

/** How files are opened in tests, which have no worker. */
export function openWith(other: Opener): void {
  opener = other;
}

export const openFile: Opener = (...asked) => opener(...asked);
