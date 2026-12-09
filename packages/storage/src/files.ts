// SPDX-License-Identifier: GPL-3.0-or-later

// The user's own files: where a presentation is opened from and saved to.
// Section 6 of docs/adr/0006-storage.md; read and written a piece at a time
// since docs/adr/0067-saving-and-opening-in-pieces.md.

import type { AssetId } from "@galatsa/core";
import {
  FILE_EXTENSION,
  MIMETYPE,
  bytesSource,
  type RandomAccessSource,
} from "@galatsa/format";
import { StorageError } from "./backend.ts";
import { directoryMediaFolder, type MediaFolder } from "./media-folder.ts";

/** A file opened to be read a piece at a time, never whole. */
export interface OpenedFile extends RandomAccessSource {
  /**
   * A part of the file as a Blob, without reading it (a browser's `File`):
   * what an asset is copied into the store from. Missing where the platform
   * has none.
   */
  slice?(start: number, end: number): Blob;
  /**
   * The file's path on the disk, for a store that copies from it itself
   * (the app, `StorageBackend.copyFromFile`). Missing in a browser.
   */
  readonly path?: string;
}

/** A file the user chose to open. */
export interface FileSource {
  /** The file name, for messages and to find the copy the layer kept of it. */
  readonly name: string;
  /** The whole file in one buffer: for small files and tests. `open` is how files are read. */
  read(): Promise<Uint8Array>;
  /** The file, to be read a piece at a time. Where missing, `read` stands in. */
  open?(): Promise<OpenedFile>;
  /**
   * A way back to the file another time, for the list of recent files (a
   * FileSystemFileHandle in a browser); missing where there is none.
   */
  readonly handle?: unknown;
  /**
   * The media folder of this name beside the file (docs/adr/0069), or null
   * if there is none; `create` makes it where it is not there. Missing where
   * the program has no way to a file's neighbours (a browser: the user
   * points the folder out).
   */
  mediaFolder?(name: string, options?: { create?: boolean }): Promise<MediaFolder | null>;
}

/** A source opened, or read whole where it cannot be opened. */
export async function openFileSource(source: FileSource): Promise<OpenedFile> {
  if (source.open !== undefined) return source.open();
  return bytesFile(await source.read());
}

/** Bytes in memory as a file opened for reading (tests, and sources without `open`). */
export function bytesFile(bytes: Uint8Array): OpenedFile {
  return {
    ...bytesSource(bytes),
    slice: (start, end) => new Blob([bytes.slice(start, end) as Uint8Array<ArrayBuffer>]),
  };
}

/** A Blob (a browser's `File`) as a file opened for reading. */
export function blobFile(blob: Blob): OpenedFile {
  return {
    size: blob.size,
    async read(start, end) {
      return new Uint8Array(await blob.slice(start, end).arrayBuffer());
    },
    slice: (start, end) => blob.slice(start, end),
  };
}

/**
 * A file being written a piece at a time. Nothing reaches the file until
 * `close` succeeds; `abort` leaves it as it was (File System Access API: the
 * browser writes to a temporary copy and swaps it in on close).
 */
export interface FileWriter {
  write(data: Uint8Array | Blob): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

/**
 * A part of a file to save, in order: bytes the layer made, or an asset,
 * whose content is in the store (`storeKey`: a target that reads the store
 * itself, the app, copies it from there) or only in the session. `blob`
 * gives a handle to it, for targets that write Blobs.
 */
export type SavePart =
  | { readonly kind: "bytes"; readonly bytes: Uint8Array }
  | {
      readonly kind: "asset";
      readonly id: AssetId;
      readonly size: number;
      readonly crc32: number;
      readonly storeKey: string | null;
      blob(): Promise<Blob>;
    };

/** How far a long save or opening has come, and a way to stop it. */
export interface Progress {
  /** Called now and then with the bytes done so far, of `total`. */
  readonly progress?: (done: number, total: number) => void;
  /** Stops the work; it then rejects with an "AbortError" and changes nothing. */
  readonly signal?: AbortSignal;
}

/**
 * An asset's content in the file is not what its id and CRC-32 say: the copy
 * it came from changed since it was checked (a damaged copy in the store).
 */
export class AssetChangedError extends Error {
  readonly id: AssetId;

  constructor(id: AssetId) {
    super(`The content of ${id} is not what was checked`);
    this.name = "AssetChangedError";
    this.id = id;
  }
}

/**
 * The store did not answer in time when asked for an asset, and there is no
 * other handle to it: the file cannot be written with it. Not the same as an
 * asset the store says it does not have (that one is left out and named).
 */
export class StoreNoAnswerError extends Error {
  readonly id: AssetId;

  constructor(id: AssetId) {
    super(`The store did not answer in time for ${id}`);
    this.name = "StoreNoAnswerError";
    this.id = id;
  }
}

/** What was written reads back differently. */
export class WriteCheckError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "WriteCheckError";
  }
}

/**
 * The file system does not take a file this large (FAT32 takes at most
 * 4 GiB less one byte), as opposed to a disk that is full.
 */
export class FileSystemLimitError extends Error {
  constructor(detail: string, options?: { cause?: unknown }) {
    super(detail, options);
    this.name = "FileSystemLimitError";
  }
}

/** True for the error of work stopped by its AbortSignal. */
export function isAbort(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === "AbortError";
}

/** A file the user chose to save to (and usually to open from). */
export interface FileTarget extends FileSource {
  /**
   * Replaces the file's content, atomically: if the write fails or the program
   * stops in the middle, the file keeps its old content. (File System Access API:
   * the browser writes to a temporary file and swaps it in on close. A desktop
   * file system: a temporary file next to it, flushed, then renamed over it.)
   */
  write(bytes: Uint8Array): Promise<void>;
  /**
   * Replaces the file's content with a blob's, as `write` does, without
   * reading the blob into memory first where the target can (an export,
   * docs/adr/0031-export.md). Where it is missing, the blob's bytes go to
   * `write`.
   */
  writeBlob?(blob: Blob): Promise<void>;
  /**
   * Opens the file to be written a piece at a time, with the same atomicity
   * as `write`. The layer writes a presentation this way, and then reads it
   * back to check it.
   */
  writer?(): Promise<FileWriter>;
  /**
   * Writes a presentation given as parts, checks what was written, and puts
   * it in place, atomically, by itself: the app, whose program copies the
   * assets from the store, so that their bytes never pass through the page.
   * Throws AssetChangedError, WriteCheckError, FileSystemLimitError, an
   * "AbortError" or any other error; the file is then as it was.
   */
  writeParts?(parts: readonly SavePart[], control: Progress): Promise<void>;
  /** False for a target that cannot read back what it wrote, such as a download. */
  readonly canRead: boolean;
  /**
   * When the file last changed and its size, so that a program that saves to
   * it again can tell whether someone else wrote it in between (another
   * window, another program). Missing where the target cannot tell.
   */
  stat?(): Promise<FileStamp>;
  /**
   * Asks for permission to write, if the browser wants it asked. Call it from
   * the user's action, before the save's heavy work: browsers allow the
   * question only shortly after a click. False if it is refused.
   */
  requestWrite?(): Promise<boolean>;
}

/** What tells one state of a file from another, short of reading it. */
export interface FileStamp {
  readonly lastModified: number;
  readonly size: number;
}

/** True if two stamps are of the same state of a file. */
export function sameStamp(a: FileStamp, b: FileStamp): boolean {
  return a.lastModified === b.lastModified && a.size === b.size;
}

/** The parts of the File System Access API used here. */
interface PermissionHandle {
  queryPermission?(descriptor: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor: {
    mode: "read" | "readwrite";
  }): Promise<PermissionState>;
}

async function ensurePermission(
  handle: FileSystemFileHandle,
  mode: "read" | "readwrite",
) {
  const h = handle as FileSystemFileHandle & PermissionHandle;
  if (!h.queryPermission) return;
  if ((await h.queryPermission({ mode })) === "granted") return;
  if (h.requestPermission && (await h.requestPermission({ mode })) === "granted") return;
  throw new StorageError("unavailable", "Permission to the file was not granted");
}

/** A file on disk through the File System Access API (or the origin private file system). */
export function fileHandleTarget(handle: FileSystemFileHandle): FileTarget {
  return {
    name: handle.name,
    canRead: true,
    handle,
    async read() {
      await ensurePermission(handle, "read");
      const file = await handle.getFile();
      return new Uint8Array(await file.arrayBuffer());
    },
    async open() {
      await ensurePermission(handle, "read");
      return blobFile(await handle.getFile());
    },
    async stat() {
      await ensurePermission(handle, "read");
      const file = await handle.getFile();
      return { lastModified: file.lastModified, size: file.size };
    },
    async requestWrite() {
      try {
        await ensurePermission(handle, "readwrite");
        return true;
      } catch {
        return false;
      }
    },
    write: (bytes) => writeHandle(handle, bytes as Uint8Array<ArrayBuffer>),
    writeBlob: (blob) => writeHandle(handle, blob),
    async writer() {
      await ensurePermission(handle, "readwrite");
      const writable = await handle.createWritable({ keepExistingData: false });
      return {
        write: (data) => writable.write(data as Uint8Array<ArrayBuffer> | Blob),
        close: () => writable.close(),
        abort: () => writable.abort(),
      };
    },
  };
}

async function writeHandle(
  handle: FileSystemFileHandle,
  data: Uint8Array<ArrayBuffer> | Blob,
): Promise<void> {
  await ensurePermission(handle, "readwrite");
  const writable = await handle.createWritable({ keepExistingData: false });
  try {
    await writable.write(data);
    await writable.close();
  } catch (error) {
    // Nothing reaches the file until close() succeeds; abort drops the
    // temporary copy.
    await writable.abort().catch(() => {});
    throw error;
  }
}

/** A file the user picked with an upload control (`<input type="file">`). */
export function uploadedFile(file: Blob & { name: string }): FileSource {
  return {
    name: file.name,
    async read() {
      return new Uint8Array(await file.arrayBuffer());
    },
    open: async () => blobFile(file),
  };
}

/**
 * Saving by download, where the File System Access API is missing: every save
 * is a new file in the downloads folder, so nothing is ever overwritten. It
 * cannot read back what it wrote.
 */
export function downloadTarget(name: string, mediaType: string = MIMETYPE): FileTarget {
  const download = (blob: Blob): void => {
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.rel = "noopener";
      document.body.append(link);
      link.click();
      link.remove();
    } finally {
      // Give the browser time to start the download before the URL goes.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
  };
  return {
    name,
    canRead: false,
    async read() {
      throw new StorageError("unavailable", "A download cannot be read back");
    },
    async write(bytes) {
      download(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mediaType }));
    },
    async writeBlob(blob) {
      download(blob.type === mediaType ? blob : new Blob([blob], { type: mediaType }));
    },
  };
}

interface PickerWindow {
  showOpenFilePicker?(options?: unknown): Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?(options?: unknown): Promise<FileSystemFileHandle>;
  showDirectoryPicker?(options?: unknown): Promise<FileSystemDirectoryHandle>;
}

/** A kind of file to save other than a presentation (an export): its media type and name extensions. */
export interface SaveFileType {
  readonly mediaType: string;
  /** Without the dot, as an exporter's file type lists them. */
  readonly extensions: readonly string[];
}

function pickerTypes(description: string, type?: SaveFileType) {
  return [
    {
      description,
      accept:
        type === undefined
          ? { [MIMETYPE]: [FILE_EXTENSION] }
          : { [type.mediaType]: type.extensions.map((e) => `.${e}`) },
    },
  ];
}

/** How long a file chooser's "cancel" waits for a "change" that may follow it. */
const CANCEL_GRACE_MS = 1000;

/**
 * Dialogs a program other than a browser gives (the desktop app, with the
 * system's dialogs): when set, `pickFileToOpen` and `pickFileToSave` use
 * them instead of the browser's.
 */
export interface FilePickers {
  open(typeLabel: string): Promise<FileSource | FileTarget | null>;
  /** The system's dialog to pick a folder of media files (docs/adr/0069). */
  folder?(): Promise<MediaFolder | null>;
  save(
    suggestedName: string,
    typeLabel: string,
    type?: SaveFileType,
  ): Promise<FileTarget | null>;
}

let platformPickers: FilePickers | null = null;

/** Sets the program's own file dialogs (null: the browser's again). */
export function useFilePickers(pickers: FilePickers | null): void {
  platformPickers = pickers;
}

/** True where the browser can open and save files in place (File System Access API). */
export function canSaveInPlace(): boolean {
  if (platformPickers !== null) return true;
  return typeof (globalThis as PickerWindow).showSaveFilePicker === "function";
}

/**
 * Lets the user pick a presentation to open. Uses the File System Access API
 * where there is one (the result can then be saved in place), otherwise an
 * upload control. Must be called from a user action (a click). Resolves to null
 * if the user cancels. `typeLabel` is the translated name of the file type.
 */
export async function pickFileToOpen(
  typeLabel: string,
): Promise<FileSource | FileTarget | null> {
  if (platformPickers !== null) return platformPickers.open(typeLabel);
  const w = globalThis as PickerWindow;
  if (typeof w.showOpenFilePicker === "function") {
    try {
      const [handle] = await w.showOpenFilePicker({ types: pickerTypes(typeLabel) });
      return handle ? fileHandleTarget(handle) : null;
    } catch (error) {
      if ((error as { name?: unknown }).name === "AbortError") return null;
      throw error;
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = `${FILE_EXTENSION},${MIMETYPE}`;
    input.style.display = "none";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      input.remove();
      resolve(file ? uploadedFile(file) : null);
    });
    // A "cancel" can come before the "change" of a file that was chosen
    // (Firefox driven by Playwright does this), so a cancel counts only when
    // no file follows within a moment.
    input.addEventListener("cancel", () => {
      setTimeout(() => {
        if (input.files?.length) return;
        input.remove();
        resolve(null);
      }, CANCEL_GRACE_MS);
    });
    document.body.append(input);
    input.click();
  });
}

/**
 * Lets the user choose where to save. Uses the File System Access API where
 * there is one, otherwise saves by download. Must be called from a user action.
 * Resolves to null if the user cancels. A presentation file unless `type`
 * names another kind.
 */
export async function pickFileToSave(
  suggestedName: string,
  typeLabel: string,
  type?: SaveFileType,
): Promise<FileTarget | null> {
  if (platformPickers !== null)
    return platformPickers.save(suggestedName, typeLabel, type);
  const w = globalThis as PickerWindow;
  if (typeof w.showSaveFilePicker === "function") {
    try {
      return fileHandleTarget(
        await w.showSaveFilePicker({
          suggestedName,
          types: pickerTypes(typeLabel, type),
        }),
      );
    } catch (error) {
      if ((error as { name?: unknown }).name === "AbortError") return null;
      throw error;
    }
  }
  return downloadTarget(suggestedName, type?.mediaType);
}

/** True where the user can pick a folder of media files (the app; Chromium's File System Access API). */
export function canPickMediaFolder(): boolean {
  if (platformPickers !== null) return platformPickers.folder !== undefined;
  return typeof (globalThis as PickerWindow).showDirectoryPicker === "function";
}

/**
 * Lets the user pick the folder of media files beside a presentation file
 * (docs/adr/0069): the system's dialog in the app, the browser's where it
 * has one (Chromium), starting beside `near` where that is a file the
 * browser has a handle to. Must be called from a user action. Resolves to
 * null if the user cancels or there is no way to pick one.
 */
export async function pickMediaFolder(near?: unknown): Promise<MediaFolder | null> {
  if (platformPickers !== null) return (await platformPickers.folder?.()) ?? null;
  const w = globalThis as PickerWindow;
  if (typeof w.showDirectoryPicker !== "function") return null;
  try {
    const handle = await w.showDirectoryPicker({
      mode: "readwrite",
      ...(isHandle(near) ? { startIn: near } : {}),
    });
    return directoryMediaFolder(handle, true);
  } catch (error) {
    if ((error as { name?: unknown }).name === "AbortError") return null;
    // Read only (the user refused writing): a folder that is only read.
    const handle = await w.showDirectoryPicker({ mode: "read" }).catch(() => null);
    return handle === null ? null : directoryMediaFolder(handle, false);
  }
}

function isHandle(value: unknown): value is FileSystemHandle {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    "name" in value &&
    typeof (value as { queryPermission?: unknown }).queryPermission === "function"
  );
}

/** A file in memory, for tests. It can simulate a save torn in the middle. */
export interface MemoryFile extends FileTarget {
  bytes: Uint8Array | null;
  /**
   * The next write stores only the first `atByte` bytes and then fails: a file
   * system without atomic replacement that stopped in the middle of a save.
   */
  tearNextWrite(atByte: number): void;
  /** The next write fails and changes nothing. */
  failNextWrite(): void;
  /**
   * The next write a piece at a time (`writer`) fails after `count` pieces,
   * as a program stopped there would: the file is as it was.
   */
  stopAfterPieces(count: number): void;
  /** The pieces of the last write a piece at a time, as they were given. */
  readonly pieces: readonly (Uint8Array | Blob)[];
}

export function memoryFile(name: string, bytes: Uint8Array | null = null): MemoryFile {
  let tearAt: number | null = null;
  let fail = false;
  let stopAfter: number | null = null;
  // Counts writes, as a file system's modification time would change.
  let written = 0;
  let pieces: (Uint8Array | Blob)[] = [];
  const file: MemoryFile = {
    name,
    bytes,
    canRead: true,
    get pieces() {
      return pieces;
    },
    async stat() {
      return { lastModified: written, size: file.bytes?.length ?? 0 };
    },
    async read() {
      if (!file.bytes) throw new StorageError("failed", "The file does not exist");
      return file.bytes.slice();
    },
    async open() {
      if (!file.bytes) throw new StorageError("failed", "The file does not exist");
      return bytesFile(file.bytes.slice());
    },
    async write(data) {
      await Promise.resolve();
      if (fail) {
        fail = false;
        throw new StorageError("failed", "Simulated write failure");
      }
      if (tearAt !== null) {
        file.bytes = data.slice(0, Math.max(0, Math.min(tearAt, data.length)));
        tearAt = null;
        throw new StorageError("failed", "Simulated torn write");
      }
      file.bytes = data.slice();
      written++;
    },
    async writer() {
      await Promise.resolve();
      // A tear writes in place, as a file system without atomic replacement;
      // otherwise the pieces go to a copy that `close` puts in place.
      const torn = tearAt;
      tearAt = null;
      const failing = fail;
      fail = false;
      const stop = stopAfter;
      stopAfter = null;
      const parts: Uint8Array[] = [];
      let length = 0;
      let done = false;
      pieces = [];
      const joined = (): Uint8Array => {
        const out = new Uint8Array(length);
        let at = 0;
        for (const part of parts) {
          out.set(part, at);
          at += part.length;
        }
        return out;
      };
      return {
        async write(data) {
          if (done) throw new StorageError("failed", "The write has ended");
          if (failing) throw new StorageError("failed", "Simulated write failure");
          if (stop !== null && pieces.length >= stop)
            throw new StorageError("failed", "Simulated stop between pieces");
          pieces.push(data);
          const bytes =
            data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());
          parts.push(bytes.slice());
          length += bytes.length;
          if (torn !== null && length >= torn) {
            done = true;
            file.bytes = joined().slice(0, torn);
            throw new StorageError("failed", "Simulated torn write");
          }
        },
        async close() {
          if (done) throw new StorageError("failed", "The write has ended");
          done = true;
          if (torn !== null) {
            // Torn past its end: all of it is there.
            file.bytes = joined();
            throw new StorageError("failed", "Simulated torn write");
          }
          file.bytes = joined();
          written++;
        },
        async abort() {
          done = true;
        },
      };
    },
    tearNextWrite(atByte) {
      tearAt = atByte;
    },
    failNextWrite() {
      fail = true;
    },
    stopAfterPieces(count) {
      stopAfter = count;
    },
  };
  return file;
}
