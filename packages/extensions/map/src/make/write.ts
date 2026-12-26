// SPDX-License-Identifier: GPL-3.0-or-later

// Writes a cut's file; its form is described where it is read (../cut.ts).

import { CUT_MAGIC, fold, type CutHeader } from "../cut.ts";

/** Arcs as they are written: x and y of each point, its weight, and where each arc starts. */
export interface ArcList {
  readonly points: ArrayLike<number>;
  readonly weights: Uint8Array;
  /** One more than there are arcs: the last is the number of points. */
  readonly start: ArrayLike<number>;
}

/** Whole numbers of seven bits a byte. */
class Bytes {
  #bytes = new Uint8Array(1 << 16);
  #used = 0;

  number(value: number): void {
    if (this.#used + 8 > this.#bytes.length) {
      const larger = new Uint8Array(2 * this.#bytes.length);
      larger.set(this.#bytes);
      this.#bytes = larger;
    }
    let left = value;
    while (left >= 128) {
      this.#bytes[this.#used++] = (left % 128) | 128;
      left = Math.floor(left / 128);
    }
    this.#bytes[this.#used++] = left;
  }

  done(): Uint8Array<ArrayBuffer> {
    return this.#bytes.slice(0, this.#used);
  }
}

function arcBytes({ points, start }: ArcList): Uint8Array<ArrayBuffer> {
  const out = new Bytes();
  const count = start.length - 1;
  out.number(count);
  for (let arc = 0; arc < count; arc++) {
    const end = start[arc + 1]!;
    out.number(end - start[arc]!);
    let x = 0;
    let y = 0;
    for (let i = start[arc]!; i < end; i++) {
      out.number(fold(points[2 * i]! - x));
      out.number(fold(points[2 * i + 1]! - y));
      x = points[2 * i]!;
      y = points[2 * i + 1]!;
    }
  }
  return out.done();
}

/** The bytes of a cut's file. */
export async function writeCut(
  header: CutHeader,
  arcs: ArcList,
): Promise<Uint8Array<ArrayBuffer>> {
  const text = new TextEncoder().encode(JSON.stringify(header));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, text.length, true);
  const packed = new Blob([length, text, arcBytes(arcs), arcs.weights.slice()])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  const file = new Blob([CUT_MAGIC, await new Response(packed).arrayBuffer()]);
  return new Uint8Array(await file.arrayBuffer());
}
