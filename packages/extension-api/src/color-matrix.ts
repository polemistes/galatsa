// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Colour matrices (since 1.29): a linear change of an image's colours, the
// form `DrawContext.drawImage` takes them in. The renderer applies the matrix
// to the pixels itself, the same in every browser engine, rather than through
// the canvas's `filter` (docs/adr/0051-image-adjustments-and-masks.md).

/**
 * A colour matrix: 20 numbers, four rows of five, row by row, as SVG's
 * `feColorMatrix type="matrix"` gives them. Each row makes one channel of
 * the result (red, green, blue, alpha) from the channels of the source, in
 * the range 0 to 1, plus the fifth number:
 *
 *   R' = m[0] R + m[1] G + m[2] B + m[3] A + m[4]
 *
 * and so on for G' (m[5] to m[9]), B' and A'. Results are clamped to 0 to 1.
 * The channels are those of the image as stored (sRGB, not premultiplied by
 * alpha).
 */
export type ColorMatrix = readonly number[];

/** The matrix that changes nothing. */
export const IDENTITY_MATRIX: ColorMatrix = Object.freeze([
  1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0,
]);

/** True for 20 finite numbers. */
export function isColorMatrix(value: unknown): value is ColorMatrix {
  return (
    Array.isArray(value) &&
    value.length === 20 &&
    value.every((v) => typeof v === "number" && Number.isFinite(v))
  );
}

/** True if the matrix changes nothing. */
export function isIdentityMatrix(m: ColorMatrix): boolean {
  for (let i = 0; i < 20; i++) if (m[i] !== IDENTITY_MATRIX[i]) return false;
  return true;
}

/**
 * The matrix that applies `first`, then `then` (without the clamping between
 * them, which the composed matrix leaves out).
 */
export function composeColorMatrix(first: ColorMatrix, then: ColorMatrix): number[] {
  const out = new Array<number>(20).fill(0);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 5; col++) {
      let sum = col === 4 ? then[row * 5 + 4]! : 0;
      for (let k = 0; k < 4; k++) sum += then[row * 5 + k]! * first[k * 5 + col]!;
      out[row * 5 + col] = sum;
    }
  }
  return out;
}

/** A colour matrix as a tuple, for taking its numbers apart. */
// prettier-ignore
type Matrix20 = [
  number, number, number, number, number,
  number, number, number, number, number,
  number, number, number, number, number,
  number, number, number, number, number,
];

/**
 * Applies a matrix to RGBA pixels in place (as `ImageData.data` holds them:
 * four bytes per pixel, not premultiplied). Each channel is rounded to the
 * nearest byte, so the same pixels and matrix give the same result anywhere.
 */
export function applyColorMatrix(pixels: Uint8ClampedArray, m: ColorMatrix): void {
  // In bytes: the offsets scaled to 0 to 255, the factors as they are.
  const [r0, r1, r2, r3, r4, g0, g1, g2, g3, g4, b0, b1, b2, b3, b4, a0, a1, a2, a3, a4] =
    m as unknown as Matrix20;
  const ro = r4 * 255;
  const go = g4 * 255;
  const bo = b4 * 255;
  const ao = a4 * 255;
  const alphaKept = a0 === 0 && a1 === 0 && a2 === 0 && a3 === 1 && a4 === 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i]!;
    const g = pixels[i + 1]!;
    const b = pixels[i + 2]!;
    const a = pixels[i + 3]!;
    // Uint8ClampedArray clamps and rounds half to even on assignment; the
    // values are rounded here first so every engine gives the same bytes.
    pixels[i] = Math.round(r0 * r + r1 * g + r2 * b + r3 * a + ro);
    pixels[i + 1] = Math.round(g0 * r + g1 * g + g2 * b + g3 * a + go);
    pixels[i + 2] = Math.round(b0 * r + b1 * g + b2 * b + b3 * a + bo);
    if (!alphaKept) pixels[i + 3] = Math.round(a0 * r + a1 * g + a2 * b + a3 * a + ao);
  }
}

/** A short text that names a matrix, for keeping results apart by it. */
export function colorMatrixKey(m: ColorMatrix): string {
  return m.join(",");
}
