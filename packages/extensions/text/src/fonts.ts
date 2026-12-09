// SPDX-License-Identifier: GPL-3.0-or-later

// The presentation's own fonts in the text extension
// (docs/adr/0058-own-fonts.md): the importer that reads a font file, and the
// fonts the font field offers. The data is in the extension interface
// (`document-fonts.ts`), since the renderer reads it too.

import {
  defaultRandomBytes,
  type AssetId,
  type AssetInfo,
  type Json,
} from "@galatsa/core";
import { roots } from "@galatsa/core/ydoc";
import {
  FONT_FACES,
  MAX_FONT_NAME,
  buildFragment,
  documentSettings,
  fontFaceOf,
  fontIdOfKey,
  fontRef,
  readDocumentFont,
  readFontFile,
  type CommandEnvironment,
  type DocumentFont,
  type DocumentSettings,
  type FontFaceName,
  type ImporterDefinition,
  type ImportResult,
  type Notice,
  type SelectOption,
} from "@galatsa/extension-api/editing";
import { FAMILIES, TEXT_EXTENSION } from "./model.ts";
import { textLabel } from "./view.ts";

/** The command an imported font file is added by (`ImportResult.additions`). */
export const ADD_FONTS = `${TEXT_EXTENSION}/add-fonts`;

/** The file types the importer reads, and the picker of "Add a font …" offers. */
export const FONT_FILE_ACCEPT: readonly string[] = [
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
  "font/ttf",
  "font/otf",
  "font/woff",
  "font/woff2",
];

/** One face a font file gave: what `ADD_FONTS` gets for each file. */
export interface FontAddition {
  /** The name of the font it belongs to: faces with the same name are one font. */
  readonly name: string;
  readonly face: FontFaceName;
  readonly asset: AssetId;
  readonly info: AssetInfo;
}

/** Reads an addition as `ADD_FONTS` gets it; null where it is not one. */
export function readFontAddition(value: unknown): FontAddition | null {
  if (value === null || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const { name, face, asset, info } = v;
  if (typeof name !== "string" || name.trim() === "") return null;
  if (!(FONT_FACES as readonly unknown[]).includes(face)) return null;
  if (typeof asset !== "string" || !/^sha256-[0-9a-f]{64}$/.test(asset)) return null;
  if (info === null || typeof info !== "object") return null;
  return {
    name: name.slice(0, MAX_FONT_NAME),
    face: face as FontFaceName,
    asset: asset as AssetId,
    info: info as AssetInfo,
  };
}

/** The fonts of the presentation, by name. */
export function documentFonts(ctx: Pick<CommandEnvironment, "doc">): DocumentFont[] {
  const settings = documentSettings(ctx);
  const ids = new Set<string>();
  for (const key of roots(ctx.doc).settings.keys()) {
    const id = fontIdOfKey(key);
    if (id !== null) ids.add(id);
  }
  const out: DocumentFont[] = [];
  for (const id of ids) {
    const font = readDocumentFont(settings, id);
    if (font !== null) out.push(font);
  }
  return out.sort(
    (a, b) => (a.name ?? "").localeCompare(b.name ?? "") || (a.id < b.id ? -1 : 1),
  );
}

/** The font of the presentation with this name (case and spaces aside), if any. */
export function fontNamed(
  ctx: Pick<CommandEnvironment, "doc">,
  name: string,
): DocumentFont | undefined {
  const key = name.trim().toLowerCase();
  return documentFonts(ctx).find((f) => (f.name ?? "").trim().toLowerCase() === key);
}

const ID_LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

/** A new font id: "f" and ten letters or digits, at random. */
export function newFontId(settings: DocumentSettings): string {
  for (;;) {
    const bytes = new Uint8Array(10);
    defaultRandomBytes(bytes);
    let id = "f";
    for (const b of bytes) id += ID_LETTERS[b % ID_LETTERS.length];
    if (readDocumentFont(settings, id) === null) return id;
  }
}

/**
 * The options of the font field: the presentation's fonts first, by name,
 * then the program's three.
 */
export function fontOptions(ctx: Pick<CommandEnvironment, "doc">): SelectOption[] {
  return [
    ...documentFonts(ctx).map((font) => ({
      value: fontRef(font.id),
      label: textLabel("font.own"),
      ...(font.name !== null ? { text: font.name } : {}),
    })),
    ...FAMILIES.map((value) => ({ value, label: textLabel(`font.${value}`) })),
  ];
}

/** Whether the browser can use the bytes as a font (where it can be asked). */
async function browserReads(bytes: Uint8Array): Promise<boolean> {
  const Face = (
    globalThis as {
      FontFace?: new (
        family: string,
        source: ArrayBuffer,
      ) => { load(): Promise<unknown> };
    }
  ).FontFace;
  if (Face === undefined) return true;
  try {
    await new Face("galatsa-font-check", bytes.slice().buffer).load();
    return true;
  } catch {
    return false;
  }
}

/** The file name without its extension, as a font's name where the file gives none. */
function baseName(name: string): string {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name).trim();
}

/**
 * Reads a font file: its bytes go to the asset store, and the face is added
 * to the font of its name by `ADD_FONTS` after the import. The report says
 * which face of which font it is, what the font allows about embedding, and
 * its licence in its own words.
 */
export const fontImporter: ImporterDefinition = {
  name: "fonts",
  label: textLabel("font-importer"),
  // A font file dropped or pasted is taken in both modes; "Add a font …" is
  // in advanced mode.
  quick: true,
  fileTypes: [
    {
      label: textLabel("font-file-type"),
      mediaTypes: ["font/ttf", "font/otf", "font/woff", "font/woff2", "font/sfnt"],
      extensions: ["ttf", "otf", "woff", "woff2"],
    },
  ],
  sniff: (head) => {
    const t = String.fromCharCode(...head.subarray(0, 4));
    return ["\u0000\u0001\u0000\u0000", "true", "OTTO", "wOFF", "wOF2", "ttcf"].includes(
      t,
    );
  },
  async read(source, context): Promise<ImportResult> {
    const empty = buildFragment([]);
    const bytes = await source.bytes();
    const read = await readFontFile(bytes);
    const values = { name: source.name };
    if (!read.ok)
      return {
        fragment: empty,
        notices: [{ message: textLabel(`font.refused.${read.problem}`), values }],
      };
    if (!(await browserReads(bytes)))
      return {
        fragment: empty,
        notices: [{ message: textLabel("font.refused.browser"), values }],
      };
    const info = read.info;
    const name =
      (info.family ?? baseName(source.name)).slice(0, MAX_FONT_NAME) || source.name;
    const face = fontFaceOf(info.bold || (info.weight ?? 400) >= 600, info.italic);
    const stored = await context.assets.put(
      new Blob([bytes as Uint8Array<ArrayBuffer>]),
      {
        mediaType: info.mediaType,
        name: source.name,
      },
    );
    const notices: Notice[] = [
      { message: textLabel(`font.added.${face}`), values: { name } },
    ];
    if (info.embedding === "restricted" || info.bitmapOnly)
      notices.push({ message: textLabel("font.embedding.restricted"), values: { name } });
    else if (info.embedding === "preview")
      notices.push({ message: textLabel("font.embedding.preview"), values: { name } });
    if (face === "400")
      notices.push({ message: textLabel("font.imitated"), values: { name } });
    if (info.license !== null)
      notices.push({
        message: textLabel("font.license"),
        values: { name, license: info.license },
      });
    if (info.licenseUrl !== null)
      notices.push({
        message: textLabel("font.license-url"),
        values: { name, url: info.licenseUrl },
      });
    if (info.license === null && info.licenseUrl === null && info.copyright !== null)
      notices.push({
        message: textLabel("font.copyright"),
        values: { name, copyright: info.copyright },
      });
    const item: FontAddition = { name, face, asset: stored.id, info: stored.info };
    return {
      fragment: empty,
      notices,
      additions: [{ command: ADD_FONTS, item: item as unknown as Json }],
    };
  },
};
