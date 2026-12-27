// SPDX-License-Identifier: GPL-3.0-or-later

// Tiles for the tests, of heights made up here: no test ever fetches anything from a
// service. A small writer of lossless WebP (https://www.rfc-editor.org/rfc/rfc9649) for
// pictures of whole heights from 0 to 2 047 metres. Not part of the program.

/** Bits from the lowest of each byte on. */
class Written {
  readonly bytes: number[] = [];
  #count = 0;

  add(value: number, size: number): void {
    for (let i = 0; i < size; i++) {
      if (this.#count % 8 === 0) this.bytes.push(0);
      const last = this.bytes.length - 1;
      this.bytes[last] = this.bytes[last]! | (((value >>> i) & 1) << (this.#count % 8));
      this.#count++;
    }
  }

  /** A code is read from its highest bit on. */
  code(value: number, size: number): void {
    for (let i = size - 1; i >= 0; i--) this.add(value >>> i, 1);
  }
}

/** Writes a prefix code with a code this long for each symbol; what writes a symbol with it. */
function writeCode(bits: Written, lengths: readonly number[]): (symbol: number) => void {
  // The lengths are told by a code of their own: here all from 0 to 15 with four bits each.
  bits.add(0, 1);
  bits.add(15, 4);
  for (const symbol of [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
    bits.add(symbol < 16 ? 4 : 0, 3);
  bits.add(0, 1);
  for (const length of lengths) bits.code(length, 4);
  const codes = new Map<number, readonly [code: number, size: number]>();
  let code = 0;
  for (let size = 1; size <= 15; size++, code <<= 1)
    for (const [symbol, length] of lengths.entries())
      if (length === size) codes.set(symbol, [code++, size]);
  return (symbol) => bits.code(...codes.get(symbol)!);
}

/** A code with one symbol, which takes no bits. */
function writeOnly(bits: Written, symbol: number): void {
  bits.add(1, 1);
  bits.add(0, 1);
  bits.add(1, 1);
  bits.add(symbol, 8);
}

const SIDE = 512;
/** Heights are the same for so many rows, so that a tile is as small as the service's. */
const ROWS = 4;
/** "As the row above": the symbol for copies of 385 to 512 pixels, and the bits for 512. */
const COPY = 256 + 17;
/** The red of a height from 0 to 255 metres. */
const RED = 128;

/** The file of a tile whose pixels have these heights, in whole metres from 0 to 2 047. */
export function heightTile(
  height: (x: number, y: number) => number,
): Uint8Array<ArrayBuffer> {
  const bits = new Written();
  bits.add(0x2f, 8);
  bits.add(SIDE - 1, 14);
  bits.add(SIDE - 1, 14);
  // Not transparent, version 0, no transforms, no list of colours used before, one part.
  bits.add(0, 1 + 3 + 1 + 1 + 1);
  const green = writeCode(
    bits,
    Array.from({ length: 256 + 24 }, (_, i) => (i < 256 ? 9 : i === COPY ? 1 : 0)),
  );
  const red = writeCode(
    bits,
    Array.from({ length: 256 }, (_, i) => (i >= RED && i < RED + 8 ? 3 : 0)),
  );
  writeOnly(bits, 0);
  writeOnly(bits, 255);
  // The nearest there is: the pixel above.
  writeOnly(bits, 0);
  for (let y = 0; y < SIDE; y++) {
    if (y % ROWS !== 0) {
      green(COPY);
      bits.add(127, 7);
      continue;
    }
    for (let x = 0; x < SIDE; x++) {
      const metres = Math.max(0, Math.min(2047, Math.round(height(x, y))));
      green(metres & 255);
      red(RED + (metres >> 8));
    }
  }
  return riff(Uint8Array.from(bits.bytes));
}

/** A WebP file with a lossless picture in it. */
function riff(picture: Uint8Array): Uint8Array<ArrayBuffer> {
  const even = picture.length + (picture.length % 2);
  const file = new Uint8Array(20 + even);
  const view = new DataView(file.buffer);
  const word = (at: number, text: string): void =>
    file.set(new TextEncoder().encode(text), at);
  word(0, "RIFF");
  view.setUint32(4, 12 + even, true);
  word(8, "WEBP");
  word(12, "VP8L");
  view.setUint32(16, picture.length, true);
  file.set(picture, 20);
  return file;
}
