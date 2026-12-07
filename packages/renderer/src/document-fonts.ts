// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The presentation's own fonts in the page (docs/adr/0058-own-fonts.md):
// each font's files, read from its assets, made into faces of the page's
// font set (`document.fonts`) under a family named after the files
// (`fontFamilyName`). One page may show several presentations (the
// library's pictures, a presentation being presented beside the editor);
// the faces are the page's, so they are kept per font set, and two
// presentations with the same files share them.
//
// A text in such a font is laid out once its faces have loaded; until then
// the renderer's font waiter says it is not ready, and nothing laid out in a
// fallback is kept or stored.

import {
  FONT_FACES,
  faceStyle,
  fontFamilyName,
  type DocumentFont,
} from "@galatsa/extension-api";

/** Reads the bytes of an asset; undefined where there are none (missing). */
export type FontFileSource = (
  asset: string,
) => Uint8Array | undefined | Promise<Uint8Array | undefined>;

/**
 * How a font is in the page: its faces are loading, all have loaded, or one
 * could not be had (its file is missing, or the browser could not read it).
 */
export type DocumentFontState = "loading" | "ready" | "failed";

/** What of a FontFaceSet is used here. */
export interface FontFaceSetLike {
  add(face: FontFace): unknown;
}

type FaceMaker = (
  family: string,
  bytes: ArrayBuffer,
  descriptors: { weight: string; style: string },
) => FontFace;

interface Entry {
  state: DocumentFontState;
  readonly done: Promise<void>;
  /** The bytes of each face (for an SVG export, which carries them). */
  readonly files: { weight: string; style: string; bytes: Uint8Array }[];
}

/** The faces of the presentation's fonts in one page. */
export class DocumentFontFaces {
  readonly #set: FontFaceSetLike;
  readonly #make: FaceMaker;
  readonly #entries = new Map<string, Entry>();
  readonly #listeners = new Set<() => void>();

  constructor(set: FontFaceSetLike, make: FaceMaker) {
    this.#set = set;
    this.#make = make;
  }

  /**
   * The family a font is known by in the page, and how it is. The first call
   * for a family starts reading its files with `source`.
   */
  ensure(
    font: Pick<DocumentFont, "faces">,
    source: FontFileSource | null,
  ): { readonly family: string; readonly state: DocumentFontState } {
    const family = fontFamilyName(font);
    let entry = this.#entries.get(family);
    // Without a source this renderer cannot read the files; another one in
    // the page may, so nothing is kept of the attempt.
    if (entry === undefined) {
      if (source === null) return { family, state: "failed" };
      const files: Entry["files"] = [];
      const created: Entry = {
        state: "loading",
        files,
        done: this.#load(family, font, source, files).then((ok) => {
          created.state = ok ? "ready" : "failed";
          for (const listener of this.#listeners) listener();
        }),
      };
      entry = created;
      this.#entries.set(family, entry);
    }
    return { family, state: entry.state };
  }

  async #load(
    family: string,
    font: Pick<DocumentFont, "faces">,
    source: FontFileSource,
    files: Entry["files"],
  ): Promise<boolean> {
    let ok = true;
    await Promise.all(
      FONT_FACES.map(async (face) => {
        const asset = font.faces[face];
        if (asset === undefined) return;
        const { weight, style } = faceStyle(face);
        try {
          const bytes = await source(asset);
          if (bytes === undefined) {
            ok = false;
            return;
          }
          const copy = bytes.slice();
          const made = this.#make(family, copy.buffer, { weight, style });
          await made.load();
          this.#set.add(made);
          files.push({ weight, style, bytes });
        } catch {
          ok = false;
        }
      }),
    );
    return ok;
  }

  /** How a family is: undefined where no font of it was asked for. */
  state(family: string): DocumentFontState | undefined {
    return this.#entries.get(family)?.state;
  }

  /** The files of a family that loaded, with their weight and style. */
  files(family: string): readonly { weight: string; style: string; bytes: Uint8Array }[] {
    return this.#entries.get(family)?.files ?? [];
  }

  /** Settles when every font that is loading now has loaded or failed; null when none is. */
  settled(): Promise<void> | null {
    const loading = [...this.#entries.values()].filter((e) => e.state === "loading");
    if (loading.length === 0) return null;
    return Promise.all(loading.map((e) => e.done)).then(() => {});
  }

  /** Calls `listener` each time a font has loaded or failed; returns how to stop. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

const perSet = new WeakMap<object, DocumentFontFaces>();

/**
 * The faces of the presentation's fonts in this page (its `document.fonts`),
 * or null where there is no page (a worker, Node).
 */
export function pageFontFaces(): DocumentFontFaces | null {
  const doc = (globalThis as { document?: Document }).document;
  const set = doc?.fonts;
  const Face = (globalThis as { FontFace?: typeof FontFace }).FontFace;
  if (set === undefined || Face === undefined) return null;
  let faces = perSet.get(set);
  if (faces === undefined) {
    faces = new DocumentFontFaces(
      set,
      (family, bytes, descriptors) => new Face(family, bytes, descriptors),
    );
    perSet.set(set, faces);
  }
  return faces;
}
