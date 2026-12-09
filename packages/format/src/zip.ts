// SPDX-License-Identifier: GPL-3.0-or-later

// The zip container of a Galatsa file. Writing is own code with fflate's
// deflateSync, and gives a plan: the bytes of the archive's own records, and
// the stored entries whose content is somewhere else, by size and CRC-32, so
// that the writer never needs that content. Reading parses the archive
// directory here and uses only fflate's streaming inflate, so that there is one
// way to read an archive (no comment, no gaps, no overlapping entries, zip64
// only in the one form the writer writes), every entry's CRC-32 is verified, no
// entry can inflate past its declared size, and one damaged entry does not make
// the others unreadable. The reader reads from the bytes of a whole file or
// from any source it can read a range of. Sections 9.1, 9.7 and 9.8 of
// docs/adr/0001-document-model-and-file-format.md.

import { Inflate, deflateSync, strFromU8 } from "fflate";
import { FileFormatError } from "./errors.ts";

// ---------------------------------------------------------------------------
// CRC-32 (the zip polynomial 0xEDB88320)
// ---------------------------------------------------------------------------

/** Eight tables for CRC-32 eight bytes at a time ("slicing by 8"). */
const CRC_TABLES = (() => {
  const t = new Int32Array(256 * 8);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  for (let n = 0; n < 256; n++) {
    let c = t[n]!;
    for (let k = 1; k < 8; k++) {
      c = t[c & 0xff]! ^ (c >>> 8);
      t[k * 256 + n] = c;
    }
  }
  return t;
})();

/**
 * The zip format's CRC-32 over bytes given a piece at a time, so that an
 * asset of any size can be checked without reading it whole.
 */
export class Crc32 {
  #crc = -1;

  update(data: Uint8Array): this {
    const t = CRC_TABLES;
    let crc = this.#crc;
    let i = 0;
    const n = data.length;
    for (; i + 8 <= n; i += 8) {
      const lo =
        crc ^
        (data[i]! | (data[i + 1]! << 8) | (data[i + 2]! << 16) | (data[i + 3]! << 24));
      crc =
        t[1792 + (lo & 0xff)]! ^
        t[1536 + ((lo >>> 8) & 0xff)]! ^
        t[1280 + ((lo >>> 16) & 0xff)]! ^
        t[1024 + (lo >>> 24)]! ^
        t[768 + data[i + 4]!]! ^
        t[512 + data[i + 5]!]! ^
        t[256 + data[i + 6]!]! ^
        t[data[i + 7]!]!;
    }
    for (; i < n; i++) crc = t[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
    this.#crc = crc;
    return this;
  }

  value(): number {
    return (this.#crc ^ -1) >>> 0;
  }
}

export function crc32(data: Uint8Array): number {
  return new Crc32().update(data).value();
}

// ---------------------------------------------------------------------------
// The records, and zip64
// ---------------------------------------------------------------------------

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;
const SIG_END64 = 0x06064b50;
const SIG_END64_LOCATOR = 0x07064b50;
/** Header id of the zip64 extra field. */
const EXTRA_ZIP64 = 0x0001;
/** The zip64 end record without extensible data, and its locator. */
const END64_SIZE = 56;
const LOCATOR_SIZE = 20;
/** Version 2.0 (deflate) and 4.5 (zip64), APPNOTE 4.4.3.2. */
const VERSION_DEFLATE = 20;
const VERSION_ZIP64 = 45;

/** MS-DOS date of 1980-01-01: a fixed time, so equal content gives equal bytes. */
const FIXED_DATE = 0x0021;

/**
 * Where zip64 begins. A size or offset at or above `field`, or an entry count
 * at or above `count`, is written in its zip64 field, and the old field holds
 * 0xFFFFFFFF or 0xFFFF. The defaults are the old fields' own markers, so
 * everything that fits is written as plain zip; tests lower them, so that the
 * zip64 records can be tried with small archives. Writer and reader must use
 * the same values.
 */
export interface Zip64Thresholds {
  readonly field: number;
  readonly count: number;
}

export const ZIP64_THRESHOLDS: Zip64Thresholds = { field: 0xffffffff, count: 0xffff };

/**
 * The most entries an archive may have, for the writer and the reader's
 * default. The reader holds the directory's facts while it reads them; with
 * entry names of at most 512 characters a directory of this many entries is at
 * most about 150 MB, below the 256 MiB the format allows document.json. With
 * Galatsa's own names it is room for about 29 000 images with all their
 * reduced versions.
 */
export const MAX_ZIP_ENTRIES = 2 ** 18;

function damaged(detail: string): FileFormatError {
  return new FileFormatError("damaged", `The file is damaged: ${detail}.`);
}

function notOurZip64(): FileFormatError {
  return damaged("its zip64 records are not in the form Galatsa writes");
}

/** Entry names: ASCII, relative, "/" separated, no empty, "." or ".." segments. */
export function isSafeEntryName(name: string): boolean {
  if (name.length === 0 || name.length > 512) return false;
  if (!/^[\x21-\x7e]+$/.test(name) || name.includes("\\")) return false;
  if (name.startsWith("/")) return false;
  return name.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
  /** Deflate the entry (true) or store it as is (false). */
  compress: boolean;
}

/**
 * An entry stored as it is, whose content the writer does not have: only its
 * size and CRC-32, and `ref`, which the plan hands back in its place.
 */
export interface ZipEntryRef<T> {
  name: string;
  ref: T;
  size: number;
  crc32: number;
}

/**
 * An archive as a list of parts in order: bytes the writer made (headers,
 * entries it was given the data of, the directory), and the entries it was
 * given only a reference to. Writing the parts one after the other gives the
 * archive, `size` bytes long.
 */
export interface ZipPlan<T> {
  readonly parts: readonly (Uint8Array | ZipEntryRef<T>)[];
  readonly size: number;
}

export interface ZipWriteOptions {
  /** Where zip64 begins (tests only). */
  zip64?: Zip64Thresholds;
  /** The most entries (default MAX_ZIP_ENTRIES). */
  maxEntries?: number;
}

function isRef<T>(entry: ZipEntryInput | ZipEntryRef<T>): entry is ZipEntryRef<T> {
  return !("data" in entry);
}

function isUint32(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

/** Collects small writes and gives them as one buffer per run between references. */
class Parts<T> {
  readonly parts: (Uint8Array | ZipEntryRef<T>)[] = [];
  size = 0;
  #pending: Uint8Array[] = [];
  #pendingSize = 0;

  bytes(data: Uint8Array): void {
    if (data.length === 0) return;
    this.#pending.push(data);
    this.#pendingSize += data.length;
    this.size += data.length;
  }

  ref(entry: ZipEntryRef<T>): void {
    this.#flush();
    this.parts.push(entry);
    this.size += entry.size;
  }

  done(): ZipPlan<T> {
    this.#flush();
    return { parts: this.parts, size: this.size };
  }

  #flush(): void {
    if (this.#pending.length === 0) return;
    const out =
      this.#pending.length === 1 ? this.#pending[0]! : new Uint8Array(this.#pendingSize);
    if (this.#pending.length > 1) {
      let at = 0;
      for (const piece of this.#pending) {
        out.set(piece, at);
        at += piece.length;
      }
    }
    this.parts.push(out);
    this.#pending = [];
    this.#pendingSize = 0;
  }
}

/** A little-endian record being written. */
class Record {
  readonly bytes: Uint8Array;
  readonly #view: DataView;
  #at = 0;

  constructor(length: number) {
    this.bytes = new Uint8Array(length);
    this.#view = new DataView(this.bytes.buffer);
  }
  u16(value: number): this {
    this.#view.setUint16(this.#at, value, true);
    this.#at += 2;
    return this;
  }
  u32(value: number): this {
    this.#view.setUint32(this.#at, value, true);
    this.#at += 4;
    return this;
  }
  u64(value: number): this {
    this.#view.setBigUint64(this.#at, BigInt(value), true);
    this.#at += 8;
    return this;
  }
  ascii(text: string): this {
    for (let i = 0; i < text.length; i++) this.bytes[this.#at + i] = text.charCodeAt(i);
    this.#at += text.length;
    return this;
  }
}

/**
 * Plans an archive of the entries in the given order, in the strict subset of
 * zip that Galatsa files use (section 9.1): no flags, no comment, nothing
 * between the entries, the same sizes and checksum in each local header as in
 * the directory, and no extra field but zip64's, which only an entry that needs
 * it has. Zip64 is used only where a value does not fit its field (section
 * 9.1): an archive that fits in plain zip is written as plain zip.
 *
 * Throws FileFormatError "too-large" for more entries than a reader accepts.
 */
export function planZip<T>(
  entries: readonly (ZipEntryInput | ZipEntryRef<T>)[],
  options: ZipWriteOptions = {},
): ZipPlan<T> {
  const zip64 = options.zip64 ?? ZIP64_THRESHOLDS;
  const maxEntries = options.maxEntries ?? MAX_ZIP_ENTRIES;
  if (entries.length > maxEntries) {
    throw new FileFormatError(
      "too-large",
      `The file cannot be written: it would have ${entries.length} entries, more than a reader accepts (${maxEntries}).`,
    );
  }
  const names = new Set<string>();
  for (const entry of entries) {
    if (!isSafeEntryName(entry.name))
      throw new Error(`Unsafe zip entry name ${entry.name}`);
    if (names.has(entry.name)) throw new Error(`Duplicate zip entry ${entry.name}`);
    names.add(entry.name);
    if (isRef(entry) && (!Number.isSafeInteger(entry.size) || entry.size < 0))
      throw new Error(`Invalid size of zip entry ${entry.name}`);
    if (isRef(entry) && !isUint32(entry.crc32))
      throw new Error(`Invalid CRC-32 of zip entry ${entry.name}`);
  }

  const out = new Parts<T>();
  interface Written {
    name: string;
    method: number;
    crc: number;
    size: number;
    stored: number;
    offset: number;
  }
  const written: Written[] = [];
  for (const entry of entries) {
    const offset = out.size;
    let method = 0;
    let crc: number;
    let size: number;
    let data: Uint8Array | null = null;
    if (isRef(entry)) {
      crc = entry.crc32;
      size = entry.size;
    } else {
      method = entry.compress ? 8 : 0;
      crc = crc32(entry.data);
      size = entry.data.length;
      data = entry.compress ? deflateSync(entry.data, { level: 6 }) : entry.data;
    }
    const stored = data === null ? size : data.length;
    const sizes64 = size >= zip64.field || stored >= zip64.field;
    const uses64 = sizes64 || offset >= zip64.field;
    // The local header has no offset; its zip64 field holds both sizes
    // (APPNOTE 4.5.3), and only when a size needs it.
    const local = new Record(30 + entry.name.length + (sizes64 ? 20 : 0))
      .u32(SIG_LOCAL)
      .u16(uses64 ? VERSION_ZIP64 : VERSION_DEFLATE)
      .u16(0) // flags: none
      .u16(method)
      .u16(0) // time
      .u16(FIXED_DATE)
      .u32(crc)
      .u32(sizes64 ? 0xffffffff : stored)
      .u32(sizes64 ? 0xffffffff : size)
      .u16(entry.name.length)
      .u16(sizes64 ? 20 : 0)
      .ascii(entry.name);
    if (sizes64) local.u16(EXTRA_ZIP64).u16(16).u64(size).u64(stored);
    out.bytes(local.bytes);
    if (data !== null) out.bytes(data);
    else out.ref(entry as ZipEntryRef<T>);
    written.push({ name: entry.name, method, crc, size, stored, offset });
  }

  const directory = out.size;
  for (const entry of written) {
    // Only the fields that do not fit, in the standard's order (APPNOTE 4.5.3).
    const wide: number[] = [];
    if (entry.size >= zip64.field) wide.push(entry.size);
    if (entry.stored >= zip64.field) wide.push(entry.stored);
    if (entry.offset >= zip64.field) wide.push(entry.offset);
    const uses64 = wide.length > 0;
    const extra = wide.length > 0 ? 4 + 8 * wide.length : 0;
    const record = new Record(46 + entry.name.length + extra)
      .u32(SIG_CENTRAL)
      .u16(uses64 ? VERSION_ZIP64 : VERSION_DEFLATE) // version made by
      .u16(uses64 ? VERSION_ZIP64 : VERSION_DEFLATE) // version needed
      .u16(0)
      .u16(entry.method)
      .u16(0)
      .u16(FIXED_DATE)
      .u32(entry.crc)
      .u32(entry.stored >= zip64.field ? 0xffffffff : entry.stored)
      .u32(entry.size >= zip64.field ? 0xffffffff : entry.size)
      .u16(entry.name.length)
      .u16(extra)
      .u16(0) // comment length
      .u16(0) // disk number start
      .u16(0) // internal attributes
      .u32(0) // external attributes
      .u32(entry.offset >= zip64.field ? 0xffffffff : entry.offset)
      .ascii(entry.name);
    if (wide.length > 0) {
      record.u16(EXTRA_ZIP64).u16(8 * wide.length);
      for (const value of wide) record.u64(value);
    }
    out.bytes(record.bytes);
  }
  const directorySize = out.size - directory;
  const count = written.length;
  const count64 = count >= zip64.count;
  const size64 = directorySize >= zip64.field;
  const offset64 = directory >= zip64.field;
  if (count64 || size64 || offset64) {
    const end64 = out.size;
    out.bytes(
      new Record(END64_SIZE)
        .u32(SIG_END64)
        .u64(END64_SIZE - 12) // the size of the rest of the record (APPNOTE 4.3.14.1)
        .u16(VERSION_ZIP64)
        .u16(VERSION_ZIP64)
        .u32(0) // this disk
        .u32(0) // the disk the directory starts on
        .u64(count)
        .u64(count)
        .u64(directorySize)
        .u64(directory).bytes,
    );
    out.bytes(
      new Record(LOCATOR_SIZE)
        .u32(SIG_END64_LOCATOR)
        .u32(0) // the disk of the zip64 end record
        .u64(end64)
        .u32(1).bytes, // disks in all
    );
  }
  out.bytes(
    new Record(22)
      .u32(SIG_END)
      .u16(0)
      .u16(0)
      .u16(count64 ? 0xffff : count)
      .u16(count64 ? 0xffff : count)
      .u32(size64 ? 0xffffffff : directorySize)
      .u32(offset64 ? 0xffffffff : directory)
      .u16(0).bytes,
  );
  return out.done();
}

/** Writes an archive of entries whose data the writer has (see planZip). */
export function writeZip(
  entries: readonly ZipEntryInput[],
  options: ZipWriteOptions = {},
): Uint8Array {
  const plan = planZip<never>(entries, options);
  const out = new Uint8Array(plan.size);
  let at = 0;
  for (const part of plan.parts) {
    out.set(part as Uint8Array, at);
    at += (part as Uint8Array).length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Sources to read from
// ---------------------------------------------------------------------------

/**
 * Something the reader can read ranges of: a file on the disk, a `Blob`, the
 * bytes of a whole file. `read` gives exactly the bytes from `start` up to
 * `end`; its errors are passed on as they are.
 */
export interface RandomAccessSource {
  readonly size: number;
  read(start: number, end: number): Promise<Uint8Array>;
}

/** A source over bytes in memory; what it reads are views of them. */
export function bytesSource(bytes: Uint8Array): RandomAccessSource {
  return {
    size: bytes.length,
    read: (start, end) => Promise.resolve(bytes.subarray(start, end)),
  };
}

/** A range the parser asks for, from `start` up to `end`. */
type Want = readonly [start: number, end: number];
/** The parser: asks for ranges, gets their bytes, and gives its result. */
type Parse<R> = Generator<Want, R, Uint8Array>;

function runOnBytes<R>(parse: Parse<R>, bytes: Uint8Array): R {
  let step = parse.next();
  while (!step.done) {
    const [start, end] = step.value;
    if (start < 0 || end > bytes.length || start > end)
      throw damaged("a record points outside the file");
    step = parse.next(bytes.subarray(start, end));
  }
  return step.value;
}

/**
 * Small reads are served from blocks of this size, so that walking a directory
 * of short records (about 124 bytes each for Galatsa's own names) and the local
 * headers it points to costs one read of the source per ~500 entries, not two
 * per entry.
 */
const BLOCK = 64 * 1024;

async function runOnSource<R>(parse: Parse<R>, source: RandomAccessSource): Promise<R> {
  // Two blocks: one for the directory being walked, one for the local headers
  // it points to, which lie elsewhere in the file.
  const blocks: { start: number; bytes: Uint8Array }[] = [];
  const read = async (start: number, end: number): Promise<Uint8Array> => {
    const got = await source.read(start, end);
    if (got.length !== end - start)
      throw new Error(`The source gave ${got.length} bytes for ${end - start}`);
    return got;
  };
  const step = (input?: Uint8Array) => {
    try {
      return input === undefined ? parse.next() : parse.next(input);
    } catch (error) {
      if (error instanceof FileFormatError) throw error;
      throw new FileFormatError(
        "damaged",
        `The file could not be read: ${String(error)}`,
      );
    }
  };
  let next = step();
  while (!next.done) {
    const [start, end] = next.value;
    if (start < 0 || end > source.size || start > end)
      throw damaged("a record points outside the file");
    let bytes: Uint8Array;
    if (end - start > BLOCK) bytes = await read(start, end);
    else {
      let block = blocks.find((b) => b.start <= start && end <= b.start + b.bytes.length);
      if (block === undefined) {
        block = { start, bytes: await read(start, Math.min(source.size, start + BLOCK)) };
        blocks.unshift(block);
        blocks.length = Math.min(blocks.length, 2);
      } else if (blocks[0] !== block) {
        blocks.splice(blocks.indexOf(block), 1);
        blocks.unshift(block);
      }
      bytes = block.bytes.subarray(start - block.start, end - block.start);
    }
    next = step(bytes);
  }
  return next.value;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface ZipLimits {
  /**
   * Largest total size, in bytes, of the entries that have to be decompressed.
   * Stored entries read from bytes are views of them and cost no memory, so
   * reading a file needs at most the file itself plus this much.
   */
  maxInflatedSize: number;
  /** Largest number of entries accepted. */
  maxEntries: number;
  /** Where zip64 begins (tests only; the writer's value). */
  zip64?: Zip64Thresholds;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxInflatedSize: 512 * 1024 ** 2,
  maxEntries: MAX_ZIP_ENTRIES,
};

/** Size of the compressed chunks fed to the inflater (bounds work per step). */
const INFLATE_CHUNK = 16 * 1024;

/**
 * Inflates `raw` into exactly `size` bytes, feeding small chunks and stopping as
 * soon as the output would exceed `size`. The output buffer grows with the data,
 * so an entry that declares a large size but holds little costs little.
 */
function inflateBounded(raw: Uint8Array, size: number): Uint8Array | null {
  let out = new Uint8Array(Math.min(size, Math.max(64 * 1024, raw.length * 4)));
  let at = 0;
  let overflow = false;
  const inflater = new Inflate((chunk) => {
    if (overflow) return;
    if (at + chunk.length > size) {
      overflow = true;
      return;
    }
    if (at + chunk.length > out.length) {
      const grown = new Uint8Array(
        Math.min(size, Math.max(out.length * 2, at + chunk.length)),
      );
      grown.set(out.subarray(0, at));
      out = grown;
    }
    out.set(chunk, at);
    at += chunk.length;
  });
  try {
    for (let offset = 0; offset < raw.length && !overflow; offset += INFLATE_CHUNK) {
      const end = Math.min(raw.length, offset + INFLATE_CHUNK);
      inflater.push(raw.subarray(offset, end), end === raw.length);
    }
    if (raw.length === 0) inflater.push(raw, true);
  } catch {
    return null;
  }
  return overflow || at !== size ? null : out.subarray(0, size);
}

/** Where a stored entry's content is in the file, and what it must be. */
export interface ZipEntryLocation {
  /** The offset of the content (after the local header). */
  readonly offset: number;
  readonly size: number;
  readonly crc32: number;
}

export interface ZipContents {
  /**
   * The accepted entries that are intact. Stored entries read from bytes are
   * views of them: they are valid as long as the input is not changed.
   */
  entries: Map<string, Uint8Array>;
  /** Accepted entries that cannot be decompressed or fail their checksum. */
  damaged: Set<string>;
  /**
   * Accepted stored entries that were located instead of read (`locate`):
   * not checked against their CRC-32, which is for whoever reads them.
   */
  located: Map<string, ZipEntryLocation>;
}

/** Which entries to read (given the name and the method, 0 stored or 8 deflated). */
export type EntryFilter = (name: string, method: number) => boolean;

interface Pending {
  name: string;
  method: number;
  crc: number;
  size: number;
  start: number;
  dataStart: number;
  compressedSize: number;
}

/** Reads the fields of a record a piece of the file holds. */
function fields(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    u16: (at: number) => view.getUint16(at, true),
    u32: (at: number) => view.getUint32(at, true),
    /** A 64-bit field; larger than a safe integer is damage. */
    u64: (at: number) => {
      const value = view.getBigUint64(at, true);
      if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw notOurZip64();
      return Number(value);
    },
  };
}

/** The extra fields of a record, as [id, start, length] within `bytes`. */
function extraFields(
  bytes: Uint8Array,
  start: number,
  length: number,
): [number, number, number][] | null {
  const { u16 } = fields(bytes);
  const out: [number, number, number][] = [];
  let x = start;
  while (x + 4 <= start + length) {
    const size = u16(x + 2);
    if (x + 4 + size > start + length) return null;
    out.push([u16(x), x + 4, size]);
    x += 4 + size;
  }
  return x === start + length ? out : null;
}

/** True if some extra field in the area is zip64's (malformed areas are searched as before). */
function hasZip64Field(bytes: Uint8Array, start: number, length: number): boolean {
  const { u16 } = fields(bytes);
  for (let x = start; x + 4 <= start + length;) {
    if (u16(x) === EXTRA_ZIP64) return true;
    x += 4 + u16(x + 2);
  }
  return false;
}

/**
 * Reads an archive's structure and the entries asked for. See `openZip` for
 * everything it refuses.
 */
function* parseZip(
  size: number,
  limits: ZipLimits,
  accept: EntryFilter,
  locate: EntryFilter,
): Parse<ZipContents> {
  const zip64 = limits.zip64 ?? ZIP64_THRESHOLDS;
  if (size < 22) {
    throw new FileFormatError(
      "not-zip",
      "The file is not a Galatsa file (too short to be an archive).",
    );
  }
  // Galatsa files have no archive comment, so the end record is the last 22
  // bytes. This leaves no room for a second archive hidden in a comment.
  const end = size - 22;
  const record = yield [end, size];
  const e = fields(record);
  if (e.u32(0) !== SIG_END || e.u16(20) !== 0) {
    const from = Math.max(0, end - 0xffff);
    const tail = yield [from, size];
    const t = fields(tail);
    for (let at = end; at >= from; at--) {
      if (t.u32(at - from) === SIG_END && at + 22 + t.u16(at - from + 20) === size) {
        throw damaged("the archive has a comment, which Galatsa files never have");
      }
    }
    if (fields(yield [0, 4]).u32(0) === SIG_LOCAL) {
      throw damaged("the end of the archive is missing (was saving interrupted?)");
    }
    throw new FileFormatError(
      "not-zip",
      "The file is not a Galatsa file (not a zip archive).",
    );
  }
  const disk = e.u16(4);
  const cdDisk = e.u16(6);
  const onDisk16 = e.u16(8);
  const count16 = e.u16(10);
  const cdSize32 = e.u32(12);
  const cdOffset32 = e.u32(16);
  const marked =
    onDisk16 === 0xffff ||
    count16 === 0xffff ||
    cdSize32 === 0xffffffff ||
    cdOffset32 === 0xffffffff;
  const hasLocator =
    end >= LOCATOR_SIZE &&
    fields(yield [end - LOCATOR_SIZE, end]).u32(0) === SIG_END64_LOCATOR;
  if (disk !== 0 || cdDisk !== 0) {
    throw new FileFormatError(
      "unsupported",
      "Archives split over several files are not supported.",
    );
  }
  let count: number;
  let cdSize: number;
  let cdOffset: number;
  // Where the directory ends: at the zip64 end record, or at the end record.
  let directoryEnd: number;
  if (marked || hasLocator) {
    // Zip64, in the one form the writer writes: the zip64 end record right
    // before its locator, without extensible data; the end record's fields
    // marked exactly where the value does not fit, true values elsewhere.
    if (!marked || !hasLocator || end < LOCATOR_SIZE + END64_SIZE) throw notOurZip64();
    const locator = fields(yield [end - LOCATOR_SIZE, end]);
    directoryEnd = end - LOCATOR_SIZE - END64_SIZE;
    if (locator.u32(4) !== 0 || locator.u64(8) !== directoryEnd || locator.u32(16) !== 1)
      throw notOurZip64();
    const z = fields(yield [directoryEnd, directoryEnd + END64_SIZE]);
    if (
      z.u32(0) !== SIG_END64 ||
      z.u64(4) !== END64_SIZE - 12 ||
      z.u32(16) !== 0 ||
      z.u32(20) !== 0 ||
      z.u64(24) !== z.u64(32)
    )
      throw notOurZip64();
    count = z.u64(32);
    cdSize = z.u64(40);
    cdOffset = z.u64(48);
    const as16 = count >= zip64.count ? 0xffff : count;
    if (
      onDisk16 !== as16 ||
      count16 !== as16 ||
      cdSize32 !== (cdSize >= zip64.field ? 0xffffffff : cdSize) ||
      cdOffset32 !== (cdOffset >= zip64.field ? 0xffffffff : cdOffset)
    )
      throw notOurZip64();
  } else {
    if (onDisk16 !== count16) {
      throw new FileFormatError(
        "unsupported",
        "Archives split over several files are not supported.",
      );
    }
    count = count16;
    cdSize = cdSize32;
    cdOffset = cdOffset32;
    directoryEnd = end;
    // Only with lowered thresholds (tests): a value that should have been zip64.
    if (count >= zip64.count || cdSize >= zip64.field || cdOffset >= zip64.field)
      throw notOurZip64();
  }
  if (count > limits.maxEntries) {
    throw new FileFormatError("too-large", `The file has too many entries (${count}).`);
  }
  if (cdOffset + cdSize !== directoryEnd)
    throw damaged("the archive directory is out of place");

  const pending: Pending[] = [];
  const names = new Set<string>();
  let inflated = 0;
  let at = cdOffset;
  for (let i = 0; i < count; i++) {
    if (at + 46 > directoryEnd) throw damaged("the archive directory is broken");
    const fixed = yield [at, at + 46];
    const c = fields(fixed);
    if (c.u32(0) !== SIG_CENTRAL) throw damaged("the archive directory is broken");
    const flags = c.u16(8);
    const method = c.u16(10);
    const crc = c.u32(16);
    const compressedSize32 = c.u32(20);
    const size32 = c.u32(24);
    const nameLength = c.u16(28);
    const extraLength = c.u16(30);
    const commentLength = c.u16(32);
    const diskStart = c.u16(34);
    const localOffset32 = c.u32(42);
    const next = at + 46 + nameLength + extraLength + commentLength;
    if (next > directoryEnd) throw damaged("the archive directory is broken");
    const variable = yield [at + 46, next];
    const name = latin1(variable, 0, nameLength);
    at = next;

    // Zip64 for this entry: exactly the fields marked 0xFFFFFFFF, in the
    // standard's order, in one zip64 field that is the only extra field; and
    // only for values that do not fit. Anything else is not our form.
    const marks = [size32, compressedSize32, localOffset32].map((v) => v === 0xffffffff);
    const zip64Here =
      marks.some(Boolean) ||
      diskStart === 0xffff ||
      hasZip64Field(variable, nameLength, extraLength);
    let size = size32;
    let compressedSize = compressedSize32;
    let localOffset = localOffset32;
    if (zip64Here) {
      const extras = extraFields(variable, nameLength, extraLength);
      const wanted = marks.filter(Boolean).length;
      if (
        diskStart === 0xffff ||
        extras === null ||
        extras.length !== 1 ||
        extras[0]![0] !== EXTRA_ZIP64 ||
        extras[0]![2] !== 8 * wanted ||
        wanted === 0
      )
        throw notOurZip64();
      const x = fields(variable);
      let field = extras[0]![1];
      const take = () => {
        const value = x.u64(field);
        field += 8;
        if (value < zip64.field) throw notOurZip64();
        return value;
      };
      if (marks[0]) size = take();
      if (marks[1]) compressedSize = take();
      if (marks[2]) localOffset = take();
    }
    if (
      (!marks[0] && size >= zip64.field) ||
      (!marks[1] && compressedSize >= zip64.field) ||
      (!marks[2] && localOffset >= zip64.field)
    )
      throw notOurZip64();

    if (flags & 0x1)
      throw new FileFormatError("unsupported", "Encrypted files are not supported.");
    // Sizes after the data ("data descriptor") are not used: a local header
    // then says nothing, and a reader that trusts it finds something else.
    if (flags & 0x8) throw damaged(`the entry ${name} keeps its size after its data`);
    if (!isSafeEntryName(name)) {
      throw damaged(`an entry has an unsafe name (${JSON.stringify(name)})`);
    }
    if (names.has(name)) throw damaged(`the entry ${name} appears twice`);
    names.add(name);
    if (method !== 0 && method !== 8) {
      throw new FileFormatError(
        "unsupported",
        `The entry ${name} uses an unsupported compression method.`,
      );
    }
    if (method === 0 && compressedSize !== size) {
      throw damaged(`the size of ${name} is inconsistent`);
    }
    if (localOffset + 30 > cdOffset) throw damaged(`the entry ${name} is missing`);
    const header = fields(yield [localOffset, localOffset + 30]);
    if (header.u32(0) !== SIG_LOCAL) throw damaged(`the entry ${name} is missing`);
    const localNameLength = header.u16(26);
    const localExtraLength = header.u16(28);
    if (
      localNameLength !== nameLength ||
      localOffset + 30 + nameLength > cdOffset ||
      latin1(yield [localOffset + 30, localOffset + 30 + nameLength], 0, nameLength) !==
        name
    ) {
      throw damaged(`the entry ${name} has a different name in its local header`);
    }
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart > cdOffset) throw damaged(`the entry ${name} is cut short`);
    // The local header says the same as the directory, so that a reader which
    // goes by local headers finds the same archive. Its zip64 field holds both
    // sizes, when one of them needs it (APPNOTE 4.5.3).
    const sizes64 = size >= zip64.field || compressedSize >= zip64.field;
    const localExtra =
      localExtraLength === 0
        ? new Uint8Array(0)
        : yield [localOffset + 30 + nameLength, dataStart];
    let localSizesMatch: boolean;
    if (sizes64) {
      const extras = extraFields(localExtra, 0, localExtraLength);
      if (
        header.u32(18) !== 0xffffffff ||
        header.u32(22) !== 0xffffffff ||
        extras === null ||
        extras.length !== 1 ||
        extras[0]![0] !== EXTRA_ZIP64 ||
        extras[0]![2] !== 16
      )
        throw notOurZip64();
      const l = fields(localExtra);
      localSizesMatch = l.u64(4) === size && l.u64(12) === compressedSize;
    } else {
      if (hasZip64Field(localExtra, 0, localExtraLength)) throw notOurZip64();
      localSizesMatch = header.u32(18) === compressedSize && header.u32(22) === size;
    }
    if (
      header.u16(6) !== flags ||
      header.u16(8) !== method ||
      header.u32(14) !== crc ||
      !localSizesMatch
    ) {
      throw damaged(`the entry ${name} is described differently in its local header`);
    }
    if (dataStart + compressedSize > cdOffset)
      throw damaged(`the entry ${name} is cut short`);
    if (method === 8 && accept(name, method)) {
      inflated += size;
      if (inflated > limits.maxInflatedSize) {
        throw new FileFormatError(
          "too-large",
          "The file's compressed contents are larger than the allowed limit.",
        );
      }
    }
    pending.push({
      name,
      method,
      crc,
      size,
      start: localOffset,
      dataStart,
      compressedSize,
    });
  }
  if (at !== directoryEnd) throw damaged("the archive directory is broken");

  // Every byte of the file belongs to exactly one entry, the directory, the
  // zip64 records or the end record: entries do not overlap, and there is
  // nothing before, between or after them. So a file cannot hold a second
  // archive that another reader would find instead.
  const ranges = [...pending].sort((a, b) => a.start - b.start);
  let expected = 0;
  for (const entry of ranges) {
    if (entry.start < expected)
      throw damaged(`the entry ${entry.name} overlaps another entry`);
    if (entry.start > expected)
      throw damaged("the archive holds bytes that belong to no entry");
    expected = entry.dataStart + entry.compressedSize;
  }
  if (expected !== cdOffset)
    throw damaged("the archive holds bytes that belong to no entry");

  const contents: ZipContents = {
    entries: new Map(),
    damaged: new Set(),
    located: new Map(),
  };
  for (const entry of pending) {
    if (!accept(entry.name, entry.method)) continue;
    if (entry.method === 0 && locate(entry.name, entry.method)) {
      contents.located.set(entry.name, {
        offset: entry.dataStart,
        size: entry.size,
        crc32: entry.crc,
      });
      continue;
    }
    const raw = yield [entry.dataStart, entry.dataStart + entry.compressedSize];
    const data = entry.method === 0 ? raw : inflateBounded(raw, entry.size);
    if (data === null || crc32(data) !== entry.crc) contents.damaged.add(entry.name);
    else contents.entries.set(entry.name, data);
  }
  return contents;
}

/**
 * Opens an archive. Entries for which `accept` returns false (given the
 * name and the compression method, 0 stored or 8 deflated) are checked
 * structurally but not decompressed or kept. Throws FileFormatError for anything
 * that is not a complete zip archive in the subset this format uses: an archive
 * comment or bytes after the archive, gaps or overlapping entries, local
 * headers that differ from the directory in name, sizes, checksum, method or
 * flags, sizes kept after the data, unsafe or duplicate names, encryption, zip64
 * in any other form than the writer's ("damaged"), and archives over the
 * limits. An entry whose own data is damaged is reported in `damaged`; the
 * others are still read.
 */
export function openZip(
  bytes: Uint8Array,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
  accept: EntryFilter = () => true,
): ZipContents {
  return runOnBytes(
    parseZip(bytes.length, limits, accept, () => false),
    bytes,
  );
}

/**
 * Opens an archive from a source it reads ranges of, with the same checks as
 * `openZip`. Accepted stored entries for which `locate` returns true are not
 * read: their place, size and CRC-32 are given in `located`. The rest of what
 * is accepted is read into memory. Errors of the source are passed on.
 */
export function openZipFrom(
  source: RandomAccessSource,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
  accept: EntryFilter = () => true,
  locate: EntryFilter = () => false,
): Promise<ZipContents> {
  return runOnSource(parseZip(source.size, limits, accept, locate), source);
}

/** An entry read from its local header alone (`readLeadingEntries`). */
export interface LeadingEntry {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/**
 * The first `count` entries of an archive, read from their local headers at
 * the start of the file, one after the other, without the directory and
 * without any of the archive's other checks: for finding the version a file
 * needs when the rest of it is in a form this reader does not take
 * (docs/adr/0001-document-model-and-file-format.md, section 9.4). Each must
 * be stored, not encrypted, with its sizes in its header, at most
 * `maxBytes`, and its CRC-32 right; the list stops before the first that is
 * not. Never throws on the file's content.
 */
function* parseLeading(
  size: number,
  count: number,
  maxBytes: number,
): Parse<LeadingEntry[]> {
  const out: LeadingEntry[] = [];
  let at = 0;
  while (out.length < count && at + 30 <= size) {
    const h = fields(yield [at, at + 30]);
    const signature = h.u32(0);
    const flags = h.u16(6);
    const method = h.u16(8);
    const crc = h.u32(14);
    const compressedSize = h.u32(18);
    const uncompressedSize = h.u32(22);
    const nameLength = h.u16(26);
    const extraLength = h.u16(28);
    if (
      signature !== SIG_LOCAL ||
      (flags & 0x9) !== 0 ||
      method !== 0 ||
      compressedSize !== uncompressedSize ||
      compressedSize > maxBytes
    )
      break;
    const start = at + 30 + nameLength + extraLength;
    if (start + compressedSize > size) break;
    const name = latin1(yield [at + 30, at + 30 + nameLength], 0, nameLength);
    const bytes = (yield [start, start + compressedSize]).slice();
    if (crc32(bytes) !== crc) break;
    out.push({ name, bytes });
    at = start + compressedSize;
  }
  return out;
}

/** `parseLeading` over bytes in memory. */
export function readLeadingEntries(
  bytes: Uint8Array,
  count: number,
  maxBytes: number,
): LeadingEntry[] {
  try {
    return runOnBytes(parseLeading(bytes.length, count, maxBytes), bytes);
  } catch {
    return [];
  }
}

/** `parseLeading` over a source; errors of the source give an empty list. */
export async function readLeadingEntriesFrom(
  source: RandomAccessSource,
  count: number,
  maxBytes: number,
): Promise<LeadingEntry[]> {
  try {
    return await runOnSource(parseLeading(source.size, count, maxBytes), source);
  } catch {
    return [];
  }
}

/** Reads the entries of an archive; throws if any accepted entry is damaged. */
export function readZip(
  bytes: Uint8Array,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
  accept: (name: string) => boolean = () => true,
): Map<string, Uint8Array> {
  const contents = openZip(bytes, limits, accept);
  for (const name of contents.damaged) {
    throw damaged(`the entry ${name} fails its checksum`);
  }
  return contents.entries;
}

function latin1(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let k = 0; k < length; k++) out += String.fromCharCode(bytes[start + k]!);
  return out;
}

// ---------------------------------------------------------------------------
// Reading archives other programs wrote (Office files)
// ---------------------------------------------------------------------------

/**
 * An archive another program wrote, read part by part (`openForeignZip`).
 * `read` inflates a part when it is asked for, within the limits, and gives
 * null for a part that is missing, damaged or past the limits.
 */
export interface ForeignZip {
  /** The names of the parts, as stored (directories left out). */
  readonly names: readonly string[];
  read(name: string): Uint8Array | null;
}

/** Part names of foreign archives: relative, "/" separated, no empty, "." or ".." segments, no controls. */
function isSafeForeignName(name: string): boolean {
  if (name.length === 0 || name.length > 512) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f\\]/.test(name) || name.startsWith("/")) return false;
  return name.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/**
 * Opens an archive written by another program, such as an Office file. It is
 * read more leniently than a Galatsa file in the ways such programs differ
 * (sizes after the data, an archive comment, gaps between entries, directory
 * entries, UTF-8 names), and as strictly in the ways that guard against
 * hostile archives (section 9.8 of docs/adr/0001): the limits on entries and
 * on what is inflated in all, inflation that stops at the declared size,
 * checksums, safe and unique names, no entries that overlap, no encryption
 * and no zip64. Throws FileFormatError for an archive it will not read.
 */
export function openForeignZip(
  bytes: Uint8Array,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
): ForeignZip {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const notZip = () => new FileFormatError("not-zip", "The file is not a zip archive.");
  if (bytes.length < 22) throw notZip();
  // The end record, with a comment of up to 65 535 bytes after it.
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (u32(at) === SIG_END && at + 22 + u16(at + 20) === bytes.length) {
      end = at;
      break;
    }
  }
  if (end < 0) {
    if (u32(0) === SIG_LOCAL) throw damaged("the end of the archive is missing");
    throw notZip();
  }
  const zip64 = () =>
    new FileFormatError(
      "unsupported",
      "Archives larger than 4 GiB (zip64) are not supported.",
    );
  if (end >= 20 && u32(end - 20) === SIG_END64_LOCATOR) throw zip64();
  const count = u16(end + 10);
  const cdSize = u32(end + 12);
  const cdOffset = u32(end + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw zip64();
  if (u16(end + 4) !== 0 || u16(end + 6) !== 0 || u16(end + 8) !== count)
    throw new FileFormatError(
      "unsupported",
      "Archives split over several files are not supported.",
    );
  if (count > limits.maxEntries)
    throw new FileFormatError(
      "too-large",
      `The archive has too many entries (${count}).`,
    );
  if (cdOffset + cdSize > end) throw damaged("the archive directory is out of place");

  interface Entry {
    method: number;
    crc: number;
    size: number;
    start: number;
    dataStart: number;
    compressedSize: number;
  }
  const entries = new Map<string, Entry>();
  let at = cdOffset;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || u32(at) !== SIG_CENTRAL)
      throw damaged("the archive directory is broken");
    const flags = u16(at + 8);
    const method = u16(at + 10);
    const crc = u32(at + 16);
    const compressedSize = u32(at + 20);
    const size = u32(at + 24);
    const nameLength = u16(at + 28);
    const extraLength = u16(at + 30);
    const commentLength = u16(at + 32);
    const localOffset = u32(at + 42);
    const next = at + 46 + nameLength + extraLength + commentLength;
    if (next > end) throw damaged("the archive directory is broken");
    const raw = bytes.subarray(at + 46, at + 46 + nameLength);
    const name = flags & 0x800 ? strFromU8(raw) : latin1(bytes, at + 46, nameLength);
    if (
      compressedSize === 0xffffffff ||
      size === 0xffffffff ||
      localOffset === 0xffffffff
    )
      throw zip64();
    for (let x = at + 46 + nameLength; x + 4 <= at + 46 + nameLength + extraLength;) {
      if (u16(x) === EXTRA_ZIP64) throw zip64();
      x += 4 + u16(x + 2);
    }
    at = next;
    if (flags & 0x41)
      throw new FileFormatError("unsupported", "Encrypted archives are not supported.");
    const directory = name.endsWith("/");
    if (!isSafeForeignName(directory ? name.slice(0, -1) : name))
      throw damaged(`an entry has an unsafe name (${JSON.stringify(name)})`);
    if (entries.has(name)) throw damaged(`the entry ${name} appears twice`);
    if (localOffset + 30 > cdOffset || u32(localOffset) !== SIG_LOCAL)
      throw damaged(`the entry ${name} is missing`);
    const dataStart = localOffset + 30 + u16(localOffset + 26) + u16(localOffset + 28);
    if (dataStart + compressedSize > cdOffset)
      throw damaged(`the entry ${name} is cut short`);
    if (method === 0 && compressedSize !== size)
      throw damaged(`the size of ${name} is inconsistent`);
    const entry = { method, crc, size, start: localOffset, dataStart, compressedSize };
    entries.set(name, entry);
  }
  // No two entries share bytes: an archive whose entries overlap inflates the
  // same bytes many times over (a "zip bomb").
  const ranges = [...entries.values()].sort((a, b) => a.start - b.start);
  for (let k = 1; k < ranges.length; k++) {
    const before = ranges[k - 1]!;
    if (ranges[k]!.start < before.dataStart + before.compressedSize)
      throw damaged("entries of the archive overlap");
  }
  const names = [...entries.keys()].filter((name) => !name.endsWith("/"));
  let budget = limits.maxInflatedSize;
  const cache = new Map<string, Uint8Array | null>();
  return {
    names,
    read(name) {
      if (cache.has(name)) return cache.get(name)!;
      const entry = name.endsWith("/") ? undefined : entries.get(name);
      let data: Uint8Array | null = null;
      if (entry !== undefined && (entry.method === 0 || entry.method === 8)) {
        const raw = bytes.subarray(
          entry.dataStart,
          entry.dataStart + entry.compressedSize,
        );
        if (entry.method === 0) data = raw;
        else if (entry.size <= budget) {
          budget -= entry.size;
          data = inflateBounded(raw, entry.size);
        }
        if (data !== null && crc32(data) !== entry.crc) data = null;
      }
      cache.set(name, data);
      return data;
    },
  };
}
