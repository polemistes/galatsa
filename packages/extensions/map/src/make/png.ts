// SPDX-License-Identifier: GPL-3.0-or-later

// Writes a picture as a PNG file (https://www.w3.org/TR/png-3/) of one byte a
// pixel, each a colour from a list. Written here and not by a canvas: the
// pixels are then those that were worked out in every browser, where one cannot
// write WebP with transparency and another keeps other numbers, and it needs no
// canvas in the worker. Numbers that lie close must stand for colours that do,
// since each is stored as its difference from the ones beside it.

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** One byte a pixel, from a list of colours. */
const INDEXED = 3;

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crcOf(...parts: readonly Uint8Array[]): number {
  let c = 0xffffffff;
  for (const part of parts)
    for (const byte of part) c = CRC[(c ^ byte) & 255]! ^ (c >>> 8);
  return ~c >>> 0;
}

function chunk(name: string, data: Uint8Array<ArrayBuffer>): Blob {
  const type = new TextEncoder().encode(name);
  const number = (value: number): Uint8Array<ArrayBuffer> => {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, value);
    return bytes;
  };
  return new Blob([number(data.length), type, data, number(crcOf(type, data))]);
}

/** What the pixel is expected to be from the ones before it (PNG's own rule, "Paeth"). */
function expected(west: number, north: number, corner: number): number {
  const guess = west + north - corner;
  const [a, b, c] = [
    Math.abs(guess - west),
    Math.abs(guess - north),
    Math.abs(guess - corner),
  ];
  return a <= b && a <= c ? west : b <= c ? north : corner;
}

/** The rows as PNG stores them: each pixel's difference from what is expected, under a filter. */
function filtered(pixels: Uint8Array, width: number, height: number) {
  const out = new Uint8Array(height * (width + 1));
  const [across, down, both] = [0, 1, 2].map(() => new Uint8Array(width)) as [
    Uint8Array,
    Uint8Array,
    Uint8Array,
  ];
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const sums = [0, 0, 0];
    for (let x = 0; x < width; x++) {
      const here = pixels[row + x]!;
      const west = x > 0 ? pixels[row + x - 1]! : 0;
      const north = y > 0 ? pixels[row + x - width]! : 0;
      const corner = x > 0 && y > 0 ? pixels[row + x - width - 1]! : 0;
      across[x] = here - west;
      down[x] = here - north;
      both[x] = here - expected(west, north, corner);
      sums[0]! += Math.abs((across[x]! << 24) >> 24);
      sums[1]! += Math.abs((down[x]! << 24) >> 24);
      sums[2]! += Math.abs((both[x]! << 24) >> 24);
    }
    // The one with the smallest numbers packs best, nearly always.
    const least = sums.indexOf(Math.min(...sums));
    out[row + y] = [1, 2, 4][least]!;
    out.set([across, down, both][least]!, row + y + 1);
  }
  return out;
}

/**
 * The bytes of a PNG file. `pixels` are numbers in `colours`, which has four
 * bytes for each: red, green, blue and how opaque it is.
 */
export async function writePng(
  pixels: Uint8Array,
  width: number,
  height: number,
  colours: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, INDEXED, 0, 0, 0], 8);
  const count = colours.length / 4;
  const palette = new Uint8Array(3 * count);
  const opacity = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    palette.set(colours.subarray(4 * i, 4 * i + 3), 3 * i);
    opacity[i] = colours[4 * i + 3]!;
  }
  const packed = new Blob([filtered(pixels, width, height)])
    .stream()
    .pipeThrough(new CompressionStream("deflate"));
  const file = new Blob([
    new Uint8Array(SIGNATURE),
    chunk("IHDR", header),
    chunk("PLTE", palette),
    chunk("tRNS", opacity),
    chunk("IDAT", new Uint8Array(await new Response(packed).arrayBuffer())),
    chunk("IEND", new Uint8Array(0)),
  ]);
  return new Uint8Array(await file.arrayBuffer());
}
