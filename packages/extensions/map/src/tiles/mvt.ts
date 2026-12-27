// SPDX-License-Identifier: GPL-3.0-or-later

// Reads vector tiles: a square of a map as points, lines and areas with facts about them,
// in a protocol buffer (https://github.com/mapbox/vector-tile-spec, version 2.1). They
// are somebody else's files: nothing here throws, a number that goes past what it is in
// is the end of that, and there is no work that is not paid for in bytes
// (docs/adr/0089-details-for-a-map.md).

export type TagValue = string | number | boolean;

export type FeatureType = "point" | "line" | "area";

export interface VectorFeature {
  /** The number its maker gave it; null where it has none. */
  readonly id: number | null;
  readonly type: FeatureType;
  /** What it says of itself. */
  tag(key: string): TagValue | undefined;
  /**
   * Its points, lines or rings, x and y in turn, in the layer's steps from the upper left
   * corner; they may go a little outside the square. The last point of a ring is not the
   * first again.
   */
  parts(): number[][];
}

export interface VectorLayer {
  readonly name: string;
  /** How many steps the side of the square is. */
  readonly extent: number;
  readonly features: readonly VectorFeature[];
}

/** How the parts of a protocol buffer are written. */
const VARINT = 0;
const FIXED64 = 1;
const PIECE = 2;
const FIXED32 = 5;

/** Part of a file, read from its beginning. */
class Piece {
  readonly #bytes: Uint8Array;
  at: number;
  readonly end: number;
  /** False once something went past the end, or was nothing that can be read. */
  isGood = true;

  constructor(bytes: Uint8Array, at = 0, end = bytes.length) {
    [this.#bytes, this.at, this.end] = [bytes, at, end];
  }

  get isLeft(): boolean {
    return this.isGood && this.at < this.end;
  }

  #fail(): 0 {
    this.isGood = false;
    this.at = this.end;
    return 0;
  }

  /** A whole number of seven bits a byte; as near as a number here comes for the very largest. */
  number(): number {
    let value = 0;
    let scale = 1;
    // Ten bytes are 64 bits and more.
    for (let i = 0; i < 10 && this.at < this.end; i++) {
      const byte = this.#bytes[this.at++]!;
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      scale *= 128;
    }
    return this.#fail();
  }

  /** The next part: its number and how it is written. */
  key(): { readonly field: number; readonly kind: number } {
    const key = this.number();
    return { field: Math.floor(key / 8), kind: key % 8 };
  }

  /** What is in the next part, which is a piece of its own. */
  piece(): Piece {
    const length = this.number();
    if (length > this.end - this.at) this.#fail();
    const from = this.at;
    if (this.isGood) this.at += length;
    return new Piece(this.#bytes, from, this.at);
  }

  skip(kind: number): void {
    if (kind === VARINT) this.number();
    else if (kind === PIECE) this.piece();
    else if (kind === FIXED64 || kind === FIXED32) {
      this.at += kind === FIXED64 ? 8 : 4;
      if (this.at > this.end) this.#fail();
    } else this.#fail();
  }

  /** The bytes from here to the end. */
  rest(): Uint8Array {
    return this.#bytes.subarray(this.at, this.end);
  }
}

const decoder = new TextDecoder();
const textOf = (piece: Piece): string => decoder.decode(piece.rest());

/** A number of either sign from one that is folded: 0, -1, 1, -2, 2 … */
const unfold = (value: number): number =>
  value % 2 === 0 ? value / 2 : -(value + 1) / 2;

/** The value of a tag, of the seven kinds there are. */
function readValue(piece: Piece): TagValue | undefined {
  while (piece.isLeft) {
    const { field, kind } = piece.key();
    if (field === 1 && kind === PIECE) return textOf(piece.piece());
    if ((field === 2 && kind === FIXED32) || (field === 3 && kind === FIXED64)) {
      const bytes = piece.rest();
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
      if (bytes.length < (field === 2 ? 4 : 8)) return undefined;
      return field === 2 ? view.getFloat32(0, true) : view.getFloat64(0, true);
    }
    if (kind === VARINT && field >= 4 && field <= 7) {
      const value = piece.number();
      if (field === 6) return unfold(value);
      if (field === 7) return value !== 0;
      // One below 0 is written as if it were very large.
      return field === 4 && value >= 2 ** 63 ? value - 2 ** 64 : value;
    }
    piece.skip(kind);
  }
  return undefined;
}

/** What a layer's features have together: the words for their tags, and the values, read when asked for. */
class Tags {
  readonly keys = new Map<string, number>();
  readonly #values: Piece[] = [];
  readonly #read: (TagValue | undefined)[] = [];
  #count = 0;

  key(word: string): void {
    // The first where a word is there twice.
    if (!this.keys.has(word)) this.keys.set(word, this.#count);
    this.#count++;
  }

  value(piece: Piece): void {
    this.#values.push(piece);
  }

  valueAt(index: number): TagValue | undefined {
    const piece = this.#values[index];
    if (piece === undefined) return undefined;
    return (this.#read[index] ??= readValue(new Piece(piece.rest())));
  }
}

const TYPES: readonly (FeatureType | null)[] = [null, "point", "line", "area"];

/** Places farther outside the square than this many times its side are no places. */
const FARTHEST = 16;

class Feature implements VectorFeature {
  readonly id: number | null;
  readonly type: FeatureType;
  readonly #tags: Tags;
  readonly #pairs: readonly number[];
  readonly #shape: Piece;
  readonly #limit: number;

  constructor(
    { id, type }: Pick<VectorFeature, "id" | "type">,
    tags: Tags,
    pairs: readonly number[],
    shape: Piece,
    extent: number,
  ) {
    [this.id, this.type, this.#tags, this.#pairs] = [id, type, tags, pairs];
    [this.#shape, this.#limit] = [shape, FARTHEST * extent];
  }

  tag(key: string): TagValue | undefined {
    const number = this.#tags.keys.get(key);
    if (number === undefined) return undefined;
    for (let i = 0; i + 1 < this.#pairs.length; i += 2)
      if (this.#pairs[i] === number) return this.#tags.valueAt(this.#pairs[i + 1]!);
    return undefined;
  }

  parts(): number[][] {
    const from = new Piece(this.#shape.rest());
    const parts: number[][] = [];
    let part: number[] | null = null;
    let [x, y] = [0, 0];
    while (from.isLeft) {
      const command = from.number();
      const what = command % 8;
      // To another place, along a line to one, or back to where the ring began, which is
      // known of a ring anyway.
      if (what === 7) {
        part = null;
        continue;
      }
      if (what !== 1 && what !== 2) return [];
      for (let left = Math.floor(command / 8); left > 0 && from.isLeft; left--) {
        x += unfold(from.number());
        y += unfold(from.number());
        if (!from.isGood || !(Math.abs(x) <= this.#limit && Math.abs(y) <= this.#limit))
          return [];
        if (what === 1 || part === null) parts.push((part = []));
        part.push(x, y);
      }
    }
    const least = this.type === "point" ? 2 : this.type === "line" ? 4 : 6;
    return from.isGood ? parts.filter((one) => one.length >= least) : [];
  }
}

/** One layer; null for one that cannot be read, or that is not among the wanted. */
function readLayer(piece: Piece, wanted: ReadonlySet<string>): VectorLayer | null {
  let name = "";
  let extent = 4096;
  const tags = new Tags();
  const raw: Piece[] = [];
  while (piece.isLeft) {
    const { field, kind } = piece.key();
    if (field === 1 && kind === PIECE) {
      name = textOf(piece.piece());
      if (!wanted.has(name)) return null;
    } else if (field === 2 && kind === PIECE) raw.push(piece.piece());
    else if (field === 3 && kind === PIECE) tags.key(textOf(piece.piece()));
    else if (field === 4 && kind === PIECE) tags.value(piece.piece());
    else if (field === 5 && kind === VARINT) extent = piece.number();
    else piece.skip(kind);
  }
  if (!wanted.has(name) || !(extent >= 1 && extent <= 65_536)) return null;
  const features = raw.flatMap((one): VectorFeature[] => {
    let id: number | null = null;
    let type: FeatureType | null = null;
    let pairs: Piece | null = null;
    let shape: Piece | null = null;
    while (one.isLeft) {
      const { field, kind } = one.key();
      if (field === 1 && kind === VARINT) id = one.number();
      else if (field === 2 && kind === PIECE) pairs = one.piece();
      else if (field === 3 && kind === VARINT) type = TYPES[one.number()] ?? null;
      else if (field === 4 && kind === PIECE) shape = one.piece();
      else one.skip(kind);
    }
    if (!one.isGood || type === null || shape === null) return [];
    const numbers: number[] = [];
    while (pairs?.isLeft) numbers.push(pairs.number());
    return [new Feature({ id, type }, tags, numbers, shape, extent)];
  });
  return { name, extent, features };
}

/**
 * The wanted layers of a tile. Null for bytes that are no vector tile; a layer or a
 * feature that cannot be read is left out.
 */
export function readVectorTile(
  bytes: Uint8Array,
  wanted: ReadonlySet<string>,
): VectorLayer[] | null {
  const file = new Piece(bytes);
  const layers: VectorLayer[] = [];
  while (file.isLeft) {
    const { field, kind } = file.key();
    if (field === 3 && kind === PIECE) {
      const layer = readLayer(file.piece(), wanted);
      if (layer !== null) layers.push(layer);
    } else file.skip(kind);
  }
  return file.isGood ? layers : null;
}

/**
 * The bytes of a file that may be packed with gzip, `most` at the most; null for more,
 * and for what cannot be unpacked. Browsers unpack what a service says is packed, but not
 * every service says so.
 */
export async function unpacked(
  file: Uint8Array,
  most: number,
): Promise<Uint8Array | null> {
  if (file[0] !== 0x1f || file[1] !== 0x8b) return file.length > most ? null : file;
  const reader = new Blob([file.slice()])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > most) {
        void reader.cancel().catch(() => {});
        return null;
      }
      parts.push(value);
    }
  } catch {
    return null;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
