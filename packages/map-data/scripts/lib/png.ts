// SPDX-License-Identifier: GPL-3.0-or-later

// Reads the one kind of PNG picture that the land cover comes as: a colour table of up
// to 256 colours and a byte per pixel. Anything else is an error. (The format:
// https://www.w3.org/TR/png-3/.)

import { unzlibSync } from "fflate";

export interface IndexedPicture {
  readonly width: number;
  readonly height: number;
  /** Red, green and blue of each colour, as one number: 0xrrggbb. */
  readonly colours: readonly number[];
  /** The colour of each pixel, row by row, as its place in `colours`. */
  readonly pixels: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function readIndexedPng(file: Uint8Array): IndexedPicture {
  if (SIGNATURE.some((byte, i) => file[i] !== byte)) throw new Error("Not a PNG file.");
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let width = 0;
  let height = 0;
  const colours: number[] = [];
  const packed: Uint8Array[] = [];
  for (let at = 8; ;) {
    if (at + 8 > file.length) throw new Error("The PNG file is cut short.");
    const length = view.getUint32(at);
    const type = String.fromCharCode(...file.subarray(at + 4, at + 8));
    const data = file.subarray(at + 8, at + 8 + length);
    if (data.length < length) throw new Error("The PNG file is cut short.");
    at += length + 12;
    if (type === "IHDR") {
      width = view.getUint32(16);
      height = view.getUint32(20);
      const [depth, colour, , , interlace] = data.subarray(8);
      if (depth !== 8 || colour !== 3 || interlace !== 0 || width * height > 2 ** 24) {
        throw new Error("Not a PNG file with a byte per pixel and a colour table.");
      }
    } else if (type === "PLTE") {
      for (let i = 0; i + 2 < length; i += 3) {
        colours.push(data[i]! * 65_536 + data[i + 1]! * 256 + data[i + 2]!);
      }
    } else if (type === "IDAT") packed.push(data);
    else if (type === "IEND") break;
  }
  const joined = new Uint8Array(packed.reduce((sum, part) => sum + part.length, 0));
  let filled = 0;
  for (const part of packed) {
    joined.set(part, filled);
    filled += part.length;
  }
  const stride = width + 1;
  const plain = unzlibSync(joined);
  if (plain.length !== stride * height) throw new Error("The PNG file is damaged.");
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const filter = plain[y * stride]!;
    const row = pixels.subarray(y * width, (y + 1) * width);
    if (filter === 0) {
      row.set(plain.subarray(y * stride + 1, (y + 1) * stride));
      continue;
    }
    const above = y > 0 ? pixels.subarray((y - 1) * width, y * width) : undefined;
    for (let x = 0; x < width; x++) {
      const left = x > 0 ? row[x - 1]! : 0;
      const up = above ? above[x]! : 0;
      const corner = above && x > 0 ? above[x - 1]! : 0;
      row[x] = plain[y * stride + 1 + x]! + predicted(filter, left, up, corner);
    }
  }
  for (const pixel of pixels) {
    if (pixel >= colours.length) {
      throw new Error("The PNG file has a colour that is not in its table.");
    }
  }
  return { width, height, colours, pixels };
}

function predicted(filter: number, left: number, up: number, corner: number): number {
  switch (filter) {
    case 1:
      return left;
    case 2:
      return up;
    case 3:
      return (left + up) >> 1;
    case 4: {
      const guess = left + up - corner;
      const a = Math.abs(guess - left);
      const b = Math.abs(guess - up);
      const c = Math.abs(guess - corner);
      return a <= b && a <= c ? left : b <= c ? up : corner;
    }
    default:
      throw new Error("The PNG file is damaged.");
  }
}
