// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Element types, viewing part: what the renderer and the player need to draw an
// element and find it under the pointer. The editing part (upgrades, references,
// properties, text editing, capabilities) is in element-editing.ts, in the
// editing entry. See docs/adr/0005-extension-interface.md, section 3.

import type { AssetId, ElementData, ElementId, Json, Point, Rect } from "@galatsa/core";
import type { MessageValues } from "@galatsa/i18n";
import type {
  AssetDecoder,
  DecodedAsset,
  DrawContext,
  TextContent,
  TextStyle,
} from "./draw.ts";
import type { Label } from "./ids.ts";

/**
 * Called by `read` for each part of the data that does not fit and was read as
 * a default: `path` names the key ("fontSize", "crop.w"), `problem` says what was
 * wrong. Reading the same data again must report the same things. A missing
 * optional key (every key a later layout added) is not a problem: it reads as
 * its default (section 3.8).
 */
export type DataReport = (path: string, problem: string) => void;

/**
 * Read access to the document's settings (docs/adr/0001: plain JSON under
 * keys "<owner>.<name>"): the value of a key, or undefined where the document
 * has none. What an element type's `read` gets to resolve what the document
 * defines once for many elements (the text styles, docs/adr/0023).
 */
export type DocumentSettings = (key: string) => Json | undefined;

/** No settings: every key reads as undefined, so a type reads its defaults. */
export const NO_SETTINGS: DocumentSettings = () => undefined;

/**
 * Whether a setting key is one of those a type says its `read` reads
 * (`ElementTypeView.settings`): equal to one, or under one that ends in ".".
 */
export function readsSetting(prefixes: readonly string[], key: string): boolean {
  return prefixes.some((p) => (p.endsWith(".") ? key.startsWith(p) : key === p));
}

/**
 * The settings a type gets: only those under the keys it lists in
 * `settings`, so that a type cannot read what the host would not draw it
 * again for; every other key reads as undefined.
 */
export function typeSettings(
  view: { readonly settings?: readonly string[] | undefined },
  settings: DocumentSettings,
): DocumentSettings {
  const prefixes = view.settings;
  if (prefixes === undefined || prefixes.length === 0) return NO_SETTINGS;
  return (key) => (readsSetting(prefixes, key) ? settings(key) : undefined);
}

/**
 * A setting's value as a reader may keep it: a copy of an object or an
 * array, so that no reader changes what the document holds.
 */
export function settingValue(value: unknown): Json | undefined {
  if (value === undefined) return undefined;
  return value !== null && typeof value === "object"
    ? (JSON.parse(JSON.stringify(value)) as Json)
    : (value as Json);
}

/** The envelope facts an element type needs to draw and hit-test an element. */
export interface ElementBox {
  readonly id: ElementId;
  /** Size of the unrotated box, in world units. */
  readonly w: number;
  readonly h: number;
  /**
   * Since 2.9. How high what the camera shows is, in world units, for what keeps
   * its size on the screen (a symbol on a map, docs/adr/0083): the whole
   * picture's height where it is drawn in pieces. Given where the element is
   * drawn, found with the pointer, edited in place or has its handles shown.
   * Absent where no camera shows it, as in a picture of elements that were
   * picked out, and where it is only read: it is then as large as it can be.
   */
  readonly viewHeight?: number;
}

/**
 * The viewing part of an element type. `M` is the type's model: the data as the
 * type understands it, produced by `read` and handed to every other method.
 * Methods that take `M` are written as methods, so a definition for a specific
 * model can be listed with definitions for other models.
 */
export interface ElementTypeView<M> {
  /** Type name; the element type id is "<extension id>/<name>". */
  readonly name: string;
  readonly label: Label;
  /**
   * The newest layout of `data` this definition reads and writes, an integer
   * >= 1. `read` keeps reading every older version.
   */
  readonly typeVersion: number;

  /**
   * Reads an element's data into the model. Total: it never throws, whatever
   * the data holds (a peer, an old version or a damaged file may have written
   * it). A missing optional key reads as its default without a report, and
   * every key a later layout added is optional, with a default that means what
   * older layouts implied; a value that does not fit reads as its default and
   * is reported. `typeVersion` is at most
   * this definition's; newer elements never reach `read` (they are drawn as
   * placeholders). Data that reads without reports is valid: the editor uses
   * this to check data before a command writes it. Pure, so the result may be
   * cached until the element's data, or a document setting it reads, changes.
   *
   * `settings` are the document's settings (docs/adr/0023), for a
   * type whose look the document defines once for many elements; a type that
   * reads them lists the keys in `settings`. Absent (a caller with no
   * document): every setting reads as its default. A setting never makes
   * the data invalid, so a reader reports only what is wrong with `data`.
   */
  read(
    data: ElementData,
    typeVersion: number,
    report: DataReport,
    settings?: DocumentSettings,
  ): M;

  /**
   * The document settings `read` reads: keys, or prefixes ending in "."
   * ("galatsa.text.style."). When one changes, a host reads and draws the
   * elements of this type again, as if their data had changed. Without it,
   * `read` reads no settings.
   */
  readonly settings?: readonly string[];

  /**
   * The keys of `settings` one element reads now, so that a change of a
   * setting draws again only the elements it reaches (a text reads its own
   * style's). Default: all of `settings`.
   */
  settingsOf?(model: M): readonly string[];

  /** Draws the element in its local box. Pure: everything comes from the model and the box. */
  draw(model: M, ctx: DrawContext, box: ElementBox): void;

  /**
   * The area the drawing covers, in the local box, when it reaches beyond the
   * box (a thick stroke, a shadow). Used for culling and redraw regions.
   * Default: the box.
   */
  bounds?(model: M, box: ElementBox): Rect;

  /**
   * True if `point` (in the local box) hits the element, within `tolerance`
   * world units. The renderer has already found the point near the bounds:
   * since 2.9 within twice the tolerance of them, so that a type may take what is
   * very small on the screen from a little farther away.
   * Default: inside the box, grown by the tolerance.
   */
  hitTest?(model: M, point: Point, box: ElementBox, tolerance: number): boolean;

  /**
   * Since 2.9. What the element takes of its box as the camera shows it, for a type
   * whose elements may keep their size on the screen (`ElementBox.viewHeight`): what
   * is outlined where it is selected. Default: the box.
   */
  seen?(model: M, box: ElementBox): Rect;

  /**
   * The assets the element shows, so a viewer can load them ahead and say which
   * are missing. Informational: the document finds asset references by scanning
   * for asset ids, so nothing is lost if this is incomplete.
   */
  assets?(model: M): readonly AssetId[];

  /**
   * The text the element shows, as plain text, for those who cannot see the
   * canvas: a player keeps the text of the slide shown in the page for
   * screen readers (docs/adr/0004, "Accessibility"). Paragraphs are separated
   * by "\n". Default: the element shows no text. Since 1.18.
   *
   * Since 2.5 with what else there is to know, for an element whose words are
   * not in its data: a map says its name and the places on it
   * (docs/adr/0074-inserting-a-map.md). It is asked again when an asset it
   * asked for has been read.
   */
  text?(model: M, about?: TextAbout): string;

  /**
   * Since 2.7. The texts the element draws that are not known before its
   * assets are read, or that are left out where it is seen small: the names on
   * a map (docs/adr/0080-names-on-a-map.md). For a host that wants to know
   * them all without drawing, and the letters they are written in: which
   * parts of which fonts go into an exported page. It is asked again when an
   * asset it asked for has been read. Default: what `draw` lays out is all.
   */
  texts?(
    model: M,
    box: ElementBox,
    about: Pick<TextAbout, "decoded">,
  ): readonly DrawnText[];
}

/** Since 2.7. A text as an element type lays it out (`ElementTypeView.texts`). */
export interface DrawnText {
  readonly content: TextContent;
  readonly style: TextStyle;
}

/** Since 2.5. What `ElementTypeView.text` may ask. */
export interface TextAbout {
  /** The element's name, else that of the nearest frame round it with one; "" where there is none. */
  readonly name: string;
  /** As `DrawContext.decoded`. */
  decoded<T>(asset: AssetId, decoder: AssetDecoder<T>): DecodedAsset<T>;
  /** A message in the viewer's language. */
  t(label: Label, values?: MessageValues): string;
}

/** An element type view of any model, as the host stores it. */
export type AnyElementView = ElementTypeView<unknown>;

/** Identity function that infers the model type of a view. */
export function defineElementView<M>(view: ElementTypeView<M>): ElementTypeView<M> {
  return view;
}
