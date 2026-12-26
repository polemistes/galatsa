// SPDX-License-Identifier: GPL-3.0-or-later

// How much of each pixel of a picture areas cover, exactly: the area of each
// pixel that is inside the rings, by adding up what each edge has on its right
// (the way small font renderers fill glyphs). Edges that two areas share go
// both ways and take each other out, so there is no line between countries.

/**
 * An edge runs from `left` to `right` across a row: how much of the row up to
 * `x` is on its right, in widths of a pixel.
 */
function rightOf(x: number, left: number, right: number): number {
  if (x <= left) return 0;
  if (x >= right) return x - (left + right) / 2;
  return ((x - left) * (x - left)) / (2 * (right - left));
}

export class Coverage {
  readonly width: number;
  readonly height: number;
  /** For each row, the change of the cover from pixel to pixel; one more than there are pixels. */
  readonly #change: Float32Array;
  readonly #stride: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.#stride = width + 2;
    this.#change = new Float32Array(this.#stride * height);
  }

  /** Adds a closed ring, x and y in turn, in pixels times `1 / scale`. */
  add(ring: ArrayLike<number>, scale: number): void {
    const n = ring.length;
    let x = ring[n - 2]! * scale;
    let y = ring[n - 1]! * scale;
    for (let i = 0; i < n; i += 2) {
      const nextX = ring[i]! * scale;
      const nextY = ring[i + 1]! * scale;
      this.#edge(x, y, nextX, nextY);
      x = nextX;
      y = nextY;
    }
  }

  #edge(ax: number, ay: number, bx: number, by: number): void {
    if (ay === by) return;
    // Outer rings run clockwise as seen: up along their left side.
    const sign = ay > by ? 1 : -1;
    const [x0, y0, x1, y1] = ay < by ? [ax, ay, bx, by] : [bx, by, ax, ay];
    const { width, height } = this;
    if (y1 <= 0 || y0 >= height) return;
    const slope = (x1 - x0) / (y1 - y0);
    const change = this.#change;
    const last = Math.min(height, Math.ceil(y1));
    for (let row = Math.max(0, Math.floor(y0)); row < last; row++) {
      const top = Math.max(y0, row);
      const bottom = Math.min(y1, row + 1);
      const tall = sign * (bottom - top);
      const a = x0 + (top - y0) * slope;
      const b = x0 + (bottom - y0) * slope;
      const left = Math.min(a, b);
      const right = Math.max(a, b);
      const at = row * this.#stride;
      const end = Math.min(width, Math.ceil(right));
      let before = 0;
      for (let x = Math.max(0, Math.floor(left)); x < end; x++) {
        const covered = tall * (rightOf(x + 1, left, right) - rightOf(x, left, right));
        change[at + x]! += covered - before;
        before = covered;
      }
      change[at + Math.max(0, end)]! += tall - before;
    }
  }

  /** The share of each pixel that is covered, 0 to 1, row by row. */
  done(): Float32Array {
    const { width, height } = this;
    const out = new Float32Array(width * height);
    for (let row = 0; row < height; row++) {
      let sum = 0;
      for (let x = 0; x < width; x++) {
        sum += this.#change[row * this.#stride + x]!;
        out[row * width + x] = sum < 1e-4 ? 0 : sum > 1 - 1e-4 ? 1 : sum;
      }
    }
    return out;
  }
}
