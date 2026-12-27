// SPDX-License-Identifier: GPL-3.0-or-later

// The worker that reads one map file (docs/adr/0086-importing-map-files.md), so that the
// page goes on meanwhile. It is of the file's own, and ended when the user is done with
// the file or gives it up: whatever it is doing stops then, and its memory is given back.

import {
  MapFile,
  type Counted,
  type FileChoice,
  type FileFacts,
  type MadeOfFile,
} from "./file.ts";
import { FileError, type FileProblem } from "./json.ts";

export type FileRequest =
  | { readonly id: number; readonly open: Blob }
  /** In which language names are looked for. */
  | { readonly id: number; readonly facts: string }
  | { readonly id: number; readonly count: FileChoice }
  | { readonly id: number; readonly make: FileChoice };
export type FileAnswer =
  | { readonly progress: number }
  | { readonly id: number; readonly isOpen: true }
  | { readonly id: number; readonly found: FileFacts }
  | { readonly id: number; readonly counted: Counted }
  | { readonly id: number; readonly made: MadeOfFile }
  | { readonly id: number; readonly problem: FileProblem; readonly detail: string };

/** The parts of a dedicated worker's scope used here (the DOM's types have the page's). */
interface WorkerScope {
  onmessage: ((event: { readonly data: FileRequest }) => void) | null;
  postMessage(answer: FileAnswer): void;
}
const scope = globalThis as unknown as WorkerScope;

let file: MapFile | null = null;

async function answer(request: FileRequest): Promise<FileAnswer> {
  const { id } = request;
  if ("open" in request) {
    const bytes = new Uint8Array(await request.open.arrayBuffer());
    file = new MapFile(bytes, (progress) => scope.postMessage({ progress }));
    return { id, isOpen: true };
  }
  if (file === null) throw new FileError("damaged");
  if ("facts" in request) return { id, found: file.facts(request.facts) };
  return "count" in request
    ? { id, counted: file.count(request.count) }
    : { id, made: file.make(request.make) };
}

scope.onmessage = ({ data }) => {
  answer(data).then(
    (found) => scope.postMessage(found),
    (error: unknown) => scope.postMessage({ id: data.id, ...problemOf(error) }),
  );
};

/** Why nothing came of a file: what it is, or that there was no memory for it. */
function problemOf(error: unknown): { problem: FileProblem; detail: string } {
  if (error instanceof FileError) return error;
  console.error(error);
  const isMemory =
    error instanceof RangeError ||
    (error instanceof DOMException && error.name === "NotReadableError");
  return { problem: isMemory ? "memory" : "damaged", detail: String(error) };
}
