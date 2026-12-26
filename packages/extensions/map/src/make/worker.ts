// SPDX-License-Identifier: GPL-3.0-or-later

// The worker that makes cuts, so that the page goes on while the world is
// projected. client.ts starts it with the first map. It keeps the data files it
// has read, so the next map is made from memory.

import { makeCut, type CutRequest } from "./cut.ts";
import { WorldSource } from "./world.ts";

/** What the page sends, and what it gets back for it, by number. */
export interface WorkerRequest {
  readonly id: number;
  readonly request: CutRequest;
}
export type WorkerAnswer =
  | { readonly id: number; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly id: number; readonly error: string };

/** The parts of a dedicated worker's scope used here (the DOM's types have the page's). */
interface WorkerScope {
  onmessage: ((event: { readonly data: WorkerRequest }) => void) | null;
  postMessage(answer: WorkerAnswer, transfer: Transferable[]): void;
}
const scope = globalThis as unknown as WorkerScope;

const source = new WorldSource(async (file) => {
  const response = await fetch(file);
  if (!response.ok) throw new Error(`${file.href}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
});

scope.onmessage = ({ data: { id, request } }) => {
  makeCut(request, source).then(
    (bytes) => scope.postMessage({ id, bytes }, [bytes.buffer]),
    (error: unknown) => scope.postMessage({ id, error: String(error) }, []),
  );
};
