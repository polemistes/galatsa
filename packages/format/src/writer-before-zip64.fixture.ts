// SPDX-License-Identifier: GPL-3.0-or-later

// The file writer as it was before files were written as a plan of parts and
// before zip64 (verbatim, renamed), kept only so that a test can show that the
// writer still gives the same bytes for every file under 4 GiB. Not exported
// from the package.

import {
  SCHEMA_VERSION,
  InvalidDocumentError,
  purgeSnapshot,
  readSnapshot,
} from "@galatsa/core";
import type { AssetId, DocumentSnapshot } from "@galatsa/core";
import { lineageOf, savedState, toSnapshot } from "@galatsa/core/ydoc";
import { deflateSync } from "fflate";
import * as Y from "yjs";
import { FileFormatError, type FileWarning } from "./errors.ts";
import { canonicalJson, utf8 } from "./json.ts";
import {
  ENTRY,
  MAX_DOCUMENT_SIZE,
  MAX_YDOC_SIZE,
  MIMETYPE,
  YDOC_ENCODING,
  assetsToWrite,
  type Manifest,
} from "./layout.ts";
import { newerVersion } from "./parts.ts";
import {
  normalizePreviews,
  previewEntryName,
  type AssetPreview,
  type PreviewSource,
  type PreviewsKept,
} from "./previews.ts";
import { crc32, isSafeEntryName } from "./zip.ts";

interface ZipEntryInput {
  name: string;
  data: Uint8Array;
  /** Deflate the entry (true) or store it as is (false). */
  compress: boolean;
}

/** Largest archive, and largest entry count, that zip can hold without zip64. */
const MAX_ZIP_SIZE = 0xffffffff;
const MAX_ZIP_ENTRIES = 0xfffe;

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;

/** MS-DOS date of 1980-01-01: a fixed time, so equal content gives equal bytes. */
const FIXED_DATE = 0x0021;

function tooLarge(detail: string): FileFormatError {
  return new FileFormatError(
    "too-large",
    `The file cannot be written: ${detail}. Very large media can be kept in a file next to the presentation.`,
  );
}

/**
 * Writes entries in the given order, in the strict subset of zip that Galatsa
 * files use (section 9.1): no flags, no extra fields, no comment, nothing
 * between the entries, the same sizes and checksum in each local header as in
 * the directory. Zip without zip64 ends at 4 GiB and 65 534 entries; an archive
 * that would not fit is refused (FileFormatError "too-large") instead of being
 * written with offsets that wrap around.
 */
export function oldWriteZip(
  entries: readonly ZipEntryInput[],
  maxSize: number = MAX_ZIP_SIZE,
): Uint8Array {
  const limit = Math.min(maxSize, MAX_ZIP_SIZE);
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw tooLarge(`it would have ${entries.length} entries, more than zip allows`);
  }
  const names = new Set<string>();
  const overhead = (name: string) => 30 + name.length + 46 + name.length;
  // Before compressing anything: what is stored as it is must fit already.
  let total = 22;
  for (const entry of entries) {
    if (!isSafeEntryName(entry.name))
      throw new Error(`Unsafe zip entry name ${entry.name}`);
    if (names.has(entry.name)) throw new Error(`Duplicate zip entry ${entry.name}`);
    names.add(entry.name);
    total += overhead(entry.name) + (entry.compress ? 0 : entry.data.length);
    if (total > limit) throw tooLarge("it would be larger than 4 GiB");
  }
  const parts = entries.map((entry) => {
    const stored = entry.compress ? deflateSync(entry.data, { level: 6 }) : entry.data;
    total += entry.compress ? stored.length : 0;
    if (total > limit) throw tooLarge("it would be larger than 4 GiB");
    return { entry, stored, crc: crc32(entry.data) };
  });

  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  const header = (at: number, part: (typeof parts)[number]): number => {
    view.setUint16(at, 20, true); // version needed: 2.0
    view.setUint16(at + 2, 0, true); // flags: none
    view.setUint16(at + 4, part.entry.compress ? 8 : 0, true);
    view.setUint16(at + 6, 0, true); // time
    view.setUint16(at + 8, FIXED_DATE, true);
    view.setUint32(at + 10, part.crc, true);
    view.setUint32(at + 14, part.stored.length, true);
    view.setUint32(at + 18, part.entry.data.length, true);
    view.setUint16(at + 22, part.entry.name.length, true);
    view.setUint16(at + 24, 0, true); // extra field: none
    return at + 26;
  };
  const name = (at: number, text: string): number => {
    for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i);
    return at + text.length;
  };
  let at = 0;
  const offsets: number[] = [];
  for (const part of parts) {
    offsets.push(at);
    view.setUint32(at, SIG_LOCAL, true);
    at = name(header(at + 4, part), part.entry.name);
    out.set(part.stored, at);
    at += part.stored.length;
  }
  const directory = at;
  parts.forEach((part, i) => {
    view.setUint32(at, SIG_CENTRAL, true);
    view.setUint16(at + 4, 20, true); // version made by
    const rest = header(at + 6, part);
    // comment length, disk, internal and external attributes: all zero
    view.setUint32(rest + 10, offsets[i]!, true);
    at = name(rest + 14, part.entry.name);
  });
  view.setUint32(at, SIG_END, true);
  view.setUint16(at + 8, parts.length, true);
  view.setUint16(at + 10, parts.length, true);
  view.setUint32(at + 12, at - directory, true);
  view.setUint32(at + 16, directory, true);
  return out;
}

export interface OldWriteOptions {
  /** Name and version of the writing program, for diagnosis. */
  generator?: string;
  /** PNG preview, longest side at most 512 pixels. */
  thumbnail?: Uint8Array;
  /** Store ydoc.bin to keep merge identity (default true when given a Y.Doc). */
  includeYdoc?: boolean;
  /**
   * An export for sharing (section 5.8): removed content is purged first, and no
   * ydoc.bin is written, so nothing deleted travels with the file.
   */
  forSharing?: boolean;
  /**
   * Size limits, for tests. The defaults are what the default reader opens
   * (section 9.7): 256 MiB each for document.json and ydoc.bin, 4 GiB in all.
   */
  limits?: { maxDocumentSize?: number; maxYdocSize?: number; maxFileSize?: number };
  /**
   * Reduced versions of the image assets (docs/adr/0012). Written for every
   * asset whose bytes belong in the file, external ones included; never part
   * of the document.
   */
  previews?: PreviewSource;
  /**
   * Which previews to write: "all" by default, "smallest" by default for an
   * export for sharing (enough to open it without decoding an original, at a
   * fraction of the size; the receiver makes the others again).
   */
  previewsKept?: PreviewsKept;
}

interface WriteResult {
  bytes: Uint8Array;
  /** "ydoc-not-written" if the Yjs state could not be stored, or is too large to be. */
  warnings: FileWarning[];
}

/** Where the writer gets asset bytes from. Missing bytes are simply left out. */
type AssetSource = (id: AssetId) => Uint8Array | undefined;

/**
 * Writes a document (a Y.Doc, or a snapshot without merge identity) to file
 * bytes. What it writes can always be read back: the document goes through the
 * same grammar the reader uses, and the sizes are within what the default
 * reader accepts. Writing a Y.Doc never fails because of what is in it.
 *
 * Throws InvalidDocumentError for a snapshot that is not valid, and
 * FileFormatError for a document that needs a newer version of the format than
 * this code knows ("newer-version": saving it here would lose content), or that
 * does not fit in a file ("too-large": the document itself over 256 MiB, or the
 * file over 4 GiB, which needs zip64 and so a later version of the format).
 */
export function oldWriteGalatsaFile(
  source: Y.Doc | DocumentSnapshot,
  assets: AssetSource,
  options: OldWriteOptions = {},
): WriteResult {
  const doc = source instanceof Y.Doc ? source : null;
  let snapshot: DocumentSnapshot;
  if (doc) snapshot = toSnapshot(doc);
  else {
    const read = readSnapshot(source);
    if (!read.snapshot || read.problems.length > 0) {
      throw new InvalidDocumentError("document", read.problems);
    }
    snapshot = read.snapshot;
  }
  if (snapshot.minReaderVersion > SCHEMA_VERSION) {
    throw newerVersion(snapshot.minReaderVersion, SCHEMA_VERSION);
  }
  if (options.forSharing) snapshot = purgeSnapshot(snapshot);
  const warnings: FileWarning[] = [];
  const lineage = doc ? lineageOf(doc) : "";
  let ydoc: Uint8Array | null = null;
  if (doc !== null && !options.forSharing && options.includeYdoc !== false) {
    const notWritten = (why: string) =>
      warnings.push({
        code: "ydoc-not-written",
        message: `The state for merging could not be stored (${why}); the file will not merge with other copies.`,
      });
    try {
      if (lineage === "") throw new Error("the document has no lineage");
      // Without the content of what was deleted (text typed and removed, for
      // example), which the running program keeps for undo.
      ydoc = savedState(doc);
      if (ydoc.length > (options.limits?.maxYdocSize ?? MAX_YDOC_SIZE)) {
        ydoc = null;
        notWritten("it is larger than a reader accepts");
      }
    } catch (error) {
      notWritten(String(error));
    }
  }

  const manifest: Manifest = {
    format: "galatsa",
    formatVersion: snapshot.schemaVersion,
    minReaderVersion: snapshot.minReaderVersion,
    generator: options.generator ?? "Galatsa",
  };
  if (ydoc) manifest.ydoc = { encoding: YDOC_ENCODING, lineage };
  if (options.thumbnail) manifest.thumbnail = { mediaType: "image/png" };

  const document = utf8(canonicalJson(snapshot));
  if (document.length > (options.limits?.maxDocumentSize ?? MAX_DOCUMENT_SIZE)) {
    throw new FileFormatError(
      "too-large",
      "The file cannot be written: the document itself is larger than a reader accepts.",
    );
  }
  // Only the document and the Yjs state are compressed. Assets are stored as
  // they are: most are compressed already, and a reader then needs no memory
  // for them beyond the file, whatever their type and size.
  const entries: ZipEntryInput[] = [
    { name: ENTRY.mimetype, data: utf8(MIMETYPE), compress: false },
    { name: ENTRY.manifest, data: utf8(canonicalJson(manifest)), compress: false },
    { name: ENTRY.document, data: document, compress: true },
  ];
  if (ydoc) entries.push({ name: ENTRY.ydoc, data: ydoc, compress: true });
  for (const id of assetsToWrite(snapshot)) {
    if (
      Object.hasOwn(snapshot.assets, id) &&
      (snapshot.assets[id] as { external?: unknown } | undefined)?.external
    )
      continue;
    const bytes = assets(id);
    if (bytes)
      entries.push({ name: ENTRY.assetsPrefix + id, data: bytes, compress: false });
  }
  if (options.thumbnail) {
    entries.push({ name: ENTRY.thumbnail, data: options.thumbnail, compress: false });
  }
  // Previews last: they are a cache, so a file that does not fit with them is
  // written without them rather than not at all.
  const previews: ZipEntryInput[] = [];
  const kept = options.previewsKept ?? (options.forSharing ? "smallest" : "all");
  if (options.previews && kept !== "none") {
    for (const id of assetsToWrite(snapshot)) {
      let given: readonly AssetPreview[] | undefined;
      try {
        given = options.previews(id);
      } catch {
        given = undefined;
      }
      const natural = Object.hasOwn(snapshot.assets, id)
        ? snapshot.assets[id]
        : undefined;
      for (const preview of normalizePreviews(given, kept, natural ?? {})) {
        previews.push({
          name: previewEntryName(id, preview),
          data: preview.bytes,
          compress: false,
        });
      }
    }
  }
  if (previews.length > 0) {
    try {
      return {
        bytes: oldWriteZip([...entries, ...previews], options.limits?.maxFileSize),
        warnings,
      };
    } catch (error) {
      if (!(error instanceof FileFormatError) || error.code !== "too-large") throw error;
      warnings.push({
        code: "previews-not-written",
        message:
          "The reduced versions of the images were left out, because the file would be too large with them.",
      });
    }
  }
  return { bytes: oldWriteZip(entries, options.limits?.maxFileSize), warnings };
}
