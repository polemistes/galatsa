// SPDX-License-Identifier: GPL-3.0-or-later

// The place where the storage layer keeps its working copies: a small key-value
// store of byte arrays, and of assets of any size, which are read and written a
// piece at a time. See docs/adr/0006-storage.md, section 3.

/**
 * A key-value store of byte arrays. Keys are short ASCII strings made of
 * lowercase letters, digits, "-", "_", "." and "/" (so that a file system
 * backend can map them to paths).
 *
 * The storage layer relies on exactly these guarantees:
 *
 * - `write` is atomic per key: a reader sees the old bytes or the new bytes, never
 *   a mix, also when the program stops in the middle. (IndexedDB: one
 *   transaction. A desktop file system: write a temporary file, flush it, rename
 *   it over the old one.)
 * - `create` is atomic per key, and checks that the key is absent in the same
 *   step. (IndexedDB: `add` in one transaction. A file system: write a temporary
 *   file, then hard-link it to the final name, which fails if the name exists.)
 * - A write that has resolved is durable, as far as the platform allows.
 *
 * Nothing needs to be atomic across keys: the layer orders its writes so that a
 * stop between two of them leaves only redundant data (section 4 of the ADR).
 */
export interface StorageBackend {
  /** A name for diagnosis and for naming cross-tab channels and locks. */
  readonly name: string;
  /** The bytes under `key`, or undefined if there are none. */
  read(key: string): Promise<Uint8Array | undefined>;
  /** Every key that starts with `prefix`, sorted by UTF-16 code units. */
  list(prefix: string): Promise<string[]>;
  /** Stores `bytes` under `key`, replacing what was there, atomically. */
  write(key: string, bytes: Uint8Array): Promise<void>;
  /**
   * Stores `bytes` under `key` only if the key is absent, atomically with that
   * check. Returns false (and changes nothing) if the key was present.
   */
  create(key: string, bytes: Uint8Array): Promise<boolean>;
  /** Removes the keys. Keys that are not there are ignored. */
  remove(keys: readonly string[]): Promise<void>;
  /**
   * A handle to what is under `key`, or undefined if there is nothing. Where
   * `blobHandles` is true, the Blob refers to the stored copy and holding it
   * costs no memory (IndexedDB keeps it in a file); elsewhere it is built in
   * memory, a piece at a time, and should be let go of when no longer used.
   * Its media type is empty.
   */
  readBlob(key: string): Promise<Blob | undefined>;
  /**
   * Stores the content of `blob` under `key` only if the key is absent, with
   * the same guarantees as `create`, for content of any size: the blob is
   * read a piece at a time, never whole into one buffer. Returns false (and
   * changes nothing) if the key was present.
   */
  createBlob(key: string, blob: Blob): Promise<boolean>;
  /** The number of bytes under `key`, without reading them; undefined if absent. */
  size(key: string): Promise<number | undefined>;
  /**
   * The bytes from `start` up to (not including) `end` under `key`, without
   * reading the rest; fewer if the value is shorter, undefined if absent.
   */
  readRange(key: string, start: number, end: number): Promise<Uint8Array | undefined>;
  /** True if a Blob from `readBlob` refers to the stored copy (see there). */
  readonly blobHandles: boolean;
  /**
   * Copies a part of a file the user chose (its `path`, from `start` up to
   * `end`) to `key` if the key is absent, as `createBlob` does, reading the
   * file itself rather than through the page (the app,
   * docs/adr/0067-saving-and-opening-in-pieces.md). The SHA-256 and CRC-32
   * are worked out in the same pass, and the copy is kept only if it is the
   * content of `id`: "damaged" (nothing kept) if it is not, "exists" if the
   * key was there (nothing changed). `progress` gets the bytes copied so far;
   * `signal` stops the copy, which then keeps nothing. Missing where the
   * backend cannot read the user's files.
   */
  copyFromFile?(
    key: string,
    path: string,
    range: { readonly start: number; readonly end: number; readonly id: string },
    control?: {
      readonly progress?: (copied: number) => void;
      readonly signal?: AbortSignal;
    },
  ): Promise<{ readonly made: true; readonly crc32: number } | "exists" | "damaged">;
  /**
   * Copies the asset under `from` to `to` if `to` is absent, checking it
   * against its id as it passes, without the page holding it: a copy of a
   * presentation in the store (a version, a template). "damaged": the bytes
   * are not what `id` names, and nothing was made; "missing": `from` is
   * absent. Optional: the app has it (docs/adr/0067); elsewhere the asset
   * is copied through a handle (`readBlob`).
   */
  copyKey?(
    from: string,
    to: string,
    id: string,
  ): Promise<
    | { readonly made: true; readonly crc32: number; readonly size: number }
    | "exists"
    | "damaged"
    | "missing"
  >;
  /**
   * An address a media element can play the content under `key` from,
   * straight from where it is stored, as `mediaType`; undefined if the key
   * is absent. `release` gives the address up when no player uses it.
   * Optional: the app has it (docs/adr/0068-playing-from-the-disk.md);
   * elsewhere players get a handle (`readBlob`).
   */
  playFrom?(key: string, mediaType: string): Promise<MediaAddress | undefined>;
  /** Releases connections. The backend is not used afterwards. */
  close?(): void;
}

/** An address a video or a sound is played from (`playFrom`). */
export interface MediaAddress {
  readonly url: string;
  release(): void;
}

/** Why a backend operation failed. */
export type StorageErrorKind =
  /** The browser or the disk has no room left. */
  | "full"
  /** The store cannot be used at all (blocked, private mode, no permission). */
  | "unavailable"
  /** Anything else. */
  | "failed";

/** An error from a backend, with a kind the layer can tell the user about. */
export class StorageError extends Error {
  readonly kind: StorageErrorKind;

  constructor(kind: StorageErrorKind, detail: string, options?: { cause?: unknown }) {
    super(detail, options);
    this.name = "StorageError";
    this.kind = kind;
  }
}

/** The kind of any error thrown by a backend. */
export function errorKind(error: unknown): StorageErrorKind {
  if (error instanceof StorageError) return error.kind;
  const name = (error as { name?: unknown } | null)?.name;
  if (name === "QuotaExceededError") return "full";
  if (name === "InvalidStateError" || name === "SecurityError") return "unavailable";
  return "failed";
}

const KEY_PATTERN = /^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/;

/** Throws unless `key` is a valid key (see StorageBackend). */
export function checkKey(key: string): void {
  if (key.length > 200 || !KEY_PATTERN.test(key) || key.split("/").includes("..")) {
    throw new StorageError("failed", `Invalid storage key: ${JSON.stringify(key)}`);
  }
}
