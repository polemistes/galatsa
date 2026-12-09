// SPDX-License-Identifier: GPL-3.0-or-later

// Exports of several files (docs/adr/0031-export.md; the exporter declares
// `output: "files"`): what the exporter writes to each file is collected as
// for one file, and only a finished export is saved. One file is saved as
// that file; several go into a new folder where the browser lets the
// program write one (the File System Access API's `showDirectoryPicker`,
// Chromium), else into one ZIP file, which every browser can download.
//
// The ZIP file is written here, from the specification (PKWARE, APPNOTE.TXT,
// version 6.3.10, sections 4.3 and 4.4): each file stored as it is (method
// 0), since pictures are compressed already, its name in UTF-8 (bit 11), a
// central directory and its end record. No ZIP64: a file of the set, or the
// whole, of 4 GiB or more, or more than 65535 files, is refused.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 of the bytes, continuing from `crc` (the ZIP and PNG CRC). */
export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++)
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

/** One finished file of a set. */
export interface CollectedFile {
  readonly name: string;
  readonly blob: Blob;
  readonly size: number;
  /**
   * Its CRC-32 (for a ZIP file); undefined where a Blob was written into it
   * unread, and then found by `withCrc` only when a ZIP file is made.
   */
  readonly crc: number | undefined;
}

/** Where one file's bytes are gathered (the host's `BlobCollector`). */
export interface Collector {
  add(chunk: Uint8Array | Blob): void;
  readonly size: number;
  blob(): Blob;
}

/** Collects the files of an export of several, each into a blob of its own. */
export class FileSet {
  readonly #files: { name: string; collector: Collector; crc: number | undefined }[] = [];
  readonly #names = new Set<string>();
  readonly #type: (name: string) => string;
  readonly #collector: (type: string) => Collector;

  /** `type` gives a file's media type from its name; `collector` gathers its bytes. */
  constructor(type: (name: string) => string, collector: (type: string) => Collector) {
    this.#type = type;
    this.#collector = collector;
  }

  /**
   * Starts a file; `write` adds to it. A name that is not a plain file name,
   * or one the set has already (whatever its case: a file system may not
   * tell them apart), is refused.
   */
  add(name: string): { write(chunk: Uint8Array): void; writeBlob(blob: Blob): void } {
    if (typeof name !== "string" || !isPlainName(name))
      throw new Error(`"${String(name)}" is not a file name an export may use`);
    const key = name.normalize("NFC").toLowerCase();
    if (this.#names.has(key)) throw new Error(`The export has a file "${name}" already`);
    this.#names.add(key);
    const entry: { name: string; collector: Collector; crc: number | undefined } = {
      name,
      collector: this.#collector(this.#type(name)),
      crc: 0,
    };
    this.#files.push(entry);
    return {
      write(chunk) {
        entry.collector.add(chunk);
        if (entry.crc !== undefined) entry.crc = crc32(chunk, entry.crc);
      },
      // A Blob goes in unread (an asset's handle, docs/adr/0067): its CRC is
      // found only if a ZIP file is made.
      writeBlob(blob) {
        entry.collector.add(blob);
        entry.crc = undefined;
      },
    };
  }

  get count(): number {
    return this.#files.length;
  }

  /** The bytes of every file together. */
  get size(): number {
    return this.#files.reduce((sum, f) => sum + f.collector.size, 0);
  }

  /** The files, in the order they were started. */
  files(): CollectedFile[] {
    return this.#files.map((f) => ({
      name: f.name,
      blob: f.collector.blob(),
      size: f.collector.size,
      crc: f.crc,
    }));
  }
}

/** The bytes read at a time for a CRC-32 of a Blob. */
const CRC_PIECE_BYTES = 4 * 1024 * 1024;

/**
 * The files with their CRC-32, read from their Blobs a piece at a time
 * where it is not known (a Blob was written into them unread).
 */
export async function withCrc(
  files: readonly CollectedFile[],
  signal?: AbortSignal,
): Promise<CollectedFile[]> {
  const out: CollectedFile[] = [];
  for (const file of files) {
    if (file.crc !== undefined) {
      out.push(file);
      continue;
    }
    let crc = 0;
    for (let at = 0; at < file.size; at += CRC_PIECE_BYTES) {
      signal?.throwIfAborted();
      const piece = file.blob.slice(at, Math.min(file.size, at + CRC_PIECE_BYTES));
      crc = crc32(new Uint8Array(await piece.arrayBuffer()), crc);
    }
    out.push({ ...file, crc });
  }
  return out;
}

/** Characters no file name may hold on one of the systems the program runs on. */
const NOT_IN_NAMES = /[\\/:*?"<>|\p{Cc}]/u;

/**
 * A plain file name: not empty, no folder, none of the characters a file
 * system refuses, no dot or space at either end, at most 200 characters.
 */
export function isPlainName(name: string): boolean {
  return (
    name.length > 0 &&
    [...name].length <= 200 &&
    !NOT_IN_NAMES.test(name) &&
    !/^[\s.]|[\s.]$/u.test(name)
  );
}

// ---------------------------------------------------------------------------
// ZIP
// ---------------------------------------------------------------------------

/** The largest a ZIP file without ZIP64 records: sizes and offsets are 32-bit. */
const ZIP_MAX = 0xffffffff;
/** The most entries a ZIP file without ZIP64 records holds. */
const ZIP_MAX_ENTRIES = 0xffff;

/** A date and time as MS-DOS writes them (local time, two seconds' steps, from 1980). */
export function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** Thrown when a set of files is too large for a ZIP file without ZIP64. */
export class ZipTooLargeError extends RangeError {
  constructor() {
    super("The files are too large or too many for a ZIP file");
    this.name = "ZipTooLargeError";
  }
}

/**
 * The files as one ZIP file, each stored as it is. The blob refers to the
 * files' blobs; nothing is copied but the headers. Every file's CRC-32 must
 * be known (`withCrc`).
 */
export function zipFiles(files: readonly CollectedFile[], when = new Date()): Blob {
  if (files.length > ZIP_MAX_ENTRIES) throw new ZipTooLargeError();
  const { time, date } = dosDateTime(when);
  const encoder = new TextEncoder();
  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    if (file.size >= ZIP_MAX) throw new ZipTooLargeError();
    const crc = file.crc;
    if (crc === undefined) throw new Error(`No CRC-32 for "${file.name}": see withCrc`);
    // Local file header (4.3.7).
    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true); // version needed: 2.0
    l.setUint16(6, 0x0800, true); // the name is UTF-8
    l.setUint16(8, 0, true); // stored
    l.setUint16(10, time, true);
    l.setUint16(12, date, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, file.size, true);
    l.setUint32(22, file.size, true);
    l.setUint16(26, name.length, true);
    l.setUint16(28, 0, true);
    local.set(name, 30);
    // Central directory header (4.3.12).
    const entry = new Uint8Array(46 + name.length);
    const c = new DataView(entry.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true); // made by: 2.0, MS-DOS attributes
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, file.size, true);
    c.setUint32(24, file.size, true);
    c.setUint16(28, name.length, true);
    // Extra field, comment, disk, internal and external attributes: none.
    c.setUint32(42, offset, true);
    entry.set(name, 46);
    central.push(entry);
    parts.push(local, file.blob);
    offset += local.length + file.size;
    if (offset >= ZIP_MAX) throw new ZipTooLargeError();
  }
  const centralSize = central.reduce((sum, e) => sum + e.length, 0);
  if (offset + centralSize >= ZIP_MAX) throw new ZipTooLargeError();
  // End of central directory record (4.3.16).
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(12, centralSize, true);
  e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}

// ---------------------------------------------------------------------------
// A folder
// ---------------------------------------------------------------------------

/** What the export host needs of a folder the user chose (a FileSystemDirectoryHandle). */
export interface FolderTarget {
  readonly name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FolderTarget>;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<{
    createWritable(): Promise<{
      write(data: Blob): Promise<void>;
      close(): Promise<void>;
      abort?(): Promise<void>;
    }>;
  }>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
}

/** Asks the user for a folder to save into; null when the user chose none. */
export type FolderPicker = () => Promise<FolderTarget | null>;

/**
 * The browser's folder dialog (`showDirectoryPicker`, with leave to write),
 * where there is one (Chromium); undefined elsewhere. A dialog the user
 * closes gives null; one the browser refuses (no click just before) throws.
 */
export function browserFolderPicker(): FolderPicker | undefined {
  const w = globalThis as {
    showDirectoryPicker?: (options: {
      mode: "readwrite";
      id?: string;
      startIn?: string;
    }) => Promise<FolderTarget>;
  };
  const pick = w.showDirectoryPicker;
  if (typeof pick !== "function") return undefined;
  return async () => {
    try {
      return await pick.call(globalThis, {
        mode: "readwrite",
        id: "galatsa-export",
        startIn: "pictures",
      });
    } catch (error) {
      if ((error as { name?: unknown } | null)?.name === "AbortError") return null;
      throw error;
    }
  };
}

/** Whether the folder has an entry (a file or a folder) of that name. */
async function has(folder: FolderTarget, name: string): Promise<boolean> {
  try {
    await folder.getDirectoryHandle(name);
    return true;
  } catch (error) {
    // A file of that name: the folder cannot be made there either.
    return (error as { name?: unknown } | null)?.name === "TypeMismatchError";
  }
}

/**
 * Writes the files into a new folder `name` in `parent` ("name (2)" and so
 * on where one of that name is there), so that no file the user has is
 * written over. If a write fails, the new folder is removed again, so that
 * no half set is left. Resolves to the new folder's name.
 */
export async function writeToFolder(
  parent: FolderTarget,
  name: string,
  files: readonly CollectedFile[],
): Promise<string> {
  let folderName = name;
  for (let n = 2; await has(parent, folderName); n++) folderName = `${name} (${n})`;
  const folder = await parent.getDirectoryHandle(folderName, { create: true });
  try {
    for (const file of files) {
      const handle = await folder.getFileHandle(file.name, { create: true });
      const writable = await handle.createWritable();
      try {
        await writable.write(file.blob);
        await writable.close();
      } catch (error) {
        await writable.abort?.().catch(() => {});
        throw error;
      }
    }
  } catch (error) {
    await parent.removeEntry(folderName, { recursive: true }).catch(() => {});
    throw error;
  }
  return folderName;
}
