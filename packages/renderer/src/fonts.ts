// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The fonts the program ships, and waiting for them before laying text out.
// Generic family names (what element types store) map to bundled families;
// the browser's own generic fonts are only the fallback, since they differ
// between browsers and systems (docs/adr/0004, "Bundled fonts"). The font
// files and their licences: docs/adr/0011-text.md. A page loads them with
// `import "@galatsa/renderer/fonts.css"`.

/**
 * Generic family names and the CSS families they stand for: a table, or a
 * function that gives the CSS family of a name (the renderer's, which also
 * knows the presentation's own fonts, docs/adr/0058-own-fonts.md) and
 * undefined where it knows none.
 */
export type FontFamilies =
  Readonly<Record<string, string>> | ((name: string) => string | undefined);

/** The bundled families, by generic name. */
export const BUNDLED_FAMILIES: Readonly<Record<string, string>> = {
  sans: '"Noto Sans", sans-serif',
  "sans-serif": '"Noto Sans", sans-serif',
  serif: '"Noto Serif", serif',
  mono: '"Noto Sans Mono", monospace',
  monospace: '"Noto Sans Mono", monospace',
};

/** The CSS family for a generic name; an unknown name falls back to sans. */
export function cssFamily(families: FontFamilies, name: string): string {
  if (typeof families === "function")
    return families(name) ?? families("sans") ?? BUNDLED_FAMILIES["sans"]!;
  return families[name] ?? families["sans"] ?? "sans-serif";
}

/** The first family of a CSS font string ("italic 700 16px \"Noto Sans\", sans-serif"). */
export function fontStringFamily(font: string): string | null {
  const m = /^(?:italic )?\d+ [\d.]+px\s*("?)([^",]+)\1/.exec(font);
  return m ? m[2]!.trim() : null;
}

/**
 * Says whether fonts are loaded, and loads them when they are not. Text laid
 * out before its fonts are there would break its lines with a fallback font,
 * so the renderer lays such text out provisionally, does not keep that
 * layout, and draws again when the fonts have come.
 */
export interface FontWaiter {
  /**
   * True if every font (a CSS font string) is ready for `text`. If not, starts
   * loading what is missing and calls the waiter's `loaded` callback when it
   * has come (or failed: then the fallback is all there is).
   */
  ready(fonts: readonly string[], text: string): boolean;
  /**
   * Settles when every load `ready` has started so far has settled; null
   * when none is under way. A picture drawn for an export waits for it and
   * draws again, so that no text is drawn in a fallback font.
   */
  settled?(): Promise<void> | null;
}

/** Fonts are always ready (no document fonts: tests, workers). */
export const NO_WAIT: FontWaiter = { ready: () => true };

interface FontSet {
  check(font: string, text?: string): boolean;
  load(font: string, text?: string): Promise<unknown>;
  /** The faces of the set (a document's FontFaceSet is iterable). */
  [Symbol.iterator]?(): Iterator<FaceStatus>;
}

/** What of a FontFace is read here. */
interface FaceStatus {
  readonly family: string;
  readonly style: string;
  readonly weight: string;
  readonly unicodeRange: string;
  readonly status: string;
}

/** The code point ranges of a face's unicode-range ("U+0370-03FF, U+1F00-1FFF, U+20AC"). */
function ranges(unicodeRange: string): [number, number][] {
  const out: [number, number][] = [];
  for (const part of unicodeRange.split(",")) {
    const m = /^\s*U\+([0-9a-f?]+)(?:-([0-9a-f]+))?\s*$/i.exec(part);
    if (!m) continue;
    const from = parseInt(m[1]!.replace(/\?/g, "0"), 16);
    const to =
      m[2] !== undefined ? parseInt(m[2], 16) : parseInt(m[1]!.replace(/\?/g, "f"), 16);
    out.push([from, to]);
  }
  return out;
}

/**
 * Whether a face of `fonts` that `font` would use for `text` is still to be
 * loaded: one of the font's first family, weight and style whose
 * unicode-range covers a character of the text. `check` is not enough:
 * Chromium 158 says true for text in a script whose face has not loaded
 * yet (seen with Greek and Noto Sans, docs/adr/0032-same-text-everywhere.md),
 * and the text would then be laid out, and its lines stored, with a
 * fallback font. Nor does the status "error" say that a face is done with:
 * WebKit gives a face that one while it loads, as soon as text may be shown in a
 * fallback font (at once, with `font-display: swap`), and `check` says true. Only
 * `load` tells the two apart, so the waiter asks it, once for each text.
 */
function faceUnloaded(fonts: FontSet, font: string, text: string): boolean {
  if (typeof fonts[Symbol.iterator] !== "function") return false;
  const m = /^(italic )?(\d+) [\d.]+px\s*("?)([^",]+)\3/.exec(font);
  if (!m) return false;
  const italic = m[1] !== undefined;
  const weight = m[2]!;
  const family = m[4]!.trim();
  const points = new Set<number>();
  for (const ch of text) points.add(ch.codePointAt(0)!);
  for (const face of fonts as Iterable<FaceStatus>) {
    if (face.status === "loaded") continue;
    if (face.family.replace(/^"|"$/g, "") !== family) continue;
    if ((face.style === "italic") !== italic || face.weight !== weight) continue;
    const covered = ranges(face.unicodeRange || "U+0-10FFFF");
    for (const p of points) if (covered.some(([a, b]) => p >= a && p <= b)) return true;
  }
  return false;
}

/**
 * A waiter over a document's font set (`document.fonts`). `loaded` is called
 * once per batch of loads that settled.
 */
export function documentFontWaiter(fonts: FontSet, loaded: () => void): FontWaiter {
  const pending = new Map<string, Promise<void>>();
  const failed = new Set<string>();
  return {
    settled() {
      if (pending.size === 0) return null;
      return Promise.all(pending.values()).then(() => {});
    },
    ready(list, text) {
      let ready = true;
      for (const font of list) {
        const key = `${font}|${text}`;
        if (failed.has(key)) continue;
        let ok: boolean;
        try {
          ok = fonts.check(font, text) && !faceUnloaded(fonts, font, text);
        } catch {
          ok = true;
        }
        if (ok) continue;
        ready = false;
        if (pending.has(key)) continue;
        const loading = fonts.load(font, text).then(
          () => {
            pending.delete(key);
            // A font that loaded nothing for this text (no face covers it)
            // would never pass check(); the fallback is final then.
            try {
              if (!fonts.check(font, text) || faceUnloaded(fonts, font, text))
                failed.add(key);
            } catch {
              failed.add(key);
            }
            loaded();
          },
          () => {
            pending.delete(key);
            failed.add(key);
            loaded();
          },
        );
        pending.set(key, loading);
      }
      return ready;
    },
  };
}

/** The bundled faces, as CSS font strings at a size, for loading ahead. */
export function bundledFaces(families: FontFamilies = BUNDLED_FAMILIES): string[] {
  const out: string[] = [];
  for (const name of ["sans", "serif", "mono"]) {
    const family = typeof families === "function" ? families(name) : families[name];
    if (family === undefined) continue;
    for (const prefix of ["400 ", "700 ", "italic 400 ", "italic 700 "])
      out.push(`${prefix}16px ${family}`);
  }
  return out;
}
