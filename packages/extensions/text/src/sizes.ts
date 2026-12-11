// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The sizes of a text's characters (docs/adr/next-character-sizes.md). A
// character may have a size of its own: the attribute `size` on it, a factor
// of its paragraph's size (the size of the paragraph's style at the text's
// scale, or the text's own `fontSize`, as the renderer lays the paragraph
// out). This is part of the file format: the renderer's rich-text.ts reads
// the attribute with the same range.
//
// A factor and not a size in world units, so that a text scaled with its
// handles, a style whose size changes and "Make equal" (docs/adr/0061) keep
// the characters' sizes in proportion without rewriting the text.

import type { TextModel } from "./model.ts";

/** The range of a size factor: as the renderer reads it (rich-text.ts). */
export const MIN_SIZE_FACTOR = 2 ** -20;
export const MAX_SIZE_FACTOR = 2 ** 20;

/** Whether a value is a size factor a character can have. */
export function isSizeFactor(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= MIN_SIZE_FACTOR &&
    value <= MAX_SIZE_FACTOR
  );
}

/** A size as the field shows it: ten significant digits, so 24 × 1.25 is 30. */
export function shownSize(size: number): number {
  return Number(size.toPrecision(10));
}

/** Two sizes the same, as the field shows them. */
export function sameSize(a: number, b: number): boolean {
  return shownSize(a) === shownSize(b);
}

/** Each character of a text: what it is, its factor, and its paragraph's size. */
interface Characters {
  readonly text: string;
  /** The factor of each character, or null (also on "\n", which has none). */
  readonly factors: readonly (number | null)[];
  /** The size of the paragraph each character is in (a "\n": the one it ends). */
  readonly paragraphSizes: readonly number[];
}

const characterCache = new WeakMap<object, Characters>();

/** The size of a paragraph that names `style` on its "\n" (or none). */
function paragraphSize(model: TextModel, style: unknown): number {
  if (typeof style === "string" && Object.hasOwn(model.paragraphStyles, style)) {
    const size = model.paragraphStyles[style]!.fontSize;
    if (size > 0 && Number.isFinite(size)) return size;
  }
  return model.fontSize;
}

function characters(model: TextModel): Characters {
  const known = characterCache.get(model);
  if (known !== undefined) return known;
  let text = "";
  const factors: (number | null)[] = [];
  const ends: { at: number; style: unknown }[] = [];
  for (const op of model.text.delta as readonly {
    insert: unknown;
    attributes?: Record<string, unknown>;
  }[]) {
    const s = typeof op.insert === "string" ? op.insert : "￼";
    const size = op.attributes?.["size"];
    for (let i = 0; i < s.length; i++) {
      const nl = s[i] === "\n";
      factors.push(!nl && isSizeFactor(size) ? size : null);
      if (nl) ends.push({ at: text.length + i, style: op.attributes?.["style"] });
    }
    text += s;
  }
  const paragraphSizes: number[] = [];
  let p = 0;
  for (let i = 0; i < text.length; i++) {
    while (p < ends.length && ends[p]!.at < i) p++;
    paragraphSizes.push(
      p < ends.length ? paragraphSize(model, ends[p]!.style) : model.fontSize,
    );
  }
  const out = { text, factors, paragraphSizes };
  characterCache.set(model, out);
  return out;
}

/** The size of the paragraph a caret or character at `index` is in. */
export function paragraphSizeAt(model: TextModel, index: number): number {
  const c = characters(model);
  if (index >= 0 && index < c.text.length) return c.paragraphSizes[index]!;
  return c.paragraphSizes.at(-1) ?? model.fontSize;
}

/** The size of the character at `index` (a "\n": its paragraph's). */
function sizeAt(c: Characters, index: number): number {
  return c.paragraphSizes[index]! * (c.factors[index] ?? 1);
}

/** The sizes of the characters (not "\n") in [index, index + length). */
export function selectedSizes(model: TextModel, index: number, length: number): number[] {
  const c = characters(model);
  const out: number[] = [];
  const end = Math.min(c.text.length, index + length);
  for (let i = Math.max(0, index); i < end; i++)
    if (c.text[i] !== "\n") out.push(sizeAt(c, i));
  return out;
}

/**
 * The size of what is typed at a caret: that of the character before it in
 * its paragraph, else of the one after it, else the paragraph's (as typed
 * characters take their formatting, docs/adr/0011).
 */
export function caretSize(model: TextModel, index: number): number {
  const c = characters(model);
  if (index > 0 && index <= c.text.length && c.text[index - 1] !== "\n")
    return sizeAt(c, index - 1);
  if (index >= 0 && index < c.text.length && c.text[index] !== "\n")
    return sizeAt(c, index);
  return paragraphSizeAt(model, index);
}

/**
 * The size the field shows for the text being edited: the first selected
 * character's; with only a caret, the size given for what is typed next
 * (`pending`), else what typing there would take.
 */
export function editedSize(
  model: TextModel,
  state: {
    readonly index: number;
    readonly length: number;
    readonly pending?: { readonly [key: string]: unknown };
  },
): number {
  if (state.length > 0) {
    const sizes = selectedSizes(model, state.index, state.length);
    if (sizes.length > 0) return shownSize(sizes[0]!);
  }
  const pending = state.pending;
  if (pending !== undefined && Object.hasOwn(pending, "size")) {
    const factor = pending["size"];
    const size = paragraphSizeAt(model, state.index);
    return shownSize(isSizeFactor(factor) ? size * factor : size);
  }
  return shownSize(caretSize(model, state.index));
}

/** Whether the selected characters are of several sizes. */
export function mixedSizes(
  model: TextModel,
  state: { readonly index: number; readonly length: number },
): boolean {
  if (state.length <= 0) return false;
  const sizes = selectedSizes(model, state.index, state.length);
  return sizes.some((s) => !sameSize(s, sizes[0]!));
}

/**
 * The factor a character of a paragraph of `paragraph` size gets for
 * `size`: null where it is the paragraph's own; undefined where it is out of
 * range.
 */
export function factorFor(size: number, paragraph: number): number | null | undefined {
  if (!(paragraph > 0)) return undefined;
  if (sameSize(size, paragraph)) return null;
  const factor = size / paragraph;
  return isSizeFactor(factor) ? factor : undefined;
}
