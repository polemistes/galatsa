// SPDX-License-Identifier: GPL-3.0-or-later

// The user's own files: where a presentation is opened from and saved to.
// Section 6 of docs/adr/0006-storage.md.

import { FILE_EXTENSION, MIMETYPE } from "@galatsa/format";
import { StorageError } from "./backend.ts";

/** A file the user chose to open. */
export interface FileSource {
  /** The file name, for messages and to find the copy the layer kept of it. */
  readonly name: string;
  read(): Promise<Uint8Array>;
  /**
   * A way back to the file another time, for the list of recent files (a
   * FileSystemFileHandle in a browser); missing where there is none.
   */
  readonly handle?: unknown;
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
}

export function memoryFile(name: string, bytes: Uint8Array | null = null): MemoryFile {
  let tearAt: number | null = null;
  let fail = false;
  // Counts writes, as a file system's modification time would change.
  let written = 0;
  const file: MemoryFile = {
    name,
    bytes,
    canRead: true,
    async stat() {
      return { lastModified: written, size: file.bytes?.length ?? 0 };
    },
    async read() {
      if (!file.bytes) throw new StorageError("failed", "The file does not exist");
      return file.bytes.slice();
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
    tearNextWrite(atByte) {
      tearAt = atByte;
    },
    failNextWrite() {
      fail = true;
    },
  };
  return file;
}
