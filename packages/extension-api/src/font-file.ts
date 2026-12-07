// SPDX-License-Identifier: GPL-3.0-or-later

// Reading what a font file says about itself (since 1.34,
// docs/adr/0058-own-fonts.md): its name, whether it is bold or italic, what
// it allows about embedding, and its licence. Only the tables that say so are
// read ('name', 'OS/2', 'head'); the browser itself reads the glyphs.
//
// TrueType and OpenType files (sfnt) and WOFF 1.0 (sfnt tables, each
// compressed with zlib) are read. WOFF2 is not: its tables are compressed
// with Brotli, which Chromium's DecompressionStream does not offer, so it
// could not be read the same way everywhere. Collections (TTC) are not
// either: a FontFace takes one face.
//
// Reading is total: a damaged file gives a problem, never an exception.
//
// Sources: the 'OS/2' table (fsType, fsSelection, usWeightClass),
// https://learn.microsoft.com/en-us/typography/opentype/spec/os2; the 'name'
// table, https://learn.microsoft.com/en-us/typography/opentype/spec/name;
// 'head' (macStyle), https://learn.microsoft.com/en-us/typography/opentype/spec/head;
// WOFF 1.0, https://www.w3.org/TR/WOFF/.

/** What a font allows about being embedded in a document ('OS/2' fsType, bits 0–3). */
export type FontEmbedding =
  /** 0: may be embedded and installed. */
  | "installable"
  /** 2: must not be embedded without the owner's permission. */
  | "restricted"
  /** 4: may be embedded only for viewing and printing; such documents are read only. */
  | "preview"
  /** 8: may be embedded, and documents with it edited. */
  | "editable";

/** What a font file says about itself. */
export interface FontFileInfo {
  readonly mediaType: "font/ttf" | "font/otf" | "font/woff";
  /** The family (name ID 1), which groups regular, bold, italic and bold italic. */
  readonly family: string | null;
  /** The face within the family (name ID 2: "Regular", "Bold Italic"). */
  readonly subfamily: string | null;
  readonly bold: boolean;
  readonly italic: boolean;
  /** 'OS/2' usWeightClass, from 1 to 1000; null without the table. */
  readonly weight: number | null;
  /** Null without an 'OS/2' table: nothing is said. */
  readonly embedding: FontEmbedding | null;
  /** fsType bit 9: only bitmaps may be embedded, not outlines. */
  readonly bitmapOnly: boolean;
  /** Name ID 0. */
  readonly copyright: string | null;
  /** Name ID 13: the licence, in the font's own words. */
  readonly license: string | null;
  /** Name ID 14: where the licence is. */
  readonly licenseUrl: string | null;
}

export type FontFileProblem =
  /** WOFF2: its tables cannot be read here (see above). */
  | "woff2"
  /** A collection of several fonts (TTC). */
  | "collection"
  /** Not a font file this reads. */
  | "unknown"
  /** A font file whose tables do not hold together. */
  | "damaged";

export type FontFileResult =
  | { readonly ok: true; readonly info: FontFileInfo }
  | { readonly ok: false; readonly problem: FontFileProblem };

/** The longest text kept of a name (a licence can be long); longer is cut. */
const MAX_TEXT = 4000;
/** No table read here is larger in a real font; a WOFF claiming more is not read. */
const MAX_TABLE = 4 * 1024 * 1024;

function tag(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
}

/** A table's bytes, or null where the file does not hold them. */
type Tables = Map<string, Uint8Array>;

class Damaged extends Error {}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function u16(bytes: Uint8Array, at: number): number {
  if (at < 0 || at + 2 > bytes.length) throw new Damaged();
  return view(bytes).getUint16(at);
}

function u32(bytes: Uint8Array, at: number): number {
  if (at < 0 || at + 4 > bytes.length) throw new Damaged();
  return view(bytes).getUint32(at);
}

function slice(bytes: Uint8Array, at: number, length: number): Uint8Array {
  if (at < 0 || length < 0 || at + length > bytes.length) throw new Damaged();
  return bytes.subarray(at, at + length);
}

const WANTED = new Set(["name", "OS/2", "head"]);

/** The tables of an sfnt (TrueType or OpenType) file. */
function sfntTables(bytes: Uint8Array): Tables {
  const count = u16(bytes, 4);
  const tables: Tables = new Map();
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    if (at + 16 > bytes.length) throw new Damaged();
    const name = tag(bytes, at);
    if (!WANTED.has(name)) continue;
    tables.set(name, slice(bytes, u32(bytes, at + 8), u32(bytes, at + 12)));
  }
  return tables;
}

/** What of the platform's streams inflating uses (browsers, Node 18 and later). */
interface ChunkReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(): Promise<void>;
}
const platform = globalThis as unknown as {
  readonly DecompressionStream?: new (format: "deflate") => unknown;
  readonly Blob?: new (parts: unknown[]) => {
    stream(): { pipeThrough(t: unknown): { getReader(): ChunkReader } };
  };
};

/**
 * Inflates zlib data (a WOFF table) with the platform's own decompression,
 * stopping as soon as it gives more than `length` bytes (a damaged file could
 * otherwise inflate to a thousand times its size).
 */
async function inflate(data: Uint8Array, length: number): Promise<Uint8Array> {
  const { DecompressionStream: Inflater, Blob: Bytes } = platform;
  if (Inflater === undefined || Bytes === undefined) throw new Damaged();
  const reader = new Bytes([data])
    .stream()
    .pipeThrough(new Inflater("deflate"))
    .getReader();
  const out = new Uint8Array(length);
  let filled = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    if (filled + value.length > length) {
      await reader.cancel().catch(() => {});
      throw new Damaged();
    }
    out.set(value, filled);
    filled += value.length;
  }
  if (filled !== length) throw new Damaged();
  return out;
}

/** The tables of a WOFF 1.0 file, inflated. */
async function woffTables(bytes: Uint8Array): Promise<Tables> {
  if (bytes.length < 44) throw new Damaged();
  const count = u16(bytes, 12);
  const tables: Tables = new Map();
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20;
    if (at + 20 > bytes.length) throw new Damaged();
    const name = tag(bytes, at);
    if (!WANTED.has(name)) continue;
    const offset = u32(bytes, at + 4);
    const compressed = u32(bytes, at + 8);
    const length = u32(bytes, at + 12);
    if (length > MAX_TABLE || compressed > length) throw new Damaged();
    const data = slice(bytes, offset, compressed);
    tables.set(name, compressed === length ? data : await inflate(data, length));
  }
  return tables;
}

/** Mac Roman's upper half, for names on the Macintosh platform. */
const MAC_ROMAN =
  "ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ";

function utf16be(data: Uint8Array): string {
  let out = "";
  for (let i = 0; i + 1 < data.length; i += 2)
    out += String.fromCharCode((data[i]! << 8) | data[i + 1]!);
  return out;
}

function macRoman(data: Uint8Array): string {
  let out = "";
  for (const b of data) out += b < 128 ? String.fromCharCode(b) : MAC_ROMAN[b - 128]!;
  return out;
}

/** Text as it is kept: no control characters but line breaks, trimmed, cut where long. */
function cleanText(text: string): string | null {
  let kept = "";
  for (const c of text.replace(/\r\n?/g, "\n")) {
    const code = c.charCodeAt(0);
    if (
      c === "\n" ||
      (code >= 0x20 && code !== 0x7f && code !== 0xfffe && code !== 0xffff)
    )
      kept += c;
  }
  const clean = kept.trim();
  if (clean === "") return null;
  return clean.length > MAX_TEXT ? `${clean.slice(0, MAX_TEXT)}…` : clean;
}

/**
 * The strings of the 'name' table by name ID: of each, the Windows one in US
 * English where there is one, then any Windows or Unicode one, then the
 * Macintosh one in English.
 */
function names(table: Uint8Array): Map<number, string> {
  const count = u16(table, 2);
  const storage = u16(table, 4);
  const best = new Map<number, { rank: number; text: string }>();
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 12;
    const platform = u16(table, at);
    const encoding = u16(table, at + 2);
    const language = u16(table, at + 4);
    const id = u16(table, at + 6);
    const length = u16(table, at + 8);
    const offset = u16(table, at + 10);
    let rank: number;
    let decode: (data: Uint8Array) => string;
    if (platform === 3 && (encoding === 1 || encoding === 10)) {
      rank = language === 0x409 ? 0 : 1;
      decode = utf16be;
    } else if (platform === 0) {
      rank = 2;
      decode = utf16be;
    } else if (platform === 1 && encoding === 0 && language === 0) {
      rank = 3;
      decode = macRoman;
    } else continue;
    const found = best.get(id);
    if (found !== undefined && found.rank <= rank) continue;
    let data: Uint8Array;
    try {
      data = slice(table, storage + offset, length);
    } catch {
      continue;
    }
    const text = cleanText(decode(data));
    if (text !== null) best.set(id, { rank, text });
  }
  return new Map([...best].map(([id, { text }]) => [id, text]));
}

/** The embedding the fsType value allows: the least restrictive bit set, as older tables meant. */
function embeddingOf(fsType: number): FontEmbedding {
  if (fsType & 0x8) return "editable";
  if (fsType & 0x4) return "preview";
  if (fsType & 0x2) return "restricted";
  return "installable";
}

function infoOf(mediaType: FontFileInfo["mediaType"], tables: Tables): FontFileInfo {
  const name = tables.get("name");
  const os2 = tables.get("OS/2");
  const head = tables.get("head");
  const strings = name !== undefined ? names(name) : new Map<number, string>();
  let bold = false;
  let italic = false;
  let weight: number | null = null;
  let embedding: FontEmbedding | null = null;
  let bitmapOnly = false;
  if (os2 !== undefined && os2.length >= 10) {
    const w = u16(os2, 4);
    weight = w >= 1 && w <= 1000 ? w : null;
    const fsType = u16(os2, 8);
    embedding = embeddingOf(fsType);
    bitmapOnly = (fsType & 0x200) !== 0;
    if (os2.length >= 64) {
      const selection = u16(os2, 62);
      italic = (selection & 0x1) !== 0;
      bold = (selection & 0x20) !== 0;
    }
  } else if (head !== undefined && head.length >= 46) {
    const macStyle = u16(head, 44);
    bold = (macStyle & 0x1) !== 0;
    italic = (macStyle & 0x2) !== 0;
  }
  const single = (id: number): string | null => {
    const text = strings.get(id) ?? null;
    return text === null ? null : text.replace(/\s+/g, " ");
  };
  return {
    mediaType,
    family: single(1),
    subfamily: single(2),
    bold,
    italic,
    weight,
    embedding,
    bitmapOnly,
    copyright: strings.get(0) ?? null,
    license: strings.get(13) ?? null,
    licenseUrl: single(14),
  };
}

/** What kind of file the first bytes say it is. */
export function fontFileKind(
  head: Uint8Array,
): "truetype" | "opentype" | "woff" | "woff2" | "collection" | null {
  if (head.length < 4) return null;
  const t = tag(head, 0);
  if (t === "\u0000\u0001\u0000\u0000" || t === "true") return "truetype";
  if (t === "OTTO") return "opentype";
  if (t === "wOFF") return "woff";
  if (t === "wOF2") return "woff2";
  if (t === "ttcf") return "collection";
  return null;
}

/** Reads what a font file says about itself. Never throws. */
export async function readFontFile(bytes: Uint8Array): Promise<FontFileResult> {
  const kind = fontFileKind(bytes);
  if (kind === null) return { ok: false, problem: "unknown" };
  if (kind === "woff2" || kind === "collection") return { ok: false, problem: kind };
  try {
    if (kind === "woff") {
      return { ok: true, info: infoOf("font/woff", await woffTables(bytes)) };
    }
    return {
      ok: true,
      info: infoOf(kind === "opentype" ? "font/otf" : "font/ttf", sfntTables(bytes)),
    };
  } catch {
    return { ok: false, problem: "damaged" };
  }
}
