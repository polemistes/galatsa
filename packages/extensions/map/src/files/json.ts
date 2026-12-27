// SPDX-License-Identifier: GPL-3.0-or-later

// Reads a JSON file of map data piece by piece (docs/adr/0086-importing-map-files.md):
// where each piece begins and ends is found in the bytes, and the browser reads the
// pieces one at a time. So a file of hundreds of megabytes is never in memory as one
// text or one tree, one feature that is damaged does not take the others with it, and
// a file that was cut short on its way gives what there is of it.

/** Why a file gives nothing. */
export type FileProblem =
  /** It is not map data, or of a kind this version does not know. */
  | "not-map"
  /** It has nothing in it with a place. */
  | "empty"
  /** It cannot be read: broken, or made to be. */
  | "damaged"
  /** Its places are in a coordinate system that is not degrees. */
  | "coordinates"
  | "shapefile"
  /** There is no memory for it. */
  | "memory";

/** Ends the reading of a file. */
export class FileError extends Error {
  readonly problem: FileProblem;
  /** What the file calls its coordinate system. */
  readonly detail: string;

  constructor(problem: FileProblem, detail = "") {
    super(`A map file that cannot be read: ${problem}`);
    this.name = "FileError";
    this.problem = problem;
    this.detail = detail;
  }
}

/** The file ended inside something. */
class CutShort extends Error {}

/** Deeper than any map data goes: collections in collections, ten times over. */
const DEEPEST = 64;

const QUOTE = 34;
const COMMA = 44;
const COLON = 58;
const BACKSLASH = 92;
const isClose = (byte: number): boolean => byte === 93 || byte === 125;

/** Spaces, line ends, and the mark between records of a text sequence (RFC 8142). */
const isSpace = (byte: number): boolean =>
  byte === 32 || byte === 10 || byte === 13 || byte === 9 || byte === 0x1e;

const TEXT = new TextDecoder("utf-8", { fatal: true });
/** For files from programs that write as Windows did. */
const OLD_TEXT = new TextDecoder("windows-1252");

export function textOf(bytes: Uint8Array): string {
  try {
    return TEXT.decode(bytes);
  } catch {
    return OLD_TEXT.decode(bytes);
  }
}

/** The bytes as UTF-8 without the mark before them, whatever Unicode they were written in. */
export function inUtf8(bytes: Uint8Array): Uint8Array {
  const [a, b, c] = bytes;
  if (a === 0xef && b === 0xbb && c === 0xbf) return bytes.subarray(3);
  const is16 = (a === 0xff && b === 0xfe) || (a === 0xfe && b === 0xff);
  if (!is16) return bytes;
  const text = new TextDecoder(a === 0xff ? "utf-16le" : "utf-16be").decode(bytes);
  return new TextEncoder().encode(text);
}

/** What a number or a word ends before. */
const isEnd = (byte: number): boolean => byte === COMMA || isClose(byte) || isSpace(byte);

/** Where the string ends that begins at a place. */
function pastString(bytes: Uint8Array, from: number): number {
  const { length } = bytes;
  let at = from + 1;
  while (at < length) {
    const byte = bytes[at]!;
    if (byte === QUOTE) return at + 1;
    at += byte === BACKSLASH ? 2 : 1;
  }
  throw new CutShort();
}

/** Where the list or the object ends that begins at a place. */
function pastList(bytes: Uint8Array, from: number): number {
  const { length } = bytes;
  let depth = 0;
  let at = from;
  while (at < length) {
    const byte = bytes[at]!;
    if (byte === QUOTE) {
      at = pastString(bytes, at);
      continue;
    }
    at++;
    if (byte === 91 || byte === 123) {
      if (++depth > DEEPEST) throw new FileError("damaged");
    } else if (isClose(byte) && --depth === 0) return at;
  }
  throw new CutShort();
}

/** A walk over the bytes of a JSON text. */
class Walk {
  readonly bytes: Uint8Array;
  at = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  /** The next byte that is not space; the walk stands at it. */
  next(): number {
    const { bytes } = this;
    while (this.at < bytes.length && isSpace(bytes[this.at]!)) this.at++;
    if (this.at >= bytes.length) throw new CutShort();
    return bytes[this.at]!;
  }

  get isDone(): boolean {
    const { bytes } = this;
    while (this.at < bytes.length && isSpace(bytes[this.at]!)) this.at++;
    return this.at >= bytes.length;
  }

  /** Past one value, and what it was. */
  value(): Uint8Array {
    const { bytes } = this;
    const first = this.next();
    const from = this.at;
    if (first === QUOTE) this.at = pastString(bytes, from);
    else if (first === 91 || first === 123) this.at = pastList(bytes, from);
    else {
      let at = from;
      while (at < bytes.length && !isEnd(bytes[at]!)) at++;
      if (at >= bytes.length) throw new CutShort();
      if (at === from) throw new FileError("damaged");
      this.at = at;
    }
    return bytes.subarray(from, this.at);
  }

  /** The comma before the next piece (true), or the end of what the pieces are in. */
  goesOn(): boolean {
    const byte = this.next();
    this.at++;
    if (byte === COMMA) return true;
    if (isClose(byte)) return false;
    throw new FileError("damaged");
  }
}

/** One piece as a value; undefined for one that is not JSON. */
function valueOf(piece: Uint8Array): unknown {
  try {
    return JSON.parse(textOf(piece)) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

export interface JsonReader {
  /** One of the list called `features`, or of a list that is all of the file; undefined where it is not JSON. */
  feature(value: unknown): void;
  /** An object of the file, when all of it has been read, without its features. */
  root(members: ReadonlyMap<string, unknown>): void;
  progress(fraction: number): void;
}

/** How many bytes there are from one message of progress to the next. */
const STEP = 4 * 1024 * 1024;

/**
 * Reads a file of JSON: one object, a list, or objects one after another (a line for
 * each feature). False where it ends in the middle of something; what came before that
 * has been read.
 */
export function readJson(bytes: Uint8Array, reader: JsonReader): boolean {
  const walk = new Walk(bytes);
  let told = 0;
  const tell = (): void => {
    if (walk.at - told < STEP) return;
    told = walk.at;
    reader.progress(walk.at / bytes.length);
  };
  const features = (): void => {
    walk.at++;
    if (walk.next() === 93) {
      walk.at++;
      return;
    }
    do {
      reader.feature(valueOf(walk.value()));
      tell();
    } while (walk.goesOn());
  };
  const members = new Map<string, unknown>();
  const object = (): void => {
    members.clear();
    walk.at++;
    if (walk.next() === 125) walk.at++;
    else
      do {
        if (walk.next() !== QUOTE) throw new FileError("damaged");
        const key = valueOf(walk.value());
        if (walk.next() !== COLON) throw new FileError("damaged");
        walk.at++;
        if (key === "features" && walk.next() === 91) features();
        else members.set(String(key), valueOf(walk.value()));
      } while (walk.goesOn());
    reader.root(members);
    tell();
  };
  try {
    while (!walk.isDone) {
      const first = walk.next();
      if (first === 123) object();
      else if (first === 91) features();
      else throw new FileError("not-map");
    }
    return true;
  } catch (error) {
    if (!(error instanceof CutShort)) throw error;
    // The end of a file that was cut: what it says of itself is still of use.
    if (members.size > 0) reader.root(members);
    return false;
  }
}
