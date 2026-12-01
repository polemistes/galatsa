// SPDX-License-Identifier: GPL-3.0-or-later

// A PNG encoder that writes a picture as it comes, band by band from the
// top, so that a picture larger than any canvas (drawn in bands by the
// editor, docs/adr/0005 `BandRenderer`) is never held whole. Written from the
// PNG specification (W3C, Portable Network Graphics, Third Edition): the
// signature, IHDR, the image data as one zlib stream split into IDAT chunks,
// and IEND, each chunk with its CRC-32. The zlib stream comes from the
// platform's CompressionStream("deflate"), which browsers and Node have.
//
// Each row gets the filter of None, Sub and Up whose output has the least
// sum of absolute values (the heuristic the specification suggests, over
// three of its five filters: Average and Paeth cost more per pixel in
// JavaScript and win little on pictures of slides, which are mostly flat).

import type { ExportOutput, PixelBand } from "@galatsa/extension-api/editing";

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

/** The largest IDAT chunk written: 256 KiB, so that no chunk is held long. */
const IDAT_BYTES = 256 * 1024;

/**
 * After how many rows the encoder lets the page do its other work (draw the
 * progress, take a click on Cancel). A chosen number, not a measured optimum:
 * often enough that a wide picture does not hold the page for long, seldom
 * enough that the waits cost little next to the filtering.
 */
const YIELD_ROWS = 64;

/** A task of its own, so that the page gets a turn before the next rows. */
function yieldToPage(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 of the bytes, continuing from `crc` (the PNG and zlib CRC). */
export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++)
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

function u32(view: DataView, at: number, value: number): void {
  view.setUint32(at, value >>> 0, false);
}

/** One chunk: length, type, data, CRC of type and data. */
export function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  u32(view, 0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  u32(view, 8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export interface PngOptions {
  /** Keep the alpha channel (colour type 6); else RGB (colour type 2). */
  readonly alpha: boolean;
}

/**
 * Writes a PNG of `width` × `height` pixels to `output`: `add` the bands
 * from the top, in order, then `finish`. Bands are RGBA, as the platform's
 * ImageData has them; without alpha, the alpha bytes are dropped.
 */
export class PngWriter {
  readonly #width: number;
  readonly #height: number;
  readonly #alpha: boolean;
  readonly #output: ExportOutput;
  readonly #channels: number;
  #rows = 0;
  #previous: Uint8Array;
  #current: Uint8Array;
  #filtered: Uint8Array[];
  #writer: WritableStreamDefaultWriter<BufferSource>;
  #reading: Promise<void>;
  #started = false;
  #failed: unknown = null;

  constructor(width: number, height: number, output: ExportOutput, options: PngOptions) {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > 0x7fffffff ||
      height > 0x7fffffff
    )
      throw new RangeError("A PNG needs a positive whole width and height");
    this.#width = width;
    this.#height = height;
    this.#alpha = options.alpha;
    this.#output = output;
    this.#channels = options.alpha ? 4 : 3;
    const stride = width * this.#channels;
    this.#previous = new Uint8Array(stride);
    this.#current = new Uint8Array(stride);
    this.#filtered = [0, 1, 2].map(() => new Uint8Array(stride + 1));
    const stream = new CompressionStream("deflate");
    this.#writer = stream.writable.getWriter();
    this.#reading = this.#pump(stream.readable);
    // Seen by `finish`; a failure before it must not go unhandled.
    this.#reading.catch(() => {});
  }

  /** Moves the compressed stream into IDAT chunks as it comes. */
  async #pump(readable: ReadableStream<Uint8Array>): Promise<void> {
    const reader = readable.getReader();
    let pending: Uint8Array[] = [];
    let size = 0;
    const flush = async (): Promise<void> => {
      if (size === 0) return;
      const data = new Uint8Array(size);
      let at = 0;
      for (const part of pending) {
        data.set(part, at);
        at += part.length;
      }
      pending = [];
      size = 0;
      await this.#output.write(chunk("IDAT", data));
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        pending.push(value);
        size += value.length;
        if (size >= IDAT_BYTES) await flush();
      }
      await flush();
    } catch (error) {
      // The output refused (the export was cancelled): the compressor is
      // stopped, so that a row waiting for room fails instead of waiting.
      this.#failed ??= error;
      await reader.cancel(error).catch(() => {});
      throw error;
    }
  }

  async #start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    await this.#output.write(SIGNATURE.slice());
    const header = new Uint8Array(13);
    const view = new DataView(header.buffer);
    u32(view, 0, this.#width);
    u32(view, 4, this.#height);
    header[8] = 8; // bits per channel
    header[9] = this.#alpha ? 6 : 2; // colour type: RGBA or RGB
    header[10] = 0; // deflate
    header[11] = 0; // adaptive filtering
    header[12] = 0; // no interlace
    await this.#output.write(chunk("IHDR", header));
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
    await this.#start();
    const width = this.#width;
    const n = this.#channels;
    for (let row = 0; row < band.height; row++) {
      // The page draws and takes clicks between runs of rows.
      if (row > 0 && row % YIELD_ROWS === 0) await yieldToPage();
      const source = band.data.subarray(row * width * 4, (row + 1) * width * 4);
      const current = this.#current;
      if (n === 4) current.set(source);
      else
        for (let x = 0, i = 0, j = 0; x < width; x++, i += 4, j += 3) {
          current[j] = source[i]!;
          current[j + 1] = source[i + 1]!;
          current[j + 2] = source[i + 2]!;
        }
      if (this.#failed !== null) throw this.#failed;
      await this.#writeRow(this.#filter(current, this.#previous, this.#rows === 0));
      this.#current = this.#previous;
      this.#previous = current;
      this.#rows++;
    }
  }

  /** The filtered row (filter type first) with the least sum of absolute values. */
  #filter(row: Uint8Array, above: Uint8Array, first: boolean): Uint8Array {
    const n = this.#channels;
    const [none, sub, up] = this.#filtered as [Uint8Array, Uint8Array, Uint8Array];
    none[0] = 0;
    sub[0] = 1;
    up[0] = 2;
    let sumNone = 0;
    let sumSub = 0;
    let sumUp = 0;
    for (let i = 0; i < row.length; i++) {
      const value = row[i]!;
      const left = i >= n ? row[i - n]! : 0;
      const s = (value - left) & 0xff;
      const u = (value - above[i]!) & 0xff;
      none[i + 1] = value;
      sub[i + 1] = s;
      up[i + 1] = u;
      sumNone += value < 128 ? value : 256 - value;
      sumSub += s < 128 ? s : 256 - s;
      sumUp += u < 128 ? u : 256 - u;
    }
    // The first row has nothing above it: Up would be None.
    if (first) return sumSub < sumNone ? sub : none;
    if (sumUp <= sumSub && sumUp <= sumNone) return up;
    return sumSub < sumNone ? sub : none;
  }

  async #writeRow(row: Uint8Array): Promise<void> {
    // A copy: the buffers are used again for the next row.
    await this.#writer.ready;
    await this.#writer.write(row.slice());
  }

  /** Ends the picture: every row must have been added. */
  async finish(): Promise<void> {
    if (this.#rows !== this.#height) throw new RangeError("The picture lacks rows");
    await this.#writer.close();
    await this.#reading;
    await this.#output.write(chunk("IEND", new Uint8Array(0)));
  }

  /** Gives up: the compressor is let go. Nothing more is written. */
  abort(reason: unknown): void {
    this.#failed = reason;
    void this.#writer.abort(reason).catch(() => {});
    void this.#reading.catch(() => {});
  }
}
