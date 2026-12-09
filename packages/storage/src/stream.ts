// SPDX-License-Identifier: GPL-3.0-or-later

// A presentation written to the user's file a piece at a time, and read back
// and checked a piece at a time (docs/adr/0067-saving-and-opening-in-pieces.md):
// no asset is ever read whole into one buffer to be saved or checked.
//
// Writing: the parts of the plan go to the target in order; an asset read
// from its handle a piece at a time, its CRC-32 made on the way and compared
// before the file is put in place. Checking, in one pass
// over the file: the bytes the layer made are compared byte for byte, and the
// CRC-32 of each asset as it stands in the file is compared with the one kept
// since it came in. A target that does both itself (the app) gets the parts.

import { Crc32, type RandomAccessSource } from "@galatsa/format";
import { CHUNK_BYTES, Sha256, hex } from "./digest.ts";
import {
  AssetChangedError,
  FileSystemLimitError,
  WriteCheckError,
  isAbort,
  openFileSource,
  type FileTarget,
  type Progress,
  type SavePart,
} from "./files.ts";

/**
 * The largest file FAT32 takes: 4 GiB less one byte (Microsoft,
 * "File system functionality comparison", see docs/adr/0067).
 */
export const FAT32_MAX_FILE = 0xffffffff;

/** How many bytes the parts make. */
export function partsSize(parts: readonly SavePart[]): number {
  let size = 0;
  for (const part of parts) size += part.kind === "bytes" ? part.bytes.length : part.size;
  return size;
}

/**
 * Writes the parts to the target, a piece at a time, and checks what was
 * written by reading it back, where the target can be read. Progress counts
 * the writing and the checking: twice the file's size in all. Throws
 * AssetChangedError when an asset in the file is not what its CRC-32 says
 * (its copy changed since it was checked), WriteCheckError when the file
 * reads back differently, FileSystemLimitError when the file system will
 * not take a file this large, and an "AbortError" when stopped.
 */
export async function writeFileParts(
  target: FileTarget,
  parts: readonly SavePart[],
  control: Progress = {},
): Promise<void> {
  const total = partsSize(parts);
  if (target.writeParts !== undefined) return target.writeParts(parts, control);
  const report = (done: number): void => control.progress?.(done, total * 2);
  const signal = control.signal;
  if (target.writer !== undefined) {
    signal?.throwIfAborted();
    const writer = await target.writer();
    let done = 0;
    try {
      for (const part of parts) {
        signal?.throwIfAborted();
        if (part.kind === "bytes") {
          await writeAt(writer.write(part.bytes), done, part.bytes.length);
          done += part.bytes.length;
        } else {
          // Read here, a piece at a time, so that its CRC-32 is made on the
          // way: a copy that changed since it was checked is found before
          // close(), and the writer is aborted with the old file in place.
          const blob = await part.blob();
          if (blob.size !== part.size) throw new AssetChangedError(part.id);
          const crc = new Crc32();
          for (let at = 0; at < part.size; at += CHUNK_BYTES) {
            signal?.throwIfAborted();
            const end = Math.min(part.size, at + CHUNK_BYTES);
            const piece = new Uint8Array(await blob.slice(at, end).arrayBuffer());
            if (piece.length !== end - at) throw new AssetChangedError(part.id);
            crc.update(piece);
            await writeAt(writer.write(piece), done, end - at);
            done += end - at;
            report(done);
          }
          if (crc.value() !== part.crc32) throw new AssetChangedError(part.id);
        }
        report(done);
      }
      signal?.throwIfAborted();
      await writer.close();
    } catch (error) {
      // Nothing reaches the file until close() succeeds.
      await writer.abort().catch(() => {});
      throw error;
    }
  } else {
    // No way to write a piece at a time (a download): one Blob of the parts,
    // of handles and bytes, which the browser reads itself. A download
    // cannot be read back, so each asset's handle is read through first, a
    // piece at a time, and its CRC-32 compared with the plan's: a copy that
    // changed since it was checked never goes out in the file.
    const pieces: (Uint8Array<ArrayBuffer> | Blob)[] = [];
    let checked = 0;
    for (const part of parts) {
      if (part.kind === "bytes") {
        pieces.push(part.bytes as Uint8Array<ArrayBuffer>);
        continue;
      }
      const blob = await part.blob();
      if (blob.size !== part.size) throw new AssetChangedError(part.id);
      const crc = new Crc32();
      for (let at = 0; at < part.size; at += CHUNK_BYTES) {
        signal?.throwIfAborted();
        const end = Math.min(part.size, at + CHUNK_BYTES);
        crc.update(new Uint8Array(await blob.slice(at, end).arrayBuffer()));
        checked += end - at;
        report(checked);
      }
      if (crc.value() !== part.crc32) throw new AssetChangedError(part.id);
      pieces.push(blob);
    }
    const blob = new Blob(pieces);
    signal?.throwIfAborted();
    if (target.writeBlob !== undefined) await target.writeBlob(blob);
    else await target.write(new Uint8Array(await blob.arrayBuffer()));
  }
  report(total);
  if (!target.canRead) return;
  const file = await openFileSource(target);
  await checkWritten(file, parts, (checked) => report(total + checked));
}

/** A write that failed where the file reached 4 GiB is the file system's limit. */
async function writeAt(write: Promise<void>, at: number, length: number): Promise<void> {
  try {
    await write;
  } catch (error) {
    if (!isAbort(error) && at <= FAT32_MAX_FILE && at + length > FAT32_MAX_FILE)
      throw new FileSystemLimitError("The file system does not take the file", {
        cause: error,
      });
    throw error;
  }
}

/**
 * Reads the file through, a piece at a time, and compares it with the parts:
 * bytes for bytes, and each asset's CRC-32 with the one it was planned with.
 */
export async function checkWritten(
  file: RandomAccessSource,
  parts: readonly SavePart[],
  progress: (checked: number) => void = () => {},
): Promise<void> {
  const total = partsSize(parts);
  if (file.size !== total)
    throw new WriteCheckError(`The file is ${file.size} bytes, not ${total}`);
  let at = 0;
  for (const part of parts) {
    if (part.kind === "bytes") {
      for (let from = 0; from < part.bytes.length; from += CHUNK_BYTES) {
        const end = Math.min(part.bytes.length, from + CHUNK_BYTES);
        const read = await file.read(at + from, at + end);
        if (!sameBytes(read, part.bytes.subarray(from, end)))
          throw new WriteCheckError(`The file differs at ${at + from}`);
        progress(at + end);
      }
      at += part.bytes.length;
    } else {
      const crc = new Crc32();
      for (let from = 0; from < part.size; from += CHUNK_BYTES) {
        const end = Math.min(part.size, from + CHUNK_BYTES);
        crc.update(await file.read(at + from, at + end));
        progress(at + end);
      }
      if (crc.value() !== part.crc32) throw new AssetChangedError(part.id);
      at += part.size;
    }
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * What tells a file from another without its assets' content: the SHA-256
 * (hex) of the bytes the layer made, in order. The directory names each
 * asset by its content (its id) and holds its CRC-32, so two files with
 * the same parts hold the same presentation.
 */
export function skeletonHash(parts: readonly SavePart[]): string {
  const sha = new Sha256();
  for (const part of parts) if (part.kind === "bytes") sha.update(part.bytes);
  return hex(sha.digest());
}

/**
 * The same hash of a file read from the disk: every byte but those of the
 * assets located in it (`assets`: where each one's content is), a piece at
 * a time.
 */
export async function fileSkeletonHash(
  file: RandomAccessSource,
  assets: readonly { readonly offset: number; readonly size: number }[],
): Promise<string> {
  const sha = new Sha256();
  const ranges = [...assets].sort((a, b) => a.offset - b.offset);
  let at = 0;
  const take = async (end: number): Promise<void> => {
    for (; at < end;) {
      const to = Math.min(end, at + CHUNK_BYTES);
      sha.update(await file.read(at, to));
      at = to;
    }
  };
  for (const range of ranges) {
    if (range.offset < at) continue;
    await take(range.offset);
    at = range.offset + range.size;
  }
  await take(file.size);
  return hex(sha.digest());
}
