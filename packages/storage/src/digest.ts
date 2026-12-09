// SPDX-License-Identifier: GPL-3.0-or-later

// An asset's id and checksum computed in one pass over its bytes, a piece at a
// time, so that no asset is ever read whole into one buffer to be hashed
// (docs/adr/0006-storage.md, section 4.4). The id is "sha256-" and the
// lowercase hex SHA-256 of the bytes (docs/adr/0001, section 8.1); the
// checksum is the zip format's CRC-32, kept beside the asset so that a file
// can be written without reading the asset twice.
//
// Web Crypto has no incremental digest, so SHA-256 is computed here (FIPS
// 180-4). It gives the same value as Web Crypto (tested).

import type { AssetId } from "@galatsa/core";

const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
  0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
  0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
  0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
  0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
  0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
  0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
]);

/** SHA-256 over bytes given a piece at a time. */
export class Sha256 {
  readonly #h = new Int32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
    0x5be0cd19,
  ]);
  readonly #w = new Int32Array(64);
  /** Bytes of an unfinished block. */
  readonly #block = new Uint8Array(64);
  #filled = 0;
  /** Bytes taken in all. */
  #length = 0;

  update(data: Uint8Array): void {
    let at = 0;
    this.#length += data.length;
    if (this.#filled > 0) {
      const take = Math.min(64 - this.#filled, data.length);
      this.#block.set(data.subarray(0, take), this.#filled);
      this.#filled += take;
      at = take;
      if (this.#filled < 64) return;
      this.#blocks(this.#block, 0, 64);
      this.#filled = 0;
    }
    const whole = at + ((data.length - at) & ~63);
    if (whole > at) this.#blocks(data, at, whole);
    if (whole < data.length) {
      this.#block.set(data.subarray(whole), 0);
      this.#filled = data.length - whole;
    }
  }

  /** The digest; the object is not used afterwards. */
  digest(): Uint8Array {
    const bits = this.#length * 8;
    const tail = new Uint8Array(this.#filled + 1 < 57 ? 64 : 128);
    tail.set(this.#block.subarray(0, this.#filled));
    tail[this.#filled] = 0x80;
    const view = new DataView(tail.buffer);
    view.setUint32(tail.length - 8, Math.floor(bits / 2 ** 32));
    view.setUint32(tail.length - 4, bits >>> 0);
    this.#blocks(tail, 0, tail.length);
    const out = new Uint8Array(32);
    const result = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) result.setInt32(i * 4, this.#h[i]!);
    return out;
  }

  /** Runs the compression over the 64-byte blocks of `data` from `start` to `end`. */
  #blocks(data: Uint8Array, start: number, end: number): void {
    const w = this.#w;
    const h = this.#h;
    let h0 = h[0]!;
    let h1 = h[1]!;
    let h2 = h[2]!;
    let h3 = h[3]!;
    let h4 = h[4]!;
    let h5 = h[5]!;
    let h6 = h[6]!;
    let h7 = h[7]!;
    for (let p = start; p < end; p += 64) {
      for (let i = 0; i < 16; i++) {
        const j = p + i * 4;
        w[i] =
          (data[j]! << 24) | (data[j + 1]! << 16) | (data[j + 2]! << 8) | data[j + 3]!;
      }
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15]!;
        const b = w[i - 2]!;
        const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
        const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
        w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0;
      }
      let a = h0;
      let b = h1;
      let c = h2;
      let d = h3;
      let e = h4;
      let f = h5;
      let g = h6;
      let hh = h7;
      for (let i = 0; i < 64; i++) {
        const s1 =
          ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const t1 = (hh + s1 + ch + K[i]! + w[i]!) | 0;
        const s0 =
          ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (s0 + maj) | 0;
        hh = g;
        g = f;
        f = e;
        e = (d + t1) | 0;
        d = c;
        c = b;
        b = a;
        a = (t1 + t2) | 0;
      }
      h0 = (h0 + a) | 0;
      h1 = (h1 + b) | 0;
      h2 = (h2 + c) | 0;
      h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0;
      h5 = (h5 + f) | 0;
      h6 = (h6 + g) | 0;
      h7 = (h7 + hh) | 0;
    }
    h[0] = h0;
    h[1] = h1;
    h[2] = h2;
    h[3] = h3;
    h[4] = h4;
    h[5] = h5;
    h[6] = h6;
    h[7] = h7;
  }
}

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

/** The zip format's CRC-32 over bytes given a piece at a time. */
export class Crc32 {
  #crc = -1;

  update(data: Uint8Array): void {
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
  }

  value(): number {
    return (this.#crc ^ -1) >>> 0;
  }
}

/** What one pass over an asset's bytes gives. */
export interface AssetDigest {
  readonly id: AssetId;
  /** The zip format's CRC-32 of the bytes. */
  readonly crc32: number;
  readonly size: number;
}

function hex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

/** The id, CRC-32 and size of bytes given a piece at a time. */
export async function digestChunks(
  chunks: AsyncIterable<Uint8Array>,
): Promise<AssetDigest> {
  const sha = new Sha256();
  const crc = new Crc32();
  let size = 0;
  for await (const chunk of chunks) {
    sha.update(chunk);
    crc.update(chunk);
    size += chunk.length;
  }
  return { id: `sha256-${hex(sha.digest())}`, crc32: crc.value(), size };
}

/**
 * How many bytes one piece is when a Blob or a stored asset is read a piece
 * at a time (docs/adr/0006-storage.md, section 4.4: a value chosen from the
 * measurement there; small enough that hashing one piece on the editing
 * thread stays within a frame or two).
 */
export const CHUNK_BYTES = 4 * 1024 * 1024;

/** A Blob's bytes, a piece at a time. */
export async function* blobChunks(
  blob: Blob,
  size: number = CHUNK_BYTES,
): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < blob.size; at += size) {
    yield new Uint8Array(
      await blob.slice(at, Math.min(blob.size, at + size)).arrayBuffer(),
    );
  }
}

/** The id, CRC-32 and size of a Blob, read a piece at a time. */
export function digestBlob(blob: Blob, size?: number): Promise<AssetDigest> {
  return digestChunks(blobChunks(blob, size));
}
