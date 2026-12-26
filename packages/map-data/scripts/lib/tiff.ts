// SPDX-License-Identifier: GPL-3.0-or-later

// Reads the one kind of TIFF file that the heights come as: a single band of 32-bit
// floating point numbers in tiles, packed with deflate after the floating point
// predictor. Anything else is an error. (The formats: TIFF 6.0, and Adobe's technical
// note 3 for the predictor; the place on the globe is in the tags of GeoTIFF.)

import { unzlibSync } from "fflate";

export interface HeightRaster {
  readonly width: number;
  readonly height: number;
  /** Degrees per cell, the same both ways. */
  readonly cell: number;
  /** The western and northern edge in degrees. */
  readonly west: number;
  readonly north: number;
  /** Row by row from the north. */
  readonly values: Float32Array;
}

const TAGS = {
  width: 256,
  height: 257,
  bits: 258,
  compression: 259,
  samples: 277,
  predictor: 317,
  tileWidth: 322,
  tileHeight: 323,
  offsets: 324,
  counts: 325,
  format: 339,
  scale: 33550,
  tiepoint: 33922,
} as const;

export function readHeightTiff(file: Uint8Array): HeightRaster {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (view.getUint16(0, true) !== 0x4949 || view.getUint16(2, true) !== 42) {
    throw new Error("Not a TIFF file with the lowest byte first.");
  }
  const tags = new Map<number, number[]>();
  const directory = view.getUint32(4, true);
  for (let i = 0; i < view.getUint16(directory, true); i++) {
    const at = directory + 2 + i * 12;
    const type = view.getUint16(at + 2, true);
    const count = view.getUint32(at + 4, true);
    const size = { 3: 2, 4: 4, 12: 8 }[type];
    if (size === undefined) continue;
    const from = size * count <= 4 ? at + 8 : view.getUint32(at + 8, true);
    tags.set(
      view.getUint16(at, true),
      Array.from({ length: count }, (_, n) => {
        const place = from + n * size;
        if (type === 3) return view.getUint16(place, true);
        return type === 4 ? view.getUint32(place, true) : view.getFloat64(place, true);
      }),
    );
  }
  const list = (name: keyof typeof TAGS): number[] => {
    const values = tags.get(TAGS[name]);
    if (!values) throw new Error(`The TIFF file does not say its ${name}.`);
    return values;
  };
  const one = (name: keyof typeof TAGS): number => list(name)[0]!;
  if (
    one("bits") !== 32 ||
    one("format") !== 3 ||
    one("samples") !== 1 ||
    one("compression") !== 8 ||
    one("predictor") !== 3
  ) {
    throw new Error("Not a TIFF file of packed floating point numbers.");
  }
  const width = one("width");
  const height = one("height");
  const tileWidth = one("tileWidth");
  const tileHeight = one("tileHeight");
  const [cell, down] = list("scale");
  const [column, row, , west, north] = list("tiepoint");
  if (cell !== down || column !== 0 || row !== 0) {
    throw new Error("The TIFF file does not lie on the globe as expected.");
  }
  const values = new Float32Array(width * height);
  const offsets = list("offsets");
  const counts = list("counts");
  const across = Math.ceil(width / tileWidth);
  const number = new DataView(new ArrayBuffer(4));
  for (const [tile, offset] of offsets.entries()) {
    const plain = unzlibSync(file.subarray(offset, offset + counts[tile]!));
    if (plain.length !== tileWidth * tileHeight * 4) {
      throw new Error("The TIFF file is damaged.");
    }
    const left = (tile % across) * tileWidth;
    const top = Math.floor(tile / across) * tileHeight;
    for (let y = 0; y < tileHeight && top + y < height; y++) {
      // In a row the highest bytes of all numbers come first, then the next highest,
      // and each byte is what it adds to the one before.
      const line = plain.subarray(y * tileWidth * 4, (y + 1) * tileWidth * 4);
      for (let i = 1; i < line.length; i++) line[i] = line[i]! + line[i - 1]!;
      for (let x = 0; x < tileWidth && left + x < width; x++) {
        for (let byte = 0; byte < 4; byte++) {
          number.setUint8(byte, line[byte * tileWidth + x]!);
        }
        values[(top + y) * width + left + x] = number.getFloat32(0);
      }
    }
  }
  return { width, height, cell: cell!, west: west!, north: north!, values };
}
