// SPDX-License-Identifier: GPL-3.0-or-later

// The folder of media files beside a presentation file (docs/adr/0069-media-
// beside-the-file.md; the format's side is docs/adr/0001, section 8.4). The
// rules that keep the users' work, from the plan:
//
// - A media file is written once, under a temporary name, flushed, read back
//   and checked against its id, and given its name only if the name is free
//   (`add`). Nothing in the folder is ever written over or removed, but for
//   the program's own temporary files (`tidy`); a file that is not what its
//   name says is only given another name (`setAside`).
// - A media file is checked against its id whenever it is written on (into
//   the store, a file or another folder), in the same pass as the copy. At
//   opening only its presence and size are looked at.
//
// Three kinds of folder: the app's (its program does the work, and the
// bytes never pass through the page: apps/desktop), a browser's folder
// handle (Chromium's File System Access API: `directoryMediaFolder`), and
// one in memory for the tests (`memoryFolder`), which can fail at any step.

import type { AssetId } from "@galatsa/core";
import { mediaFileId, mediaFileName } from "@galatsa/format";
import { StorageError, type MediaAddress, type StorageBackend } from "./backend.ts";
import { checkStored, checkedFacts, encodeAssetFacts, type AssetKeys } from "./assets.ts";
import { CHUNK_BYTES, Crc32, Sha256, hex, type AssetDigest } from "./digest.ts";
import type { Progress } from "./files.ts";

/** Where a media file written to a folder comes from. */
export interface MediaContent {
  /** The store's key of a checked copy, where there is one (the app copies from it itself). */
  readonly storeKey?: string | null;
  /** Another folder that has it (the app copies from it itself). */
  readonly folder?: MediaFolder;
  /** A handle to the content, for a folder that writes Blobs. */
  blob(): Promise<Blob>;
}

/** What `add` did. */
export type MediaAdded =
  /** Written, read back and checked, and named. */
  | "added"
  /** The name was taken: nothing was written. The file there may be anything. */
  | "exists";

/** A folder of media files beside a presentation file. */
export interface MediaFolder {
  /** The folder's name, as the presentation file names it. */
  readonly name: string;
  /** Where it is, for messages: a path in the app; the name in a browser. */
  readonly where: string;
  /** False where it can be read but not written (no permission, a read-only disk). */
  readonly writable: boolean;
  /**
   * The media files in it, by asset id, with their sizes; other names are
   * left out. Rejects when the folder cannot be read (gone, moved, no
   * permission).
   */
  list(): Promise<ReadonlyMap<AssetId, number>>;
  /** A handle to a media file, without reading it where the platform can; undefined if it is not there. */
  blob(id: AssetId): Promise<Blob | undefined>;
  /** Its id, CRC-32 and size, read a piece at a time; undefined if it is not there. */
  digest(id: AssetId, control?: Progress): Promise<AssetDigest | undefined>;
  /**
   * An address a player reads it from straight from the folder (the app's
   * server, docs/adr/0068); missing where there is none.
   */
  playFrom?(id: AssetId, mediaType: string): Promise<MediaAddress | undefined>;
  /**
   * Writes a media file: under a temporary name, flushed, read back and
   * checked against `id`, then named if the name is free. Rejects (nothing
   * named; perhaps a temporary file, which `tidy` removes) if anything
   * fails, the content is not `id`'s, or it is stopped.
   */
  add(
    id: AssetId,
    mediaType: string,
    from: MediaContent,
    control?: Progress,
  ): Promise<MediaAdded>;
  /**
   * Gives a media file that is not what its name says a name that shows it
   * (`<name>.damaged`, or `.damaged-2` and on where that is taken), so that
   * a whole copy can be added. Never removes it.
   */
  setAside(id: AssetId): Promise<void>;
  /** Removes temporary files of writes that were stopped (only the program's own). */
  tidy(): Promise<void>;
  /**
   * Copies a media file into the store under `key` itself (the app: the
   * bytes do not pass through the page), checked against its id in the same
   * pass: made (with its CRC-32 and size), "exists" (the key was there),
   * "missing" if it is not in the folder, "damaged" if its content is not
   * its id's (nothing kept). Missing where the store copies through a handle;
   * `copyMediaToStore` does either.
   */
  copyToStore?(
    key: string,
    id: AssetId,
    control?: Progress,
  ): Promise<
    { made: true; crc32: number; size: number } | "exists" | "missing" | "damaged"
  >;
}

/** The suffix of the program's temporary files in the folder. */
const TEMPORARY = ".galatsa-tmp-";

/** A temporary name for a media file being written. */
export function temporaryName(final: string): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return `.${final}${TEMPORARY}${hex(bytes)}`;
}

/** True for a name `temporaryName` makes. */
export function isTemporaryName(name: string): boolean {
  return name.startsWith(".") && name.includes(TEMPORARY);
}

/** The name a damaged media file gets (`setAside`), the first of them that is free. */
export function setAsideName(final: string, taken: (name: string) => boolean): string {
  for (let n = 1; ; n++) {
    const name = n === 1 ? `${final}.damaged` : `${final}.damaged-${n}`;
    if (!taken(name)) return name;
  }
}

/** The id, CRC-32 and size of pieces, read once. */
async function digestOf(
  pieces: AsyncIterable<Uint8Array>,
  control: Progress = {},
  total = 0,
): Promise<AssetDigest> {
  const sha = new Sha256();
  const crc = new Crc32();
  let size = 0;
  for await (const piece of pieces) {
    control.signal?.throwIfAborted();
    sha.update(piece);
    crc.update(piece);
    size += piece.length;
    control.progress?.(size, total);
  }
  return { id: `sha256-${hex(sha.digest())}`, crc32: crc.value(), size };
}

/** A Blob's bytes a piece at a time. */
async function* piecesOf(blob: Blob): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < blob.size; at += CHUNK_BYTES)
    yield new Uint8Array(
      await blob.slice(at, Math.min(blob.size, at + CHUNK_BYTES)).arrayBuffer(),
    );
}

/** The content of a media file is not its name's. */
export class MediaFileDamagedError extends Error {
  readonly id: AssetId;

  constructor(id: AssetId) {
    super(`The media file of ${id} is not what its name says`);
    this.name = "MediaFileDamagedError";
    this.id = id;
  }
}

/**
 * Copies a media file into the store through a handle, where the folder has
 * no copy of its own: the store takes the handle, and the stored copy is
 * checked against the id. "damaged" removes the stored copy again.
 */
export async function copyMediaToStore(
  folder: MediaFolder,
  backend: StorageBackend,
  keys: AssetKeys,
  id: AssetId,
  control: Progress = {},
): Promise<"stored" | "missing" | "damaged"> {
  if (folder.copyToStore !== undefined) {
    const copied = await folder.copyToStore(keys.asset, id, control);
    if (copied === "missing" || copied === "damaged") return copied;
    if (copied !== "exists") {
      await backend.write(
        keys.facts,
        encodeAssetFacts({ size: copied.size, crc32: copied.crc32 }),
      );
      return "stored";
    }
    // There already: checked when it came in, or now.
    if ((await checkedFacts(backend, keys)) !== null) return "stored";
    const checked = await checkStored(
      backend,
      keys,
      id,
      control.signal ? { signal: control.signal } : {},
    );
    return checked === "damaged"
      ? "damaged"
      : checked === "missing"
        ? "missing"
        : "stored";
  }
  const blob = await folder.blob(id);
  if (blob === undefined) return "missing";
  control.signal?.throwIfAborted();
  await backend.createBlob(keys.asset, blob);
  const checked = await checkStored(backend, keys, id, {
    ...(control.signal ? { signal: control.signal } : {}),
    ...(control.progress
      ? { progress: (bytes: number) => control.progress?.(bytes, blob.size) }
      : {}),
  });
  if (checked === "missing")
    throw new StorageError("failed", "The store did not keep it");
  return checked === "damaged" ? "damaged" : "stored";
}

// --- A folder made of a few operations: memory and a browser's handle ----------

/** The operations `opsFolder` needs of a folder. */
interface FolderOps {
  names(): Promise<string[]>;
  size(name: string): Promise<number | undefined>;
  file(name: string): Promise<Blob | undefined>;
  /** Writes a new file under `name` from pieces; resolves once it is flushed. */
  write(name: string, pieces: AsyncIterable<Uint8Array>): Promise<void>;
  /** Renames, only if `to` is free: false (nothing changed) if it is taken. */
  rename(from: string, to: string): Promise<boolean>;
  /** Removes one of the program's temporary files. */
  removeTemporary(name: string): Promise<void>;
}

function opsFolder(
  name: string,
  where: string,
  writable: boolean,
  ops: FolderOps,
): MediaFolder {
  const nameOf = async (id: AssetId): Promise<string | undefined> =>
    (await ops.names()).find((n) => mediaFileId(n) === id);
  const folder: MediaFolder = {
    name,
    where,
    writable,
    async list() {
      const out = new Map<AssetId, number>();
      for (const n of await ops.names()) {
        const id = mediaFileId(n);
        if (id === null || out.has(id)) continue;
        const size = await ops.size(n);
        if (size !== undefined) out.set(id, size);
      }
      return out;
    },
    async blob(id) {
      const n = await nameOf(id);
      return n === undefined ? undefined : ops.file(n);
    },
    async digest(id, control = {}) {
      const blob = await folder.blob(id);
      if (blob === undefined) return undefined;
      return digestOf(piecesOf(blob), control, blob.size);
    },
    async add(id, mediaType, from, control = {}) {
      const final = mediaFileName(id, mediaType);
      if ((await nameOf(id)) !== undefined) return "exists";
      const blob = await from.blob();
      const temp = temporaryName(final);
      // Written while its id is made: a copy that is not the id's never
      // gets the name.
      const sha = new Sha256();
      let done = 0;
      const total = blob.size * 2;
      async function* hashed(): AsyncGenerator<Uint8Array> {
        for await (const piece of piecesOf(blob)) {
          control.signal?.throwIfAborted();
          sha.update(piece);
          done += piece.length;
          control.progress?.(done, total);
          yield piece;
        }
      }
      await ops.write(temp, hashed());
      if (`sha256-${hex(sha.digest())}` !== id) throw new MediaFileDamagedError(id);
      // Read back as it stands in the folder.
      const back = await ops.file(temp);
      if (back === undefined)
        throw new StorageError("failed", "The written file went away");
      const read = await digestOf(piecesOf(back), {
        ...(control.signal ? { signal: control.signal } : {}),
        progress: (bytes) => control.progress?.(done + bytes, total),
      });
      if (read.id !== id || read.size !== blob.size) throw new MediaFileDamagedError(id);
      control.signal?.throwIfAborted();
      if (!(await ops.rename(temp, final))) {
        await ops.removeTemporary(temp).catch(() => {});
        return "exists";
      }
      return "added";
    },
    async setAside(id) {
      const n = await nameOf(id);
      if (n === undefined) return;
      const taken = new Set(await ops.names());
      const to = setAsideName(n, (x) => taken.has(x));
      if (!(await ops.rename(n, to)))
        throw new StorageError("failed", "The damaged file could not be set aside");
    },
    async tidy() {
      for (const n of await ops.names())
        if (isTemporaryName(n)) await ops.removeTemporary(n).catch(() => {});
    },
  };
  return folder;
}

// --- In memory, for tests -----------------------------------------------------

/** A media folder in memory, for tests, with ways to make it fail. */
export interface MemoryFolder extends MediaFolder {
  /** Its files by name. */
  readonly files: Map<string, Uint8Array>;
  /** The folder is gone (moved, deleted, a stick taken out): everything rejects. */
  gone: boolean;
  /** Writes fail. */
  readOnly: boolean;
  /**
   * The next write stops after `count` pieces (a program stopped there): the
   * temporary file holds what came, and nothing more happens.
   */
  stopAfterPieces(count: number): void;
  /** The next write keeps a changed byte (a disk's fault): the read back finds it. */
  damageNextWrite(): void;
  /** The names given to `rename`, in order: from, to. */
  readonly renames: [string, string][];
}

export function memoryFolder(name: string, where = name): MemoryFolder {
  const files = new Map<string, Uint8Array>();
  const renames: [string, string][] = [];
  let stopAfter: number | null = null;
  let damage = false;
  const check = () => {
    if (state.gone) throw new StorageError("unavailable", "The folder is gone");
  };
  const ops: FolderOps = {
    async names() {
      check();
      return [...files.keys()].sort();
    },
    async size(n) {
      check();
      return files.get(n)?.length;
    },
    async file(n) {
      check();
      const bytes = files.get(n);
      return bytes === undefined
        ? undefined
        : new Blob([bytes.slice() as Uint8Array<ArrayBuffer>]);
    },
    async write(n, pieces) {
      check();
      if (state.readOnly)
        throw new StorageError("unavailable", "The folder is read-only");
      const stop = stopAfter;
      stopAfter = null;
      const spoil = damage;
      damage = false;
      let count = 0;
      const parts: Uint8Array[] = [];
      const keep = () => {
        const length = parts.reduce((sum, p) => sum + p.length, 0);
        const out = new Uint8Array(length);
        let at = 0;
        for (const p of parts) {
          out.set(p, at);
          at += p.length;
        }
        files.set(n, out);
        return out;
      };
      for await (const piece of pieces) {
        if (stop !== null && count >= stop) {
          keep();
          throw new StorageError("failed", "Simulated stop between pieces");
        }
        parts.push(piece.slice());
        count++;
        keep();
      }
      const out = keep();
      if (spoil && out.length > 0) out[out.length >> 1]! ^= 0xff;
    },
    async rename(from, to) {
      check();
      if (state.readOnly)
        throw new StorageError("unavailable", "The folder is read-only");
      if (files.has(to)) return false;
      const bytes = files.get(from);
      if (bytes === undefined) throw new StorageError("failed", "No such file");
      files.delete(from);
      files.set(to, bytes);
      renames.push([from, to]);
      return true;
    },
    async removeTemporary(n) {
      check();
      if (!isTemporaryName(n)) throw new Error(`Never removes ${n}`);
      files.delete(n);
    },
  };
  const base = opsFolder(name, where, true, ops);
  const state: MemoryFolder = {
    ...base,
    get writable() {
      return !state.readOnly && !state.gone;
    },
    files,
    gone: false,
    readOnly: false,
    renames,
    stopAfterPieces(count) {
      stopAfter = count;
    },
    damageNextWrite() {
      damage = true;
    },
  };
  return state;
}

// --- A browser's folder handle (Chromium) -------------------------------------

/** The parts of the File System Access API's folder handle used here. */
interface DirectoryHandle {
  readonly name: string;
  keys?(): AsyncIterable<string>;
  values?(): AsyncIterable<{ kind: string; name: string }>;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileSystemFileHandle>;
  removeEntry(name: string): Promise<void>;
  queryPermission?(descriptor: { mode: "read" | "readwrite" }): Promise<PermissionState>;
}

interface MovableHandle {
  move?(name: string): Promise<void>;
}

/**
 * A folder the user chose in a browser that has the File System Access API
 * (Chromium; docs/adr/0069). `writable` is the permission asked for when it
 * was chosen.
 */
export function directoryMediaFolder(
  handle: FileSystemDirectoryHandle,
  writable: boolean,
): MediaFolder {
  const dir = handle as unknown as DirectoryHandle;
  const exists = async (name: string): Promise<boolean> => {
    try {
      await dir.getFileHandle(name);
      return true;
    } catch (error) {
      if ((error as { name?: unknown }).name === "NotFoundError") return false;
      // A folder of that name, or no permission: taken.
      return true;
    }
  };
  const ops: FolderOps = {
    async names() {
      const out: string[] = [];
      if (dir.values !== undefined) {
        for await (const entry of dir.values())
          if (entry.kind === "file") out.push(entry.name);
      } else if (dir.keys !== undefined) {
        for await (const name of dir.keys()) out.push(name);
      }
      return out.sort();
    },
    async size(name) {
      return (await ops.file(name))?.size;
    },
    async file(name) {
      try {
        return await (await dir.getFileHandle(name)).getFile();
      } catch {
        return undefined;
      }
    },
    async write(name, pieces) {
      const file = await dir.getFileHandle(name, { create: true });
      const writable = await file.createWritable({ keepExistingData: false });
      try {
        for await (const piece of pieces)
          await writable.write(piece as Uint8Array<ArrayBuffer>);
        // The browser puts the written copy in place on close.
        await writable.close();
      } catch (error) {
        await writable.abort().catch(() => {});
        throw error;
      }
    },
    async rename(from, to) {
      // The browser's move writes over a file of that name: looked for
      // first, so that nothing is written over (the gap between the two is
      // the one place two programs writing the same folder could meet).
      if (await exists(to)) return false;
      const file = (await dir.getFileHandle(from)) as unknown as MovableHandle;
      if (typeof file.move !== "function")
        throw new StorageError("unavailable", "This browser cannot rename a file");
      await file.move(to);
      return true;
    },
    async removeTemporary(name) {
      if (!isTemporaryName(name)) throw new Error(`Never removes ${name}`);
      await dir.removeEntry(name);
    },
  };
  return opsFolder(handle.name, handle.name, writable, ops);
}
