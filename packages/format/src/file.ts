// SPDX-License-Identifier: GPL-3.0-or-later

// Writing Galatsa files, and reading them into a Y.Doc. Section 9 of
// docs/adr/0001-document-model-and-file-format.md.

import {
  InvalidDocumentError,
  SCHEMA_VERSION,
  purgeSnapshot,
  readSnapshot,
  type AssetId,
  type DocumentSnapshot,
} from "@galatsa/core";
import {
  ORIGIN,
  fromSnapshot,
  inspectDocument,
  lineageOf,
  neededVersion,
  raiseVersions,
  savedState,
  toSnapshot,
  trackWork,
} from "@galatsa/core/ydoc";
import * as Y from "yjs";
import { FileFormatError, type FileWarning } from "./errors.ts";
import { canonicalJson, jsonEqual, utf8 } from "./json.ts";
import {
  ENTRY,
  MAX_DOCUMENT_SIZE,
  MAX_YDOC_SIZE,
  MIMETYPE,
  YDOC_ENCODING,
  assetsToWrite,
  type Manifest,
} from "./layout.ts";
import {
  elsewhere,
  locateAssets,
  newerVersion,
  readAssets,
  readParts,
  readPartsFrom,
  type AssetInFile,
  type FileParts,
  type ReadOptions,
} from "./parts.ts";
import { isMediaFolderName, type ExternalMedia } from "./media-folder.ts";
import {
  normalizePreviews,
  previewsFromEntries,
  previewEntryName,
  type AssetPreview,
  type PreviewSource,
  type PreviewsKept,
} from "./previews.ts";
import {
  crc32,
  planZip,
  type RandomAccessSource,
  type Zip64Thresholds,
  type ZipEntryInput,
  type ZipEntryRef,
} from "./zip.ts";

export interface WriteOptions {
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
   * (section 9.7): 256 MiB each for document.json and ydoc.bin, and
   * MAX_ZIP_ENTRIES entries. `zip64` lowers where zip64 begins, so that tests
   * can write it with small files; a reader must be given the same.
   */
  limits?: {
    maxDocumentSize?: number;
    maxYdocSize?: number;
    maxEntries?: number;
    zip64?: Zip64Thresholds;
  };
  /**
   * Reduced versions of the image assets (docs/adr/0012). Written for every
   * asset the document refers to, those in the media folder included (a
   * presentation without its folder then opens with its still pictures);
   * never part of the document.
   */
  previews?: PreviewSource;
  /**
   * Which previews to write: "all" by default, "smallest" by default for an
   * export for sharing (enough to open it without decoding an original, at a
   * fraction of the size; the receiver makes the others again).
   */
  previewsKept?: PreviewsKept;
  /**
   * The presentation keeps media files in a folder beside the file, of this
   * name (docs/adr/0069): the manifest names it. Which assets are in the
   * file is the asset source's answer alone (one it gives no facts for is
   * not written). Never in an export for sharing, which holds all it has.
   */
  external?: ExternalMedia;
}

export interface WriteResult {
  bytes: Uint8Array;
  /** "ydoc-not-written" if the Yjs state could not be stored, or is too large to be. */
  warnings: FileWarning[];
}

/** Where the writer gets asset bytes from. Missing bytes are simply left out. */
export type AssetSource = (id: AssetId) => Uint8Array | undefined;

/** What the planner needs to know of an asset: its size and CRC-32, not its bytes. */
export interface AssetFacts {
  readonly size: number;
  readonly crc32: number;
}

/** Where the planner gets asset facts from. A missing asset is simply left out. */
export type AssetFactsSource = (id: AssetId) => AssetFacts | undefined;

/**
 * A part of a file: bytes the writer made (the archive's records, the
 * manifest, document.json, ydoc.bin, reduced versions, the thumbnail), or an
 * asset, whose bytes whoever writes the file puts there as they are. The
 * asset's bytes must be `size` long and have the CRC-32 given, or the file is
 * damaged (its id is checked when it is read).
 */
export type FilePart =
  | { readonly kind: "bytes"; readonly bytes: Uint8Array }
  | {
      readonly kind: "asset";
      readonly id: AssetId;
      readonly size: number;
      readonly crc32: number;
    };

/** A file as parts in order, `size` bytes in all. */
export interface FilePlan {
  readonly parts: readonly FilePart[];
  readonly size: number;
}

export interface PlanResult {
  plan: FilePlan;
  /** As WriteResult's. */
  warnings: FileWarning[];
}

/**
 * Puts a plan together in one buffer, with the assets' bytes from `assets`.
 * Throws if an asset is missing or not the size the plan says.
 */
export function assemblePlan(
  plan: FilePlan,
  assets: (id: AssetId) => Uint8Array | undefined,
): Uint8Array {
  const out = new Uint8Array(plan.size);
  let at = 0;
  for (const part of plan.parts) {
    const bytes = part.kind === "bytes" ? part.bytes : assets(part.id);
    if (bytes === undefined || (part.kind === "asset" && bytes.length !== part.size))
      throw new Error(`The bytes of a part of the file are not what the plan says`);
    out.set(bytes, at);
    at += bytes.length;
  }
  return out;
}

/**
 * Writes a document (a Y.Doc, or a snapshot without merge identity) to file
 * bytes, with the assets' bytes from `assets`: `planGalatsaFile`, put together
 * in one buffer. For files without large assets (checkpoints) and tests.
 */
export function writeGalatsaFile(
  source: Y.Doc | DocumentSnapshot,
  assets: AssetSource,
  options: WriteOptions = {},
): WriteResult {
  const given = new Map<AssetId, Uint8Array>();
  const { plan, warnings } = planGalatsaFile(
    source,
    (id) => {
      const bytes = assets(id);
      if (bytes === undefined) return undefined;
      given.set(id, bytes);
      return { size: bytes.length, crc32: crc32(bytes) };
    },
    options,
  );
  return { bytes: assemblePlan(plan, (id) => given.get(id)), warnings };
}

/**
 * Plans the file of a document (a Y.Doc, or a snapshot without merge
 * identity): the parts that make it, in order, with each asset as its id,
 * size and CRC-32 (from `assets`). The planner never sees an asset's bytes.
 * What it plans can always be read back: the document goes through the same
 * grammar the reader uses, and the sizes are within what the default reader
 * accepts; zip64 is used where a size or an offset needs it, and only there.
 * Planning a Y.Doc never fails because of what is in it.
 *
 * Throws InvalidDocumentError for a snapshot that is not valid, and
 * FileFormatError for a document that needs a newer version of the format than
 * this code knows ("newer-version": saving it here would lose content), or that
 * does not fit in a file ("too-large": the document itself over 256 MiB, or
 * more entries than a reader accepts).
 */
export function planGalatsaFile(
  source: Y.Doc | DocumentSnapshot,
  assets: AssetFactsSource,
  options: WriteOptions = {},
): PlanResult {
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
  if (options.external !== undefined && !options.forSharing) {
    if (!isMediaFolderName(options.external.folder))
      throw new Error(`Not a name for a media folder: ${options.external.folder}`);
    manifest.external = { folder: options.external.folder };
  }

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
  const entries: (ZipEntryInput | ZipEntryRef<AssetId>)[] = [
    { name: ENTRY.mimetype, data: utf8(MIMETYPE), compress: false },
    { name: ENTRY.manifest, data: utf8(canonicalJson(manifest)), compress: false },
    { name: ENTRY.document, data: document, compress: true },
  ];
  if (ydoc) entries.push({ name: ENTRY.ydoc, data: ydoc, compress: true });
  for (const id of assetsToWrite(snapshot)) {
    const facts = assets(id);
    if (facts)
      entries.push({
        name: ENTRY.assetsPrefix + id,
        ref: id,
        size: facts.size,
        crc32: facts.crc32,
      });
  }
  if (options.thumbnail) {
    entries.push({ name: ENTRY.thumbnail, data: options.thumbnail, compress: false });
  }
  // Previews last: they are a cache, so a file that would have too many
  // entries with them is written without them rather than not at all.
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
  const zipOptions = {
    ...(options.limits?.zip64 ? { zip64: options.limits.zip64 } : {}),
    ...(options.limits?.maxEntries ? { maxEntries: options.limits.maxEntries } : {}),
  };
  if (previews.length > 0) {
    try {
      return { plan: filePlan(planZip([...entries, ...previews], zipOptions)), warnings };
    } catch (error) {
      if (!(error instanceof FileFormatError) || error.code !== "too-large") throw error;
      warnings.push({
        code: "previews-not-written",
        message:
          "The reduced versions of the images were left out, because the file would have too many entries with them.",
      });
    }
  }
  return { plan: filePlan(planZip(entries, zipOptions)), warnings };
}

function filePlan(zip: ReturnType<typeof planZip<AssetId>>): FilePlan {
  return {
    parts: zip.parts.map((part) =>
      part instanceof Uint8Array
        ? { kind: "bytes", bytes: part }
        : { kind: "asset", id: part.ref, size: part.size, crc32: part.crc32 },
    ),
    size: zip.size,
  };
}

export interface ReadResult {
  /** The document, with work tracking attached (ready to edit). */
  doc: Y.Doc;
  /** The JSON form of `doc`. */
  snapshot: DocumentSnapshot;
  /** Verified asset bytes found in the file (views of the file bytes). */
  assets: Map<AssetId, Uint8Array>;
  /** Reduced versions of image assets found in the file, smallest first (views of the file bytes). */
  previews: Map<AssetId, AssetPreview[]>;
  thumbnail: Uint8Array | null;
  /** The format version the file was written with. */
  formatVersion: number;
  /** True if the Y.Doc came from ydoc.bin, so it still merges with other copies. */
  mergeIdentityKept: boolean;
  /**
   * The folder beside the file the manifest names for media (docs/adr/0069),
   * or null. Assets the file does not hold are looked for there.
   */
  external: ExternalMedia | null;
  /**
   * With `external`: the assets content in view refers to that the file does
   * not hold, which are to be in the folder (not reported as missing: the
   * caller looks there). Empty without it.
   */
  elsewhere: AssetId[];
  warnings: FileWarning[];
}

function withoutVersions(snapshot: DocumentSnapshot): object {
  const { schemaVersion: _s, minReaderVersion: _m, ...rest } = snapshot;
  return rest;
}

/** Decodes ydoc.bin; null unless it is complete and has the lineage the manifest names. */
function decodeYdoc(bytes: Uint8Array, lineage: string): Y.Doc | null {
  try {
    const candidate = new Y.Doc();
    Y.applyUpdate(candidate, bytes, ORIGIN.load);
    if (lineageOf(candidate) !== lineage) return null;
    // Updates that wait for others that are not there: the state is incomplete.
    if (candidate.store.pendingStructs !== null || candidate.store.pendingDs !== null)
      return null;
    return candidate;
  } catch {
    return null;
  }
}

/**
 * Reads file bytes into a Y.Doc.
 *
 * - If ydoc.bin is present, described by the manifest, complete, and reads as
 *   the same document as document.json, it is used, so the document still
 *   merges with other copies (section 9.3).
 * - If document.json cannot be used at all but ydoc.bin can, the document is
 *   recovered from ydoc.bin.
 * - Otherwise the document is built from document.json with a new lineage.
 *
 * Throws FileFormatError if the file cannot be opened.
 */
export async function readGalatsaFile(
  bytes: Uint8Array,
  options: ReadOptions = {},
): Promise<ReadResult> {
  const parts = readParts(bytes, options);
  const read = documentOf(parts);
  const assets = await readAssets(parts, read.snapshot, read.warnings);
  return {
    ...read,
    elsewhere: elsewhere(parts, read.snapshot, assets),
    assets,
    previews: previewsFromEntries(parts.entries, read.snapshot.assets),
  };
}

export type { AssetInFile } from "./parts.ts";

/** What readGalatsaFileFrom gives: as ReadResult, with the assets located. */
export interface ReadFromResult extends Omit<ReadResult, "assets"> {
  /**
   * The assets the file holds, where they are in it, not yet checked against
   * their ids (AssetInFile). An asset whose entry is damaged is not here, and
   * is reported.
   */
  assets: Map<AssetId, AssetInFile>;
}

/**
 * Reads a file from a source it reads ranges of, as readGalatsaFile does,
 * without reading the assets: each is given by its place in the file, its size
 * and its CRC-32, for whoever copies it into the store to read and check. The
 * directory, the headers and the other entries are read and checked as by
 * readGalatsaFile. Throws FileFormatError if the file cannot be opened; errors
 * of the source are passed on as they are.
 */
export async function readGalatsaFileFrom(
  source: RandomAccessSource,
  options: ReadOptions = {},
): Promise<ReadFromResult> {
  const parts = await readPartsFrom(source, options);
  const read = documentOf(parts);
  const assets = locateAssets(parts, read.snapshot, read.warnings);
  return {
    ...read,
    elsewhere: elsewhere(parts, read.snapshot, assets),
    assets,
    previews: previewsFromEntries(parts.entries, read.snapshot.assets),
  };
}

/** The document of a file's parts (section 9.3, "Reading a file"). */
function documentOf(parts: FileParts): Omit<ReadResult, "assets" | "previews"> {
  const warnings = [...parts.warnings];
  let doc: Y.Doc | null = null;
  let mergeIdentityKept = false;
  let snapshot = parts.snapshot;
  try {
    if (parts.ydoc) {
      const candidate = decodeYdoc(parts.ydoc.bytes, parts.ydoc.lineage);
      // What the Yjs state itself says it needs counts, whatever the manifest says.
      if (candidate && neededVersion(candidate) > parts.readerVersion) {
        throw newerVersion(neededVersion(candidate), parts.readerVersion);
      }
      const inspection = candidate ? inspectDocument(candidate) : null;
      if (candidate && inspection && snapshot) {
        if (jsonEqual(withoutVersions(inspection.snapshot), withoutVersions(snapshot))) {
          doc = candidate;
          mergeIdentityKept = true;
          // A compatible upgrade may have raised the versions; they never go down.
          raiseVersions(candidate, snapshot, ORIGIN.load);
        }
      } else if (candidate && inspection) {
        // document.json is unusable: the Yjs state is all there is.
        doc = candidate;
        mergeIdentityKept = true;
        snapshot = inspection.snapshot;
        warnings.push({
          code: "document-recovered",
          message: `The document was recovered from the editing history, because ${parts.documentProblem ?? "document.json is unusable"}.`,
        });
      }
      if (doc && inspection && inspection.problems.length > 0) {
        warnings.push({
          code: "content-quarantined",
          message: `The editing history holds ${inspection.problems.length} thing(s) this version does not show. They are kept; tidy up removes them.`,
          details: inspection.problems,
        });
      }
      if (!doc) {
        warnings.push({
          code: "ydoc-discarded",
          message:
            "ydoc.bin is incomplete or does not match document.json; the document will not merge with other copies.",
        });
      }
    }
    if (!doc) {
      if (!snapshot) {
        throw new FileFormatError(
          "damaged",
          `The file is damaged: ${parts.documentProblem ?? "document.json is unusable"}.`,
        );
      }
      doc = fromSnapshot(snapshot);
    }
  } catch (error) {
    if (error instanceof FileFormatError) throw error;
    throw new FileFormatError("damaged", `The file could not be read: ${String(error)}`);
  }
  trackWork(doc);
  return {
    doc,
    snapshot: toSnapshot(doc),
    thumbnail: parts.thumbnail,
    formatVersion: parts.formatVersion,
    mergeIdentityKept,
    external: parts.external,
    elsewhere: [],
    warnings,
  };
}
