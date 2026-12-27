// SPDX-License-Identifier: GPL-3.0-or-later

// Choosing a symbol (docs/adr/0083-symbols.md): the program's own, found by their
// names and by other words for the same; the user's own image files, which become
// assets of the presentation as other images do; and which symbol the next place gets.

import {
  ASSET_ID_PATTERN,
  Resolver,
  type AssetId,
  type AssetInfo,
  type ElementId,
} from "@galatsa/core";
import { dataMap, roots, valueFromY, yLookup } from "@galatsa/core/ydoc";
import {
  throwIfCancelled,
  type AssetDecoder,
  type ImportContext,
  type Label,
  type Notice,
} from "@galatsa/extension-api/editing";
import { imageFacts } from "@galatsa/extension-image/view";
import { svgAtSize } from "@galatsa/renderer";
import type * as Y from "yjs";
import { PLACE_TYPE } from "./place.ts";
import { DEFAULT_SYMBOL, SYMBOLS, symbolOf, type SymbolName } from "./symbols.ts";
import { mapLabel } from "./view.ts";

/** An image as a symbol: an asset, with the description the presentation has or gets of it. */
export interface OwnSymbol {
  readonly asset: AssetId;
  readonly info: AssetInfo;
}

/** What a place is drawn as: one of the program's symbols, or an image of the user's. */
export type SymbolChoice =
  { readonly symbol: SymbolName } | { readonly image: OwnSymbol };

const isSide = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

/** Whether an asset is described as an image with a size: without one, no box fits it. */
export function isOwnSymbol(value: unknown): value is OwnSymbol {
  if (value === null || typeof value !== "object") return false;
  const { asset, info } = value as Partial<OwnSymbol>;
  return (
    typeof asset === "string" &&
    ASSET_ID_PATTERN.test(asset) &&
    info !== null &&
    typeof info === "object" &&
    typeof info.mediaType === "string" &&
    info.mediaType.startsWith("image/") &&
    isSide(info.width) &&
    isSide(info.height)
  );
}

/** How many times as wide as it is high a symbol is. */
export const aspectOf = (choice: SymbolChoice): number =>
  "image" in choice ? choice.image.info.width! / choice.image.info.height! : 1;

/** The sides of a symbol's box: as large an area whatever its shape, so that none is seen as much larger. */
export function boxFor(area: number, choice: SymbolChoice): { w: number; h: number } {
  const wide = Math.sqrt(aspectOf(choice));
  const side = Math.sqrt(area);
  return { w: side * wide, h: side / wide };
}

/** The image an asset of the presentation is, as a symbol; null where it is not one. */
export function ownSymbol(doc: Y.Doc, asset: AssetId): OwnSymbol | null {
  const info: unknown = valueFromY(roots(doc).assets.get(asset));
  const own = { asset, info };
  return isOwnSymbol(own) ? own : null;
}

/** The images that places of the presentation have as symbols, by their names. */
export function ownSymbols(doc: Y.Doc): OwnSymbol[] {
  const r = new Resolver(yLookup(doc));
  const found = new Map<AssetId, OwnSymbol>();
  for (const id of roots(doc).elements.keys() as Iterable<ElementId>) {
    if (r.get(id)?.type !== PLACE_TYPE || r.isGone(id)) continue;
    const asset: unknown = dataMap(doc, id).get("image");
    if (typeof asset !== "string" || found.has(asset as AssetId)) continue;
    const own = ownSymbol(doc, asset as AssetId);
    if (own !== null) found.set(own.asset, own);
  }
  const nameOf = ({ info, asset }: OwnSymbol): string => `${info.name ?? ""}\n${asset}`;
  return [...found.values()].sort((a, b) => (nameOf(a) < nameOf(b) ? -1 : 1));
}

// ---------------------------------------------------------------------------
// The program's symbols
// ---------------------------------------------------------------------------

export const symbolLabel = (name: SymbolName): Label => mapLabel(`symbol.${name}`);

/** The symbols that are called what is written, or something like it; all of them for nothing. */
export function symbolsCalled(
  written: string,
  t: (label: Label) => string,
): readonly SymbolName[] {
  const asked = written.trim().toLowerCase();
  const names = SYMBOLS.map(({ name }) => name);
  if (asked === "") return names;
  const how = (name: SymbolName): number => {
    const own = t(symbolLabel(name)).toLowerCase();
    if (own.startsWith(asked)) return 0;
    if (own.includes(asked)) return 1;
    const words = t(mapLabel(`symbol.${name}.words`))
      .toLowerCase()
      .split(", ");
    return words.some((word) => word.startsWith(asked)) ? 2 : 3;
  };
  return names
    .map((name) => ({ name, how: how(name) }))
    .filter(({ how }) => how < 3)
    .sort((a, b) => a.how - b.how)
    .map(({ name }) => name);
}

/** The outlines of a symbol as an SVG image has them, in a square from -1 to 1. */
export interface SymbolPicture {
  readonly shape: string;
  readonly inside: string;
}

const pictures = new Map<string, SymbolPicture>();

export function symbolPicture(name: string): SymbolPicture {
  let picture = pictures.get(name);
  if (picture !== undefined) return picture;
  const { shape, inside } = symbolOf(name);
  const drawn = (draw: typeof shape | undefined): string => {
    let d = "";
    const add =
      (letter: string) =>
      (...numbers: number[]): void => {
        d += letter + numbers.map((n) => String(Math.round(n * 1000) / 1000)).join(" ");
      };
    const not = (): never => {
      throw new Error("A symbol is drawn with lines and Bézier curves only");
    };
    draw?.(
      {
        moveTo: add("M"),
        lineTo: add("L"),
        quadraticCurveTo: add("Q"),
        bezierCurveTo: add("C"),
        closePath: add("Z"),
        arc: not,
        ellipse: not,
        rect: not,
        roundRect: not,
      },
      (x, y) => [x, y],
    );
    return d;
  };
  picture = { shape: drawn(shape), inside: drawn(inside) };
  pictures.set(name, picture);
  return picture;
}

// ---------------------------------------------------------------------------
// The user's images
// ---------------------------------------------------------------------------

/** What the file picker offers: the image files the program reads (docs/adr/0012). */
export const SYMBOL_FILES =
  ".png,.svg,.jpg,.jpeg,.webp,image/png,image/svg+xml,image/jpeg,image/webp";

/**
 * Reads an image file and puts it among the presentation's assets, as an import does
 * (docs/adr/0012): it is stored as it is, and drawn by the same rules as every image,
 * without the scripts an SVG file may have or anything it would fetch.
 */
export async function readSymbolFile(
  file: File,
  context: Pick<ImportContext, "assets" | "cancellation">,
): Promise<OwnSymbol | Notice> {
  const { name } = file;
  const bytes = new Uint8Array(await file.arrayBuffer());
  throwIfCancelled(context.cancellation);
  const facts = imageFacts(bytes, name, file.type);
  if (facts === null) return { message: mapLabel("symbols.notImage"), values: { name } };
  const { mediaType, width, height } = facts;
  const { id, info } = await context.assets.put(file, {
    mediaType,
    name,
    ...(width !== undefined && height !== undefined ? { width, height } : {}),
  });
  throwIfCancelled(context.cancellation);
  const own = { asset: id, info };
  if (isOwnSymbol(own)) return own;
  return { message: mapLabel("symbols.noSize"), values: { name } };
}

/** How large a vector image is made for a list, in pixels: more than it is shown at. */
const LISTED = 96;

/**
 * The file of an image, for showing it in a list. An SVG file is made safe first, as
 * before the program draws one on the canvas (docs/adr/0012).
 */
export const symbolFile: AssetDecoder<Blob> = {
  decode(bytes) {
    const facts = imageFacts(bytes, "", "");
    if (facts === null) return null;
    const { mediaType: type, width = 1, height = 1 } = facts;
    if (type !== "image/svg+xml") return new Blob([new Uint8Array(bytes)], { type });
    const k = LISTED / Math.max(width, height);
    const svg = svgAtSize(new TextDecoder().decode(bytes), width * k, height * k);
    return svg === null ? null : new Blob([svg], { type });
  },
  bytes: ({ size }) => size,
};

// ---------------------------------------------------------------------------
// The next place
// ---------------------------------------------------------------------------

/** What the tool gives new places, for as long as the presentation is open. */
const next = new WeakMap<Y.Doc, SymbolChoice>();

export const nextSymbol = (doc: Y.Doc): SymbolChoice =>
  next.get(doc) ?? { symbol: DEFAULT_SYMBOL };

export function setNextSymbol(doc: Y.Doc, choice: SymbolChoice): void {
  next.set(doc, choice);
}
