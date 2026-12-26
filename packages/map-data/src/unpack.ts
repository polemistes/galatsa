// SPDX-License-Identifier: GPL-3.0-or-later

// From the bytes of a data file to its header and blocks, in a browser or a worker,
// with nothing but what the browser has. Damaged bytes give a problem, never an error
// that is thrown.

import { type Header, MAGIC, MAX_UNPACKED } from "./format.ts";

/** Why a file could not be read. */
export type MapDataProblem =
  /** Not a map data file at all, for example a page that says "not found". */
  | "not-map-data"
  /** Cut short or changed on the way. */
  | "damaged"
  /** Made by a later version of the program. */
  | "too-new";

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: MapDataProblem };

export const failed = (
  problem: MapDataProblem,
): { ok: false; problem: MapDataProblem } => ({
  ok: false,
  problem,
});

export interface Unpacked {
  readonly header: Header;
  /** The bytes of each block the header lists. */
  readonly blocks: ReadonlyMap<string, Uint8Array>;
}

export async function unpack(file: Uint8Array): Promise<Result<Unpacked>> {
  for (let i = 0; i < MAGIC.length; i++) {
    if (file[i] !== MAGIC.charCodeAt(i)) return failed("not-map-data");
  }
  const plain = await inflate(file.subarray(MAGIC.length));
  if (!plain || plain.length < 4) return failed("damaged");
  const headerLength = new DataView(plain.buffer, plain.byteOffset).getUint32(0, true);
  const start = 4 + headerLength;
  if (start > plain.length) return failed("damaged");
  let header: unknown;
  try {
    header = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(plain.subarray(4, start)),
    );
  } catch {
    return failed("damaged");
  }
  if (isRecord(header) && typeof header["v"] === "number" && header["v"] > 1) {
    return failed("too-new");
  }
  if (!isHeader(header)) return failed("damaged");
  const blocks = new Map<string, Uint8Array>();
  let at = start;
  for (const [name, length] of header.blocks) {
    if (at + length > plain.length) return failed("damaged");
    blocks.set(name, plain.subarray(at, at + length));
    at += length;
  }
  return { ok: true, value: { header, blocks } };
}

/** The unpacked bytes, or undefined when they are damaged or far too many. */
async function inflate(packed: Uint8Array): Promise<Uint8Array | undefined> {
  try {
    // A copy with a buffer of its own, which a stream wants.
    const stream = new Blob([packed.slice()])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"));
    const reader = stream.getReader();
    const parts: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      length += value.length;
      if (length > MAX_UNPACKED) {
        await reader.cancel();
        return undefined;
      }
    }
    const plain = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
      plain.set(part, at);
      at += part.length;
    }
    return plain;
  } catch {
    return undefined;
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isPairs = (value: unknown, second: (entry: unknown) => boolean): boolean =>
  Array.isArray(value) &&
  value.every(
    (entry) =>
      Array.isArray(entry) &&
      entry.length === 2 &&
      typeof entry[0] === "string" &&
      second(entry[1]),
  );

const isTexts = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

function isHeader(value: unknown): value is Header {
  return (
    isRecord(value) &&
    value["v"] === 1 &&
    typeof value["data"] === "string" &&
    typeof value["layer"] === "string" &&
    typeof value["level"] === "string" &&
    isCount(value["items"]) &&
    isCount(value["arcs"]) &&
    isPairs(
      value["classes"],
      (kind) => kind === "area" || kind === "line" || kind === "point",
    ) &&
    isPairs(value["blocks"], isCount) &&
    isTexts(value["ids"]) &&
    (value["refs"] === undefined || isTexts(value["refs"])) &&
    (value["extra"] === undefined || isRecord(value["extra"]))
  );
}
