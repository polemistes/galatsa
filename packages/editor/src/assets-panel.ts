// SPDX-License-Identifier: GPL-3.0-or-later

// The presentation's files (docs/adr/0037-file-size.md): what takes room in
// the file, per file its size and how many elements show it, and its own
// fonts with how many texts are in each (docs/adr/0058-own-fonts.md), and
// "Tidy up" (D2): deleted content and the files nothing uses any more are
// removed for good (`tidyUp`, docs/adr/0001 section 5.8). It cannot be
// undone, so the dialog asks first, and the undo history is cleared after it
// (an undo step could otherwise point at what was removed).

import { ASSET_ID_PATTERN, type AssetId, type ElementId } from "@galatsa/core";
import { roots, tidyUp, type TidySummary } from "@galatsa/core/ydoc";
import {
  FONT_FACES,
  fontIdOf,
  fontIdOfKey,
  readDocumentFont,
  settingValue,
  type ContributionId,
  type DocumentFont,
  type FontFaceName,
  type Label,
} from "@galatsa/extension-api";
import { readFontFile } from "@galatsa/extension-api/editing";
import { familiesByElement } from "@galatsa/player/embed";
import type { SceneElement } from "@galatsa/renderer";
import type { Editor } from "./editor.ts";

/**
 * The text extension's command that removes one of the presentation's fonts
 * (`{ font }`); the dialog offers it where the extension is loaded.
 */
export const REMOVE_FONT = "galatsa.text/remove-font" as ContributionId;

/** The dialog, opened through the panel service. */
export const ASSETS_DIALOG = "editor.shell/assets-panel";

/** One file of the presentation. */
export interface AssetRow {
  readonly id: AssetId;
  readonly name: string;
  readonly mediaType: string;
  readonly byteLength: number;
  readonly width: number | null;
  readonly height: number | null;
  /** How many elements the user sees show it (for a font's file: whose text is in the font). */
  readonly used: number;
  /** For a file of one of the presentation's fonts: which, and which face. */
  readonly font: {
    readonly id: string;
    readonly name: string | null;
    readonly face: FontFaceName;
  } | null;
  /**
   * For a file the program made for an element (a map's data): what the
   * element's type calls it, with the element's name (`assetLabel`).
   */
  readonly made: { readonly label: Label; readonly name: string } | null;
}

/** One of the presentation's fonts. */
export interface FontRow {
  readonly id: string;
  readonly name: string | null;
  readonly faces: readonly FontFaceName[];
  /** Its files' size together. */
  readonly byteLength: number;
  /** How many elements the user sees have text in it. */
  readonly used: number;
}

type Rows = Pick<Editor, "doc" | "live" | "scene" | "host">;

/** The presentation's fonts, by id, as its settings say. */
function documentFonts(editor: Pick<Editor, "doc">): DocumentFont[] {
  const settings = roots(editor.doc).settings;
  const read = (key: string) => settingValue(settings.get(key));
  const ids = new Set<string>();
  for (const key of settings.keys()) {
    const id = fontIdOfKey(key);
    if (id !== null) ids.add(id);
  }
  return [...ids]
    .map((id) => readDocumentFont(read, id))
    .filter((font) => font !== null)
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "") || (a.id < b.id ? -1 : 1));
}

/** How many visible elements have text in each of the presentation's fonts. */
function fontUses(editor: Rows): Map<string, number> {
  const settings = roots(editor.doc).settings;
  function* visible(): Generator<readonly [ElementId, SceneElement]> {
    for (const id of editor.live.ids()) {
      if (editor.live.isGone(id)) continue;
      const element = editor.scene.element(id);
      if (element !== undefined) yield [id, element];
    }
  }
  const out = new Map<string, number>();
  const families = familiesByElement(
    visible(),
    (key) => settingValue(settings.get(key)),
    editor.host,
  );
  for (const [family, ids] of families) {
    const id = fontIdOf(family);
    if (id !== null) out.set(id, ids.size);
  }
  return out;
}

/** The presentation's fonts, by name, with their size and how much text is in each. */
export function fontRows(editor: Rows): FontRow[] {
  const uses = fontUses(editor);
  const assets = roots(editor.doc).assets;
  return documentFonts(editor).map((font) => {
    const faces = FONT_FACES.filter((face) => font.faces[face] !== undefined);
    let byteLength = 0;
    for (const face of faces) {
      const info = assets.get(font.faces[face]!) as { byteLength?: unknown } | undefined;
      if (typeof info?.byteLength === "number") byteLength += info.byteLength;
    }
    return {
      id: font.id,
      name: font.name,
      faces,
      byteLength,
      used: uses.get(font.id) ?? 0,
    };
  });
}

/** What a font's file says of its licence, read from its first face; null where it says nothing. */
export async function fontLicense(
  editor: Pick<Editor, "doc" | "assetBytes">,
  id: string,
): Promise<{
  readonly license: string | null;
  readonly url: string | null;
  readonly copyright: string | null;
} | null> {
  const font = documentFonts(editor).find((f) => f.id === id);
  const asset =
    font === undefined ? undefined : FONT_FACES.map((f) => font.faces[f]).find((a) => a);
  if (asset === undefined) return null;
  const bytes = await editor.assetBytes(asset);
  if (bytes === undefined) return null;
  const read = await readFontFile(bytes);
  if (!read.ok) return null;
  const { license, licenseUrl, copyright } = read.info;
  if (license === null && licenseUrl === null && copyright === null) return null;
  return { license, url: licenseUrl, copyright };
}

/** Asset ids in a value, at any depth (an element's data). */
function idsIn(value: unknown, out: Map<string, number>): void {
  if (typeof value === "string") {
    if (ASSET_ID_PATTERN.test(value)) out.set(value, (out.get(value) ?? 0) + 1);
  } else if (Array.isArray(value)) for (const v of value) idsIn(v, out);
  else if (value !== null && typeof value === "object")
    for (const v of Object.values(value)) idsIn(v, out);
}

/** The name the user gave an element, or the nearest frame around it that has one; "" for none. */
function givenName(editor: Pick<Editor, "doc" | "live">, id: ElementId): string {
  for (let at: ElementId | null = id; at !== null; at = editor.live.parentOf(at)) {
    const name: unknown = roots(editor.doc).elements.get(at)?.get("name");
    if (typeof name === "string" && name.trim() !== "") return name;
  }
  return "";
}

/** The files elements were given by the program, and what their types call them. */
function madeFiles(
  editor: Rows & Pick<Editor, "i18n">,
): Map<string, NonNullable<AssetRow["made"]>> {
  const out = new Map<string, NonNullable<AssetRow["made"]>>();
  for (const id of editor.live.ids()) {
    if (editor.live.isGone(id)) continue;
    const element = editor.scene.element(id);
    const type = element && editor.host.elementType(element.type);
    if (!element || !type?.editing?.assetLabel || !type.view.assets) continue;
    const model = editor.host.read(element)?.model;
    if (model === undefined) continue;
    for (const asset of type.view.assets(model)) {
      const label = type.editing.assetLabel(model, asset);
      if (label === undefined || out.has(asset)) continue;
      const name = givenName(editor, id);
      out.set(asset, { label, name: name || editor.i18n.t(type.view.label) });
    }
  }
  return out;
}

/** The presentation's files, largest first. */
export function assetRows(editor: Rows & Pick<Editor, "i18n">): AssetRow[] {
  const made = madeFiles(editor);
  const used = new Map<string, number>();
  // A font's files are used by the texts in the font.
  const fontOf = new Map<
    string,
    { id: string; name: string | null; face: FontFaceName }
  >();
  const fonts = documentFonts(editor);
  const uses = fonts.length > 0 ? fontUses(editor) : new Map<string, number>();
  for (const font of fonts)
    for (const face of FONT_FACES) {
      const asset = font.faces[face];
      if (asset === undefined) continue;
      fontOf.set(asset, { id: font.id, name: font.name, face });
      used.set(asset, (used.get(asset) ?? 0) + (uses.get(font.id) ?? 0));
    }
  for (const id of editor.live.ids()) {
    if (editor.live.isGone(id)) continue;
    const element = editor.scene.element(id);
    if (element !== undefined) idsIn(element.data, used);
  }
  const rows: AssetRow[] = [];
  for (const [id, raw] of roots(editor.doc).assets.entries()) {
    if (!ASSET_ID_PATTERN.test(id)) continue;
    // Descriptions are plain JSON in the document (core's addAsset).
    const info = (raw !== null && typeof raw === "object" ? raw : {}) as Record<
      string,
      unknown
    >;
    const get = (key: string): unknown => info[key];
    const number = (key: string): number | null => {
      const v = get(key);
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    };
    const name = get("name");
    const mediaType = get("mediaType");
    rows.push({
      id: id as AssetId,
      name: typeof name === "string" ? name : "",
      mediaType: typeof mediaType === "string" ? mediaType : "",
      byteLength: number("byteLength") ?? 0,
      width: number("width"),
      height: number("height"),
      used: used.get(id) ?? 0,
      font: fontOf.get(id) ?? null,
      made: made.get(id) ?? null,
    });
  }
  return rows.sort((a, b) => b.byteLength - a.byteLength || a.id.localeCompare(b.id));
}

/**
 * Removes deleted content and the files nothing refers to, for good, and
 * clears the undo history. Returns what was removed.
 */
export function tidyAssets(editor: Pick<Editor, "doc" | "undo">): TidySummary {
  const summary = tidyUp(editor.doc);
  editor.undo.clear();
  return summary;
}
