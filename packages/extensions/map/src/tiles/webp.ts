// SPDX-License-Identifier: GPL-3.0-or-later

// Reads a lossless WebP picture (VP8L, https://www.rfc-editor.org/rfc/rfc9649) into its
// very numbers. Tiles of heights have a height in the colours of each pixel, where one
// step of red is 256 metres, so a number that is one off is a tower or a pit. A browser
// gives a picture's pixels only through a canvas, and some change them a little there on
// purpose, so that pages cannot tell browsers apart by them
// (docs/adr/0088-finer-heights.md).
//
// The file is from somebody else: nothing here throws, whatever it holds; its size is
// known before anything is made for it; and there is no work without bytes to read or
// pixels to fill.

export interface Pixels {
  readonly width: number;
  readonly height: number;
  /** Row by row: how opaque, red, green and blue, eight bits each, the first the highest. */
  readonly argb: Uint32Array;
}

/** What stops the reading of a file: it is not what it should be. Caught here. */
class Damaged extends Error {}

/** Bits from the lowest of each byte on. */
class Bits {
  readonly #bytes: Uint8Array;
  #at: number;
  #held = 0;
  #count = 0;

  constructor(bytes: Uint8Array, at: number) {
    this.#bytes = bytes;
    this.#at = at;
  }

  /** The next bits without taking them, up to 16; zeros after the end. */
  peek(count: number): number {
    while (this.#count < count) {
      this.#held |= (this.#bytes[this.#at++] ?? 0) << this.#count;
      this.#count += 8;
    }
    return this.#held & ((1 << count) - 1);
  }

  skip(count: number): void {
    this.#held >>>= count;
    this.#count -= count;
    if (this.#at - (this.#count >> 3) > this.#bytes.length) throw new Damaged();
  }

  read(count: number): number {
    if (count > 16) {
      const low = this.read(16);
      return low + this.read(count - 16) * 65536;
    }
    const value = this.peek(count);
    this.skip(count);
    return value;
  }
}

const LONGEST_CODE = 15;
/** Codes up to this long are found with one look. */
const QUICK = 8;

/** A prefix code: which symbol the next bits are. */
class Code {
  /** By the next QUICK bits: the symbol and, in the low four bits, how long its code is; 0 for a longer one. */
  readonly #quick = new Uint16Array(1 << QUICK);
  readonly #counts = new Uint16Array(LONGEST_CODE + 1);
  readonly #symbols: Uint16Array;
  /** The only symbol there is, which takes no bits; -1 where there are more. */
  readonly #only: number;

  constructor(lengths: Uint8Array) {
    const counts = this.#counts;
    for (const length of lengths) counts[length]!++;
    const used = lengths.length - counts[0]!;
    counts[0] = 0;
    const starts = new Uint16Array(LONGEST_CODE + 2);
    let room = 1;
    for (let length = 1; length <= LONGEST_CODE; length++) {
      room = room * 2 - counts[length]!;
      if (room < 0) throw new Damaged();
      starts[length + 1] = starts[length]! + counts[length]!;
    }
    if (used === 0 || (room > 0 && used > 1)) throw new Damaged();
    this.#symbols = new Uint16Array(used);
    for (const [symbol, length] of lengths.entries())
      if (length !== 0) this.#symbols[starts[length]!++] = symbol;
    this.#only = used === 1 ? this.#symbols[0]! : -1;
    if (used === 1) return;
    let code = 0;
    let index = 0;
    for (let length = 1; length <= QUICK; length++) {
      for (let i = 0; i < counts[length]!; i++, code++, index++) {
        let turned = 0;
        for (let bit = 0; bit < length; bit++)
          turned |= ((code >> bit) & 1) << (length - 1 - bit);
        const entry = (this.#symbols[index]! << 4) | length;
        for (let at = turned; at < 1 << QUICK; at += 1 << length) this.#quick[at] = entry;
      }
      code <<= 1;
    }
  }

  next(bits: Bits): number {
    if (this.#only >= 0) return this.#only;
    const next = bits.peek(LONGEST_CODE);
    const quick = this.#quick[next & ((1 << QUICK) - 1)]!;
    if (quick !== 0) {
      bits.skip(quick & 15);
      return quick >> 4;
    }
    let [code, first, index] = [0, 0, 0];
    for (let length = 1; length <= LONGEST_CODE; length++) {
      code |= (next >> (length - 1)) & 1;
      const count = this.#counts[length]!;
      if (code - first < count) {
        bits.skip(length);
        return this.#symbols[index + code - first]!;
      }
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Damaged();
  }
}

/** The order the lengths of the codes for code lengths are in. */
const LENGTH_ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

/** For the lengths 16 to 18: how many bits tell how many times over, and the least it is. */
const REPEATS = [
  [2, 3],
  [3, 3],
  [7, 11],
] as const;

function readCode(bits: Bits, symbols: number): Code {
  const lengths = new Uint8Array(symbols);
  if (bits.read(1) === 1) {
    const hasTwo = bits.read(1) === 1;
    const first = bits.read(bits.read(1) === 1 ? 8 : 1);
    const second = hasTwo ? bits.read(8) : first;
    if (first >= symbols || second >= symbols) throw new Damaged();
    lengths[first] = 1;
    lengths[second] = 1;
    return new Code(lengths);
  }
  const own = new Uint8Array(LENGTH_ORDER.length);
  const count = 4 + bits.read(4);
  for (let i = 0; i < count; i++) own[LENGTH_ORDER[i]!] = bits.read(3);
  const code = new Code(own);
  let left = symbols;
  if (bits.read(1) === 1) {
    left = 2 + bits.read(2 + 2 * bits.read(3));
    if (left > symbols) throw new Damaged();
  }
  let before = 8;
  for (let symbol = 0; symbol < symbols && left > 0; left--) {
    const length = code.next(bits);
    if (length < 16) {
      lengths[symbol++] = length;
      if (length !== 0) before = length;
      continue;
    }
    const [size, least] = REPEATS[length - 16]!;
    const end = symbol + least + bits.read(size);
    if (end > symbols) throw new Damaged();
    if (length === 16) lengths.fill(before, symbol, end);
    symbol = end;
  }
  return new Code(lengths);
}

const LITERALS = 256;
const LENGTHS = 24;
const DISTANCES = 40;
/** No encoder makes more groups of codes for a picture this small, and each takes memory. */
const MOST_GROUPS = 4096;

/** The first distances are to the pixels nearest the one that is copied to, nearest first. */
const NEAR: readonly (readonly [across: number, up: number])[] = Array.from(
  { length: 8 * 16 },
  (_, i) => [8 - (i % 16), i >> 4] as const,
)
  .filter(([across, up]) => up > 0 || across > 0)
  .sort(
    ([a, b], [c, d]) =>
      a * a + b * b - (c * c + d * d) || Math.abs(a) - Math.abs(c) || c - a,
  );

/** A number told by a symbol and some bits after it: how long a copy is, or from how far back. */
function extended(symbol: number, bits: Bits): number {
  if (symbol < 4) return symbol + 1;
  const more = (symbol - 2) >> 1;
  return ((2 + (symbol & 1)) << more) + bits.read(more) + 1;
}

/** How many squares of 2 ** `size` pixels a side takes. */
const squares = (side: number, size: number): number =>
  (side + (1 << size) - 1) >> size;

/** The codes of one part of a picture: green and copies, red, blue, opacity, distance. */
type Group = readonly [Code, Code, Code, Code, Code];

/** Reads the pixels of a picture, or of one that a transform is told by. */
function readPixels(
  bits: Bits,
  width: number,
  height: number,
  isMain: boolean,
): Uint32Array {
  const cacheBits = bits.read(1) === 1 ? bits.read(4) : 0;
  if (cacheBits > 11) throw new Damaged();
  const cache = new Uint32Array(cacheBits === 0 ? 0 : 1 << cacheBits);
  let parts: Uint32Array | null = null;
  let size = 0;
  let across = 0;
  let count = 1;
  if (isMain && bits.read(1) === 1) {
    size = bits.read(3) + 2;
    across = squares(width, size);
    parts = readPixels(bits, across, squares(height, size), false);
    for (let i = 0; i < parts.length; i++) {
      parts[i] = (parts[i]! >>> 8) & 0xffff;
      count = Math.max(count, parts[i]! + 1);
    }
    if (count > MOST_GROUPS) throw new Damaged();
  }
  const groups = Array.from({ length: count }, (): Group => [
    readCode(bits, LITERALS + LENGTHS + cache.length),
    readCode(bits, LITERALS),
    readCode(bits, LITERALS),
    readCode(bits, LITERALS),
    readCode(bits, DISTANCES),
  ]);
  const out = new Uint32Array(width * height);
  const keep = (pixel: number): void => {
    if (cacheBits > 0) cache[Math.imul(pixel, 0x1e35a7bd) >>> (32 - cacheBits)] = pixel;
  };
  for (let at = 0; at < out.length; ) {
    const part =
      parts === null
        ? 0
        : parts[(Math.floor(at / width) >> size) * across + ((at % width) >> size)]!;
    const [green, red, blue, opacity, distance] = groups[part]!;
    const symbol = green.next(bits);
    if (symbol < LITERALS) {
      const r = red.next(bits);
      const b = blue.next(bits);
      const pixel = ((opacity.next(bits) << 24) | (r << 16) | (symbol << 8) | b) >>> 0;
      keep(pixel);
      out[at++] = pixel;
    } else if (symbol < LITERALS + LENGTHS) {
      const length = extended(symbol - LITERALS, bits);
      const told = extended(distance.next(bits), bits);
      const near = NEAR[told - 1];
      const back =
        near === undefined
          ? told - NEAR.length
          : Math.max(1, near[1] * width + near[0]);
      if (back > at || at + length > out.length) throw new Damaged();
      for (const end = at + length; at < end; at++) {
        const pixel = out[at - back]!;
        keep(pixel);
        out[at] = pixel;
      }
    } else {
      const pixel = cache[symbol - LITERALS - LENGTHS]!;
      keep(pixel);
      out[at++] = pixel;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Transforms: what was done to the pixels to make them pack better
// ---------------------------------------------------------------------------

/** Two pixels added, colour by colour. */
const plus = (a: number, b: number): number =>
  ((((a & 0xff00ff00) >>> 0) + ((b & 0xff00ff00) >>> 0)) & 0xff00ff00) |
  (((a & 0x00ff00ff) + (b & 0x00ff00ff)) & 0x00ff00ff);

/** The mean of two pixels, colour by colour, rounded down. */
const mean = (a: number, b: number): number => (((a ^ b) & 0xfefefefe) >>> 1) + (a & b);

/** Each of a pixel's four numbers from those at the same place in three others. */
function each(
  a: number,
  b: number,
  c: number,
  make: (a: number, b: number, c: number) => number,
): number {
  let out = 0;
  for (let shift = 0; shift < 32; shift += 8) {
    const value = make((a >>> shift) & 255, (b >>> shift) & 255, (c >>> shift) & 255);
    out |= Math.max(0, Math.min(255, value)) << shift;
  }
  return out;
}

/** The one of two pixels that is nearer to both of them together less the third. */
function nearer(west: number, north: number, corner: number): number {
  let beside = 0;
  for (let shift = 0; shift < 32; shift += 8) {
    const c = (corner >>> shift) & 255;
    beside +=
      Math.abs(((north >>> shift) & 255) - c) - Math.abs(((west >>> shift) & 255) - c);
  }
  return beside < 0 ? west : north;
}

/** What a pixel is expected to be from the ones to the west, north, north-west and north-east. */
function expected(mode: number, w: number, n: number, nw: number, ne: number): number {
  switch (mode) {
    case 1:
      return w;
    case 2:
      return n;
    case 3:
      return ne;
    case 4:
      return nw;
    case 5:
      return mean(mean(w, ne), n);
    case 6:
      return mean(w, nw);
    case 7:
      return mean(w, n);
    case 8:
      return mean(nw, n);
    case 9:
      return mean(n, ne);
    case 10:
      return mean(mean(w, nw), mean(n, ne));
    case 11:
      return nearer(w, n, nw);
    case 12:
      return each(w, n, nw, (a, b, c) => a + b - c);
    case 13:
      return each(mean(w, n), nw, 0, (a, b) => a + Math.trunc((a - b) / 2));
    default:
      return 0xff000000;
  }
}

/** Undoes "each pixel is stored as its difference from what is expected". */
function unpredict(pixels: Uint32Array, width: number, modes: Uint32Array, size: number) {
  const across = squares(width, size);
  for (let at = 0; at < pixels.length; at++) {
    const x = at % width;
    const y = (at - x) / width;
    const mode = (modes[(y >> size) * across + (x >> size)]! >>> 8) & 15;
    const guess =
      at === 0
        ? 0xff000000
        : y === 0
          ? pixels[at - 1]!
          : x === 0
            ? pixels[at - width]!
            : // North-east of the last in a row is the first of its own row.
              expected(
                mode,
                pixels[at - 1]!,
                pixels[at - width]!,
                pixels[at - width - 1]!,
                pixels[at - width + 1]!,
              );
    pixels[at] = plus(pixels[at]!, guess);
  }
}

const signed = (byte: number): number => (byte << 24) >> 24;
const share = (times: number, colour: number): number =>
  (signed(times & 255) * signed(colour & 255)) >> 5;

/** Undoes "red and blue are stored without a share of green, and blue of red". */
function uncross(pixels: Uint32Array, width: number, shares: Uint32Array, size: number) {
  const across = squares(width, size);
  for (let at = 0; at < pixels.length; at++) {
    const x = at % width;
    const told = shares[(((at - x) / width) >> size) * across + (x >> size)]!;
    const pixel = pixels[at]!;
    const green = pixel >>> 8;
    const red = ((pixel >>> 16) + share(told, green)) & 255;
    const blue = (pixel + share(told >>> 8, green) + share(told >>> 16, red)) & 255;
    pixels[at] = (pixel & 0xff00ff00) | (red << 16) | blue;
  }
}

function addGreen(pixels: Uint32Array): void {
  for (let at = 0; at < pixels.length; at++) {
    const green = (pixels[at]! >>> 8) & 255;
    pixels[at] = plus(pixels[at]!, (green << 16) | green);
  }
}

/** Undoes "a pixel is a number in a list of colours", with several to a pixel where the list is short. */
function unlist(
  packed: Uint32Array,
  width: number,
  height: number,
  colours: Uint32Array,
  size: number,
): Uint32Array {
  const across = squares(width, size);
  const each = 8 >> size;
  const out = new Uint32Array(width * height);
  for (let at = 0; at < out.length; at++) {
    const x = at % width;
    const held = (packed[((at - x) / width) * across + (x >> size)]! >>> 8) & 255;
    const number = (held >> ((x & ((1 << size) - 1)) * each)) & ((1 << each) - 1);
    out[at] = colours[number] ?? 0;
  }
  return out;
}

const SIGNATURE = 0x2f;

function readPicture(
  file: Uint8Array,
  isExpected: (width: number, height: number) => boolean,
): Pixels {
  const start = losslessPart(file);
  if (start === null || file[start] !== SIGNATURE) throw new Damaged();
  const bits = new Bits(file, start + 1);
  const width = bits.read(14) + 1;
  const height = bits.read(14) + 1;
  // Whether it says that some of it is transparent does not matter to what is in it.
  bits.read(1);
  if (bits.read(3) !== 0 || !isExpected(width, height)) throw new Damaged();
  const undo: ((pixels: Uint32Array) => Uint32Array)[] = [];
  const seen = new Set<number>();
  /** How wide the picture is that is stored: less where several pixels are in one. */
  let stored = width;
  while (bits.read(1) === 1) {
    const kind = bits.read(2);
    if (seen.has(kind)) throw new Damaged();
    seen.add(kind);
    const wide = stored;
    if (kind === 2) {
      undo.push((pixels) => {
        addGreen(pixels);
        return pixels;
      });
    } else if (kind === 3) {
      const count = bits.read(8) + 1;
      const colours = readPixels(bits, count, 1, false);
      for (let i = 1; i < count; i++) colours[i] = plus(colours[i]!, colours[i - 1]!);
      const size = count <= 2 ? 3 : count <= 4 ? 2 : count <= 16 ? 1 : 0;
      stored = squares(wide, size);
      undo.push((pixels) => unlist(pixels, wide, height, colours, size));
    } else {
      const size = bits.read(3) + 2;
      const told = readPixels(bits, squares(wide, size), squares(height, size), false);
      const act = kind === 0 ? unpredict : uncross;
      undo.push((pixels) => {
        act(pixels, wide, told, size);
        return pixels;
      });
    }
  }
  let argb = readPixels(bits, stored, height, true);
  for (const step of undo.reverse()) argb = step(argb);
  return { width, height, argb };
}

/** Where the lossless picture begins in a file; null where there is none. */
function losslessPart(file: Uint8Array): number | null {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const word = (at: number): string => String.fromCharCode(...file.subarray(at, at + 4));
  if (file.length < 12 || word(0) !== "RIFF" || word(8) !== "WEBP") return null;
  for (let at = 12; at + 8 <= file.length; ) {
    if (word(at) === "VP8L") return at + 8;
    const size = view.getUint32(at + 4, true);
    at += 8 + size + (size % 2);
  }
  return null;
}

/**
 * The pixels of a lossless WebP file; null for anything else, a damaged file, and one of
 * a size that is not expected, for which nothing is read or made.
 */
export function readWebp(
  file: Uint8Array,
  isExpected: (width: number, height: number) => boolean,
): Pixels | null {
  try {
    return readPicture(file, isExpected);
  } catch (error) {
    if (error instanceof Damaged) return null;
    throw error;
  }
}
