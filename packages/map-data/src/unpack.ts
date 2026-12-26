// SPDX-License-Identifier: GPL-3.0-or-later

// From the bytes of a data file to its header and blocks, in a browser or a worker,
// with nothing but what the browser has. Damaged bytes give a problem, never an error
// that is thrown.

import { type BlockName, MAGIC, MAX_UNPACKED, unfold } from "./format.ts";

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
  /** The header; what is particular to a kind of file is not checked here. */
  readonly header: Readonly<Record<string, unknown>>;
  readonly data: string;
  readonly layer: string;
  readonly level: string;
  readonly ids: readonly string[];
  /** The numbers of a block; none when the file does not have it. */
  readonly block: (name: BlockName) => Numbers;
  readonly bytes: (name: BlockName) => Uint8Array;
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
  if (!isRecord(header)) return failed("damaged");
  const { v, data, layer, level, ids, blocks } = header;
  if (typeof v === "number" && v > 1) return failed("too-new");
  if (
    v !== 1 ||
    typeof data !== "string" ||
    typeof layer !== "string" ||
    typeof level !== "string" ||
    !isTexts(ids) ||
    !isPairs(blocks, isCount)
  ) {
    return failed("damaged");
  }
  const found = new Map<string, Uint8Array>();
  let at = start;
  for (const [name, length] of blocks) {
    if (at + length > plain.length) return failed("damaged");
    found.set(name, plain.subarray(at, at + length));
    at += length;
  }
  const bytes = (name: BlockName): Uint8Array => found.get(name) ?? new Uint8Array();
  return {
    ok: true,
    value: {
      header,
      data,
      layer,
      level,
      ids,
      block: (name) => new Numbers(bytes(name)),
      bytes,
    },
  };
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

export const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

export const isTexts = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

/** Whether something is a list of names, each with a value of a kind. */
export const isPairs = <T>(
  value: unknown,
  second: (entry: unknown) => entry is T,
): value is readonly (readonly [string, T])[] =>
  Array.isArray(value) &&
  value.every(
    (entry) =>
      Array.isArray(entry) &&
      entry.length === 2 &&
      typeof entry[0] === "string" &&
      second(entry[1]),
  );

/** Reads the whole numbers of a block. Past its end they are zeros. */
export class Numbers {
  readonly #bytes: Uint8Array;
  #at = 0;
  /** Whether more was asked for than there is. */
  short = false;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }

  get size(): number {
    return this.#bytes.length;
  }

  get left(): number {
    return this.#bytes.length - this.#at;
  }

  get more(): boolean {
    return this.#at < this.#bytes.length;
  }

  next(): number {
    let value = 0;
    let scale = 1;
    for (;;) {
      const byte = this.#bytes[this.#at];
      if (byte === undefined) {
        this.short = true;
        return 0;
      }
      this.#at++;
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      scale *= 128;
      if (scale > 2 ** 50) {
        this.short = true;
        return 0;
      }
    }
  }

  /** The next number, which can be negative. */
  folded(): number {
    return unfold(this.next());
  }
}
