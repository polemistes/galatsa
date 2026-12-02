// SPDX-License-Identifier: GPL-3.0-or-later

// A JPEG encoder that writes a picture as it comes, band by band from the
// top, so that a picture larger than any canvas (drawn in bands by the
// editor, docs/adr/0005 `BandRenderer`) is never held whole. A browser's own
// encoder needs the whole picture in one canvas.
//
// Written from the JPEG standard (ITU-T T.81, baseline sequential DCT,
// Huffman coding) and JFIF 1.02: YCbCr with the chroma halved both ways
// (4:2:0, as browsers' canvas encoders write it), the example quantization
// tables of Annex K.1 scaled by a quality as the Independent JPEG Group's
// library scales them, and the example Huffman tables of Annex K.3. The
// forward DCT is the scaled floating-point one of Arai, Agui and Nakajima,
// as in the IJG library's jfdctflt.c, with the scale folded into the
// quantization. What is not opaque is shown over white.

import type { ExportOutput, PixelBand } from "@galatsa/extension-api/editing";

/** The natural index (row × 8 + column) of each coefficient in zigzag order. */
const ZIGZAG = Uint8Array.of(
  0,
  1,
  8,
  16,
  9,
  2,
  3,
  10,
  17,
  24,
  32,
  25,
  18,
  11,
  4,
  5,
  12,
  19,
  26,
  33,
  40,
  48,
  41,
  34,
  27,
  20,
  13,
  6,
  7,
  14,
  21,
  28,
  35,
  42,
  49,
  56,
  57,
  50,
  43,
  36,
  29,
  22,
  15,
  23,
  30,
  37,
  44,
  51,
  58,
  59,
  52,
  45,
  38,
  31,
  39,
  46,
  53,
  60,
  61,
  54,
  47,
  55,
  62,
  63,
);

/** Annex K.1, table K.1: luminance, in natural order. */
const LUMA_Q = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57,
  69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55,
  64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103,
  99,
];

/** Annex K.1, table K.2: chrominance, in natural order. */
const CHROMA_Q = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99,
  99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];

/** A Huffman table as a JPEG file defines it: how many codes of each length, then the symbols. */
interface HuffmanSpec {
  readonly bits: readonly number[];
  readonly values: readonly number[];
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** Annex K.3, tables K.3 to K.6. */
const DC_LUMA: HuffmanSpec = {
  bits: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0],
  values: range(12),
};
const DC_CHROMA: HuffmanSpec = {
  bits: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0],
  values: range(12),
};
const AC_LUMA: HuffmanSpec = {
  bits: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d],
  values: [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51,
    0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1,
    0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18,
    0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39,
    0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57,
    0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75,
    0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92,
    0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
    0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
    0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8,
    0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2,
    0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
  ],
};
const AC_CHROMA: HuffmanSpec = {
  bits: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77],
  values: [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07,
    0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09,
    0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25,
    0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38,
    0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56,
    0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74,
    0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
    0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
    0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba,
    0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6,
    0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2,
    0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
  ],
};

/** The codes of a table, by symbol (Annex C): the code and its length in bits. */
interface HuffmanCodes {
  readonly code: Uint16Array;
  readonly size: Uint8Array;
}

function huffmanCodes(spec: HuffmanSpec): HuffmanCodes {
  const code = new Uint16Array(256);
  const size = new Uint8Array(256);
  let next = 0;
  let k = 0;
  for (let length = 1; length <= 16; length++) {
    for (let i = 0; i < spec.bits[length - 1]!; i++) {
      const symbol = spec.values[k++]!;
      code[symbol] = next++;
      size[symbol] = length;
    }
    next <<= 1;
  }
  return { code, size };
}

/**
 * A quantization table scaled for a quality from 1 to 100, as the IJG
 * library scales it (jcparam.c): 50 is the table itself, 100 all ones.
 */
export function scaledTable(base: readonly number[], quality: number): Uint8Array {
  const q = Math.min(100, Math.max(1, Math.round(quality)));
  const scale = q < 50 ? Math.floor(5000 / q) : 200 - q * 2;
  return Uint8Array.from(base, (v) =>
    Math.min(255, Math.max(1, Math.floor((v * scale + 50) / 100))),
  );
}

/** The AAN DCT's scale of each row and column (jfdctflt.c). */
const AAN = [
  1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379,
];

/** What a coefficient is multiplied by after the AAN DCT: the scale and the quantizer. */
function divisors(table: Uint8Array): Float32Array {
  const out = new Float32Array(64);
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 8; col++)
      out[row * 8 + col] = 1 / (table[row * 8 + col]! * AAN[row]! * AAN[col]! * 8);
  return out;
}

/** The forward DCT of a block in place (jfdctflt.c): rows, then columns. */
function forwardDct(d: Float32Array): void {
  for (let pass = 0; pass < 2; pass++) {
    const step = pass === 0 ? 1 : 8;
    const stride = pass === 0 ? 8 : 1;
    for (let line = 0; line < 8; line++) {
      const o = line * stride;
      const i0 = o;
      const i1 = o + step;
      const i2 = o + 2 * step;
      const i3 = o + 3 * step;
      const i4 = o + 4 * step;
      const i5 = o + 5 * step;
      const i6 = o + 6 * step;
      const i7 = o + 7 * step;
      const tmp0 = d[i0]! + d[i7]!;
      const tmp7 = d[i0]! - d[i7]!;
      const tmp1 = d[i1]! + d[i6]!;
      const tmp6 = d[i1]! - d[i6]!;
      const tmp2 = d[i2]! + d[i5]!;
      const tmp5 = d[i2]! - d[i5]!;
      const tmp3 = d[i3]! + d[i4]!;
      const tmp4 = d[i3]! - d[i4]!;
      // Even part.
      const tmp10 = tmp0 + tmp3;
      const tmp13 = tmp0 - tmp3;
      const tmp11 = tmp1 + tmp2;
      const tmp12 = tmp1 - tmp2;
      d[i0] = tmp10 + tmp11;
      d[i4] = tmp10 - tmp11;
      const z1 = (tmp12 + tmp13) * 0.707106781;
      d[i2] = tmp13 + z1;
      d[i6] = tmp13 - z1;
      // Odd part.
      const t10 = tmp4 + tmp5;
      const t11 = tmp5 + tmp6;
      const t12 = tmp6 + tmp7;
      const z5 = (t10 - t12) * 0.382683433;
      const z2 = 0.5411961 * t10 + z5;
      const z4 = 1.306562965 * t12 + z5;
      const z3 = t11 * 0.707106781;
      const z11 = tmp7 + z3;
      const z13 = tmp7 - z3;
      d[i5] = z13 + z2;
      d[i3] = z13 - z2;
      d[i1] = z11 + z4;
      d[i7] = z11 - z4;
    }
  }
}

/** The number of bits of a magnitude: its category (F.1.2.1). */
function category(value: number): number {
  let v = value < 0 ? -value : value;
  let n = 0;
  while (v > 0) {
    n++;
    v >>= 1;
  }
  return n;
}

/** The largest bytes the encoder gathers before it writes them: 256 KiB. */
const OUT_BYTES = 256 * 1024;

/**
 * After how many rows of blocks (16 pixel rows each) the encoder lets the
 * page do its other work (draw the progress, take a click on Cancel). A
 * chosen number, as for the PNG encoder: 64 pixel rows.
 */
const YIELD_STRIPS = 4;

function yieldToPage(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export interface JpegOptions {
  /** From 1 to 100, as the IJG library takes it (and 100 × a browser's 0 to 1). */
  readonly quality: number;
}

/**
 * Writes a JPEG of `width` × `height` pixels to `output`: `add` the bands
 * from the top, in order, then `finish`. Bands are RGBA, as the platform's
 * ImageData has them; what is not opaque is shown over white.
 */
export class JpegWriter {
  readonly #width: number;
  readonly #height: number;
  readonly #output: ExportOutput;
  readonly #lumaTable: Uint8Array;
  readonly #chromaTable: Uint8Array;
  readonly #lumaDiv: Float32Array;
  readonly #chromaDiv: Float32Array;
  readonly #dcLuma = huffmanCodes(DC_LUMA);
  readonly #acLuma = huffmanCodes(AC_LUMA);
  readonly #dcChroma = huffmanCodes(DC_CHROMA);
  readonly #acChroma = huffmanCodes(AC_CHROMA);
  /** The picture's width rounded up to whole blocks of 16 pixels. */
  readonly #paddedWidth: number;
  /** 16 rows of RGBA, waiting for a row of blocks. */
  readonly #strip: Uint8ClampedArray;
  #stripRows = 0;
  readonly #y: Float32Array;
  readonly #cb: Float32Array;
  readonly #cr: Float32Array;
  readonly #block = new Float32Array(64);
  readonly #coef = new Int32Array(64);
  #rows = 0;
  #strips = 0;
  #started = false;
  #failed: unknown = null;
  // DC predictions, one per component.
  #dcY = 0;
  #dcCb = 0;
  #dcCr = 0;
  // The bit writer.
  #out = new Uint8Array(OUT_BYTES + 4096);
  #outLength = 0;
  #bits = 0;
  #bitCount = 0;

  constructor(width: number, height: number, output: ExportOutput, options: JpegOptions) {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > 65535 ||
      height > 65535
    )
      throw new RangeError("A JPEG is from 1 to 65535 pixels wide and high");
    this.#width = width;
    this.#height = height;
    this.#output = output;
    this.#lumaTable = scaledTable(LUMA_Q, options.quality);
    this.#chromaTable = scaledTable(CHROMA_Q, options.quality);
    this.#lumaDiv = divisors(this.#lumaTable);
    this.#chromaDiv = divisors(this.#chromaTable);
    this.#paddedWidth = Math.ceil(width / 16) * 16;
    this.#strip = new Uint8ClampedArray(width * 16 * 4);
    this.#y = new Float32Array(this.#paddedWidth * 16);
    this.#cb = new Float32Array((this.#paddedWidth / 2) * 8);
    this.#cr = new Float32Array((this.#paddedWidth / 2) * 8);
  }

  /** The next band; its rows follow the rows written so far. */
  async add(band: PixelBand): Promise<void> {
    if (this.#failed !== null) throw this.#failed;
    if (band.width !== this.#width || band.y !== this.#rows)
      throw new RangeError("Bands must come in order and be as wide as the picture");
    if (this.#rows + band.height > this.#height)
      throw new RangeError("More rows than the picture has");
    if (band.data.length < band.width * band.height * 4)
      throw new RangeError("A band holds four bytes per pixel");
    if (!this.#started) {
      this.#started = true;
      this.#header();
    }
    const rowBytes = this.#width * 4;
    for (let row = 0; row < band.height; row++) {
      this.#strip.set(
        band.data.subarray(row * rowBytes, (row + 1) * rowBytes),
        this.#stripRows * rowBytes,
      );
      this.#stripRows++;
      this.#rows++;
      if (this.#stripRows === 16) await this.#encodeStrip();
    }
  }

  /** Ends the picture: every row must have been added. */
  async finish(): Promise<void> {
    if (this.#failed !== null) throw this.#failed;
    if (this.#rows !== this.#height) throw new RangeError("The picture lacks rows");
    if (this.#stripRows > 0) await this.#encodeStrip();
    // The last bits, padded with ones (F.1.2.3), and the end of the image.
    if (this.#bitCount > 0)
      this.#put((1 << (8 - this.#bitCount)) - 1, 8 - this.#bitCount);
    this.#raw(0xff, 0xd9);
    await this.#flush();
  }

  /** Gives up: nothing more is written. */
  abort(reason: unknown): void {
    this.#failed = reason;
  }

  // -------------------------------------------------------------------------

  /** SOI, JFIF, the tables, the frame and the scan's header. */
  #header(): void {
    const w = this.#width;
    const h = this.#height;
    this.#raw(0xff, 0xd8);
    // APP0, JFIF 1.01, no unit, aspect 1:1, no thumbnail.
    this.#raw(0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0);
    // DQT: both tables, in zigzag order.
    this.#raw(0xff, 0xdb, 0, 132, 0);
    for (let k = 0; k < 64; k++) this.#raw(this.#lumaTable[ZIGZAG[k]!]!);
    this.#raw(1);
    for (let k = 0; k < 64; k++) this.#raw(this.#chromaTable[ZIGZAG[k]!]!);
    // SOF0: 8 bits, the size, Y at 2 × 2, Cb and Cr at 1 × 1.
    this.#raw(0xff, 0xc0, 0, 17, 8, h >> 8, h & 0xff, w >> 8, w & 0xff, 3);
    this.#raw(1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1);
    // DHT: the four tables.
    const tables: [number, HuffmanSpec][] = [
      [0x00, DC_LUMA],
      [0x10, AC_LUMA],
      [0x01, DC_CHROMA],
      [0x11, AC_CHROMA],
    ];
    const length = 2 + tables.reduce((sum, [, t]) => sum + 17 + t.values.length, 0);
    this.#raw(0xff, 0xc4, length >> 8, length & 0xff);
    for (const [id, table] of tables) this.#raw(id, ...table.bits, ...table.values);
    // SOS: three components, the whole spectrum.
    this.#raw(0xff, 0xda, 0, 12, 3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0);
  }

  /** Bytes as they are (markers and headers), outside the entropy-coded data. */
  #raw(...bytes: number[]): void {
    for (const b of bytes) this.#out[this.#outLength++] = b;
  }

  /** Writes what is gathered when it is large enough, or all of it. */
  async #flush(force = true): Promise<void> {
    if (this.#outLength === 0 || (!force && this.#outLength < OUT_BYTES)) return;
    const chunk = this.#out.slice(0, this.#outLength);
    this.#outLength = 0;
    try {
      await this.#output.write(chunk);
    } catch (error) {
      this.#failed = error;
      throw error;
    }
  }

  /** `size` bits of `code`, most significant first, with a 0 after each 0xFF (F.1.2.3). */
  #put(code: number, size: number): void {
    this.#bits = (this.#bits << size) | code;
    this.#bitCount += size;
    while (this.#bitCount >= 8) {
      this.#bitCount -= 8;
      const byte = (this.#bits >>> this.#bitCount) & 0xff;
      this.#out[this.#outLength++] = byte;
      if (byte === 0xff) this.#out[this.#outLength++] = 0;
    }
    this.#bits &= (1 << this.#bitCount) - 1;
  }

  /** The 16 rows gathered (the last ones repeated below the picture) as a row of blocks. */
  async #encodeStrip(): Promise<void> {
    const width = this.#width;
    const pw = this.#paddedWidth;
    const strip = this.#strip;
    const yPlane = this.#y;
    const cb = this.#cb;
    const cr = this.#cr;
    const rows = this.#stripRows;
    cb.fill(0);
    cr.fill(0);
    for (let row = 0; row < 16; row++) {
      const from = Math.min(row, rows - 1) * width * 4;
      for (let x = 0; x < pw; x++) {
        const i = from + Math.min(x, width - 1) * 4;
        let r = strip[i]!;
        let g = strip[i + 1]!;
        let b = strip[i + 2]!;
        const a = strip[i + 3]!;
        if (a !== 255) {
          // Over white.
          const f = a / 255;
          const white = 255 * (1 - f);
          r = r * f + white;
          g = g * f + white;
          b = b * f + white;
        }
        yPlane[row * pw + x] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
        // Each chroma sample is the mean of four pixels.
        const c = (row >> 1) * (pw >> 1) + (x >> 1);
        cb[c] = cb[c]! + (-0.168736 * r - 0.331264 * g + 0.5 * b) / 4;
        cr[c] = cr[c]! + (0.5 * r - 0.418688 * g - 0.081312 * b) / 4;
      }
    }
    const block = this.#block;
    const half = pw >> 1;
    for (let mx = 0; mx < pw; mx += 16) {
      for (let by = 0; by < 16; by += 8)
        for (let bx = 0; bx < 16; bx += 8) {
          for (let r = 0; r < 8; r++)
            for (let c = 0; c < 8; c++)
              block[r * 8 + c] = yPlane[(by + r) * pw + mx + bx + c]!;
          this.#dcY = this.#encodeBlock(block, this.#lumaDiv, this.#dcY, true);
        }
      const cx = mx >> 1;
      for (let r = 0; r < 8; r++)
        for (let c = 0; c < 8; c++) block[r * 8 + c] = cb[r * half + cx + c]!;
      this.#dcCb = this.#encodeBlock(block, this.#chromaDiv, this.#dcCb, false);
      for (let r = 0; r < 8; r++)
        for (let c = 0; c < 8; c++) block[r * 8 + c] = cr[r * half + cx + c]!;
      this.#dcCr = this.#encodeBlock(block, this.#chromaDiv, this.#dcCr, false);
      if (this.#outLength >= OUT_BYTES) await this.#flush();
    }
    this.#stripRows = 0;
    this.#strips++;
    await this.#flush(false);
    if (this.#strips % YIELD_STRIPS === 0) await yieldToPage();
    if (this.#failed !== null) throw this.#failed;
  }

  /** One block: DCT, quantization, Huffman coding (F.1.2). Returns its DC value. */
  #encodeBlock(
    block: Float32Array,
    div: Float32Array,
    dc: number,
    luma: boolean,
  ): number {
    forwardDct(block);
    const coef = this.#coef;
    for (let k = 0; k < 64; k++) {
      const i = ZIGZAG[k]!;
      const v = block[i]! * div[i]!;
      // Rounded half away from zero, and within baseline's categories.
      const q = v < 0 ? -Math.round(-v) : Math.round(v);
      coef[k] = k === 0 ? q : Math.max(-1023, Math.min(1023, q));
    }
    const dcCodes = luma ? this.#dcLuma : this.#dcChroma;
    const acCodes = luma ? this.#acLuma : this.#acChroma;
    const diff = coef[0]! - dc;
    const dcCat = category(diff);
    this.#put(dcCodes.code[dcCat]!, dcCodes.size[dcCat]!);
    if (dcCat > 0) this.#put(diff < 0 ? diff + (1 << dcCat) - 1 : diff, dcCat);
    let end = 63;
    while (end > 0 && coef[end] === 0) end--;
    let run = 0;
    for (let k = 1; k <= end; k++) {
      const v = coef[k]!;
      if (v === 0) {
        run++;
        continue;
      }
      while (run >= 16) {
        this.#put(acCodes.code[0xf0]!, acCodes.size[0xf0]!);
        run -= 16;
      }
      const cat = category(v);
      const symbol = (run << 4) | cat;
      this.#put(acCodes.code[symbol]!, acCodes.size[symbol]!);
      this.#put(v < 0 ? v + (1 << cat) - 1 : v, cat);
      run = 0;
    }
    if (end < 63) this.#put(acCodes.code[0]!, acCodes.size[0]!);
    return coef[0]!;
  }
}
