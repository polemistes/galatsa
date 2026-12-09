// SPDX-License-Identifier: GPL-3.0-or-later

// Assets in the store (docs/adr/0006-storage.md, section 4.4): the bytes of an
// image, a video, a sound or a font, under its content address, stored once
// and read as a handle (a Blob), never whole into one buffer to be stored,
// hashed or checked. Beside each asset, its size and CRC-32:
//
//   doc/<slot>/a/<asset id>    the content (a Blob in IndexedDB)
//   doc/<slot>/af/<asset id>   a frame (section 4.1) whose header is
//                              {"size": n, "crc32": n}, with no payload
//
// The facts are a cache: written once the stored copy has been checked
// against its id, and computed again, from the stored copy, where they are
// missing or damaged. A copy is checked against its id when it comes in and
// when it is written to a file, not when a handle is given out for drawing or
// playing.

import type { AssetId } from "@galatsa/core";
import { StorageError, type StorageBackend } from "./backend.ts";
import type { AssetInFile } from "@galatsa/format";
import { CHUNK_BYTES, digestBlob, digestChunks, type AssetDigest } from "./digest.ts";
import type { OpenedFile } from "./files.ts";
import { FRAME_KIND, decodeFrame, encodeFrame } from "./frame.ts";

/** An asset's size and CRC-32, as kept beside it. */
export interface AssetFacts {
  readonly size: number;
  readonly crc32: number;
}

export function encodeAssetFacts(facts: AssetFacts): Uint8Array {
  return encodeFrame(
    FRAME_KIND.assetFacts,
    { size: facts.size, crc32: facts.crc32 },
    new Uint8Array(0),
  );
}

/** The facts in a stored record; null if missing, damaged or of the wrong form. */
export function decodeAssetFacts(bytes: Uint8Array | undefined): AssetFacts | null {
  if (bytes === undefined) return null;
  const frame = decodeFrame(bytes, FRAME_KIND.assetFacts);
  if (frame === null || frame.payload.length !== 0) return null;
  const { size, crc32 } = frame.header;
  if (
    typeof size !== "number" ||
    !Number.isSafeInteger(size) ||
    size < 0 ||
    typeof crc32 !== "number" ||
    !Number.isInteger(crc32) ||
    crc32 < 0 ||
    crc32 > 0xffffffff
  )
    return null;
  return { size, crc32 };
}

/** The bytes under a key, a piece at a time, without reading the rest. */
export async function* storedChunks(
  backend: StorageBackend,
  key: string,
  size: number,
  chunk: number = CHUNK_BYTES,
  control: PieceControl = {},
): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < size; at += chunk) {
    control.signal?.throwIfAborted();
    const piece = await backend.readRange(key, at, Math.min(size, at + chunk));
    if (piece === undefined) throw new StorageError("failed", "A stored asset went away");
    control.progress?.(piece.length);
    yield piece;
    if (piece.length < Math.min(chunk, size - at)) return;
  }
}

/** How a pass over pieces reports and is stopped: bytes as each piece is read. */
export interface PieceControl {
  readonly progress?: (bytes: number) => void;
  readonly signal?: AbortSignal;
}

/** The id, CRC-32 and size of the copy under `key`; null if there is none. */
export async function digestStored(
  backend: StorageBackend,
  key: string,
  control: PieceControl = {},
): Promise<AssetDigest | null> {
  const size = await backend.size(key);
  if (size === undefined) return null;
  return digestChunks(storedChunks(backend, key, size, CHUNK_BYTES, control));
}

/** Where one asset of a document (or of a reusable) is kept. */
export interface AssetKeys {
  readonly asset: string;
  readonly facts: string;
}

/**
 * The asset's facts, if the copy under its key has been checked: read from
 * the record, where it agrees with the stored size; null where the copy is
 * missing or has not been checked.
 */
export async function checkedFacts(
  backend: StorageBackend,
  keys: AssetKeys,
): Promise<AssetFacts | null> {
  const facts = decodeAssetFacts(await backend.read(keys.facts));
  if (facts === null) return null;
  return (await backend.size(keys.asset)) === facts.size ? facts : null;
}

/**
 * Checks the stored copy against its id, a piece at a time, and keeps its
 * facts beside it. A copy that differs is removed, with its facts, and the
 * answer is "damaged"; "missing" if there is none.
 */
export async function checkStored(
  backend: StorageBackend,
  keys: AssetKeys,
  id: AssetId,
  control: PieceControl = {},
): Promise<AssetFacts | "damaged" | "missing"> {
  const digest = await digestStored(backend, keys.asset, control);
  if (digest === null) return "missing";
  if (digest.id !== id) {
    await backend.remove([keys.facts, keys.asset]);
    return "damaged";
  }
  const facts = { size: digest.size, crc32: digest.crc32 };
  await backend.write(keys.facts, encodeAssetFacts(facts));
  return facts;
}

/**
 * A handle to a stored copy that has been checked against its id: one
 * checked when it came in (its facts are kept and agree with its size), or,
 * where that is not known (stored by an earlier version), checked now. A
 * copy that fails is removed; undefined then, and where there is none.
 */
export async function checkedBlob(
  backend: StorageBackend,
  keys: AssetKeys,
  id: AssetId,
): Promise<Blob | undefined> {
  if ((await checkedFacts(backend, keys)) === null) {
    const checked = await checkStored(backend, keys, id);
    if (checked === "damaged" || checked === "missing") return undefined;
  }
  return backend.readBlob(keys.asset);
}

/**
 * Stores an asset (whose id, size and CRC-32 the caller computed from
 * `blob`) under its key, unless an intact copy is there already, and checks
 * the stored copy against the id. A copy that is there but differs (a store
 * that is not atomic stopped in the middle of writing it) is replaced.
 * Throws a StorageError if the store fails or does not keep what it is
 * given; nothing it wrote is then counted as the asset.
 */
export async function storeAsset(
  backend: StorageBackend,
  keys: AssetKeys,
  blob: Blob,
  digest: AssetDigest,
): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const created = await backend.createBlob(keys.asset, blob);
    if (!created) {
      // Two tabs storing the same asset: the one that lost finds it there.
      const facts = await checkedFacts(backend, keys);
      if (facts !== null && facts.size === digest.size && facts.crc32 === digest.crc32)
        return;
    }
    const checked = await checkStored(backend, keys, digest.id);
    if (checked === "missing") continue;
    if (checked !== "damaged") return;
  }
  throw new StorageError("failed", "The store does not keep an asset as it was given");
}

/**
 * Copies an asset from a file being opened into the store, and checks the
 * copy against its id, a piece at a time (docs/adr/0067): the store's own
 * copy is what the document then uses, never a part of the user's file,
 * which changes when the file is written over. A copy that is not the
 * content of its id is removed: "damaged" (the file's copy is). Throws if
 * the store fails, and an "AbortError" when stopped; what was copied of
 * this asset is then removed by the caller with the rest. Progress counts
 * twice the asset's size: the copy and its check.
 */
export async function copyAssetFromFile(
  backend: StorageBackend,
  keys: AssetKeys,
  id: AssetId,
  file: OpenedFile,
  at: AssetInFile,
  control: PieceControl = {},
): Promise<"stored" | "damaged"> {
  if (at.kind === "bytes") {
    // Inflated by the reader (another tool compressed it): small, in memory.
    const blob = new Blob([at.bytes as Uint8Array<ArrayBuffer>]);
    const digest = await digestBlob(blob);
    if (digest.id !== id) return "damaged";
    await storeAsset(backend, keys, blob, digest);
    control.progress?.(at.bytes.length * 2);
    return "stored";
  }
  const range = { start: at.offset, end: at.offset + at.size, id };
  for (let attempt = 0; attempt < 2; attempt++) {
    control.signal?.throwIfAborted();
    if (backend.copyFromFile !== undefined && file.path !== undefined) {
      // The app: copied and checked in one pass, outside the page. Its
      // progress is the bytes copied so far; this one's, those added.
      let told = 0;
      const copied = await backend.copyFromFile(keys.asset, file.path, range, {
        ...(control.signal ? { signal: control.signal } : {}),
        progress: (copiedSoFar) => {
          control.progress?.((copiedSoFar - told) * 2);
          told = copiedSoFar;
        },
      });
      if (copied === "damaged") return "damaged";
      if (copied !== "exists") {
        await backend.write(
          keys.facts,
          encodeAssetFacts({ size: at.size, crc32: copied.crc32 }),
        );
        return "stored";
      }
    } else {
      const blob =
        file.slice !== undefined
          ? file.slice(range.start, range.end)
          : await rangeBlob(file, range.start, range.end);
      const made = await backend.createBlob(keys.asset, blob);
      control.progress?.(at.size);
      if (made) {
        const checked = await checkStored(backend, keys, id, control);
        if (checked === "damaged") return "damaged";
        if (checked !== "missing") return "stored";
        continue;
      }
    }
    // There already (the same asset twice, or another tab): taken if checked.
    const facts = await checkedFacts(backend, keys);
    if (facts !== null && facts.size === at.size) {
      control.progress?.(at.size * 2);
      return "stored";
    }
    const checked = await checkStored(backend, keys, id);
    if (checked !== "damaged" && checked !== "missing") {
      control.progress?.(at.size * 2);
      return "stored";
    }
  }
  throw new StorageError("failed", "The store does not keep an asset as it was given");
}

/** A part of a file without slices, as a Blob made a piece at a time. */
async function rangeBlob(file: OpenedFile, start: number, end: number): Promise<Blob> {
  let blob = new Blob([]);
  for (let at = start; at < end; at += CHUNK_BYTES) {
    const piece = await file.read(at, Math.min(end, at + CHUNK_BYTES));
    blob = new Blob([blob, piece as Uint8Array<ArrayBuffer>]);
  }
  return blob;
}
