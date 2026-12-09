// SPDX-License-Identifier: GPL-3.0-or-later

// The parts of a Galatsa file, read without Yjs: the archive, the manifest and
// its versions, document.json through the grammar, the assets. Shared by the
// reader for the player (read.ts) and the reader into a Y.Doc (file.ts). Not
// part of the package's public entries. Section 9 of
// docs/adr/0001-document-model-and-file-format.md.

import { readSnapshot, type AssetId, type DocumentSnapshot } from "@galatsa/core";
import { FileFormatError, type FileWarning } from "./errors.ts";
import { assetIdOf, isAssetId } from "./hash.ts";
import { fromUtf8 } from "./json.ts";
import {
  ENTRY,
  MAX_YDOC_SIZE,
  MIMETYPE,
  YDOC_ENCODING,
  assetsInUse,
  isKnownEntry,
} from "./layout.ts";
import {
  MIGRATIONS,
  migrate,
  type MigrationRegistry,
  type RawFile,
} from "./migrations.ts";
import { readExternal, type ExternalMedia } from "./media-folder.ts";
import { previewsFromEntries, type AssetPreview } from "./previews.ts";
import {
  DEFAULT_ZIP_LIMITS,
  openZip,
  openZipFrom,
  readLeadingEntries,
  readLeadingEntriesFrom,
  type LeadingEntry,
  type RandomAccessSource,
  type ZipContents,
  type ZipEntryLocation,
  type ZipLimits,
} from "./zip.ts";

export interface ReadOptions {
  /** Format migrations (tests inject their own). */
  migrations?: MigrationRegistry;
  limits?: ZipLimits;
  /** Largest ydoc.bin accepted; a larger one is ignored (default 256 MiB). */
  maxYdocSize?: number;
}

export interface SnapshotReadResult {
  /** The document from document.json, migrated and read by the grammar. Valid. */
  snapshot: DocumentSnapshot;
  /**
   * Verified asset bytes found in the file. Stored assets are views of the file
   * bytes passed in: they stay valid as long as those are not changed.
   */
  assets: Map<AssetId, Uint8Array>;
  /**
   * Reduced versions of image assets, smallest first, as views of the file
   * bytes (docs/adr/0012). A cache: empty for files that have none.
   */
  previews: Map<AssetId, AssetPreview[]>;
  thumbnail: Uint8Array | null;
  /** The format version the file was written with. */
  formatVersion: number;
  /**
   * ydoc.bin and the lineage the manifest gives for it, unless it is missing,
   * damaged, of an unknown encoding, too large, or made obsolete by a migration.
   */
  ydoc: { bytes: Uint8Array; lineage: string } | null;
  /** True if a format migration changed the document. */
  migrated: boolean;
  /** The folder beside the file the manifest names for media, or null (docs/adr/0069). */
  external: ExternalMedia | null;
  /** With `external`: the assets in use the file does not hold (see ReadResult). */
  elsewhere: AssetId[];
  warnings: FileWarning[];
}

/** What a file holds, before deciding where the document comes from. */
export interface FileParts {
  /** The document from document.json, or null if that entry cannot be used. */
  snapshot: DocumentSnapshot | null;
  /** Why document.json cannot be used, if it cannot. */
  documentProblem: string | null;
  entries: Map<string, Uint8Array>;
  damaged: Set<string>;
  /** Stored asset entries that were located, not read (reading from a source). */
  located: Map<string, ZipEntryLocation>;
  thumbnail: Uint8Array | null;
  formatVersion: number;
  minReaderVersion: number;
  /** The version this reader reads up to. */
  readerVersion: number;
  ydoc: { bytes: Uint8Array; lineage: string } | null;
  migrated: boolean;
  /** The media folder the manifest names, or null (docs/adr/0069). */
  external: ExternalMedia | null;
  warnings: FileWarning[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const NOT_GALATSA = "The file is a zip archive, but not a Galatsa file.";

function damaged(detail: string): FileFormatError {
  return new FileFormatError("damaged", `The file is damaged: ${detail}.`);
}

/** Raised for a file that needs a newer reader than this one. */
export function newerVersion(needed: number, reader: number): FileFormatError {
  return new FileFormatError(
    "newer-version",
    `The file needs a newer version of Galatsa (format version ${needed}; this version reads up to ${reader}).`,
  );
}

function wrap<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof FileFormatError) throw error;
    throw new FileFormatError("damaged", `The file could not be read: ${String(error)}`);
  }
}

/**
 * Opens the archive and reads everything except ydoc.bin's content. Throws
 * FileFormatError only if the file cannot be a readable Galatsa file at all: not
 * an archive, a broken archive structure, no usable manifest, or a newer format.
 * A document.json that cannot be used is reported, not thrown, so that the
 * caller can fall back on ydoc.bin.
 */
export function readParts(bytes: Uint8Array, options: ReadOptions = {}): FileParts {
  let contents: ZipContents;
  try {
    contents = wrap(() =>
      openZip(bytes, options.limits ?? DEFAULT_ZIP_LIMITS, isKnownEntry),
    );
  } catch (error) {
    throw (
      newerAtStart(readLeadingEntries(bytes, 2, MAX_LEADING_MANIFEST), options) ?? error
    );
  }
  return wrap(() => partsOf(contents, options));
}

/**
 * The most bytes a manifest read from the start of a file may have
 * (`newerAtStart`): manifests are a few hundred bytes.
 */
const MAX_LEADING_MANIFEST = 64 * 1024;

/**
 * For a file whose archive this reader refuses: the "newer-version" error
 * if the file begins as every Galatsa file does, with `mimetype` and then
 * `manifest.json`, both stored, and that manifest asks for a newer reader
 * (docs/adr/0001-document-model-and-file-format.md, section 9.4). A newer
 * version may write its archive in a form this one does not know; the user
 * is then told to get a newer Galatsa, not that the file is damaged. Null
 * otherwise: the archive's own error stands.
 */
function newerAtStart(
  leading: readonly LeadingEntry[],
  options: ReadOptions,
): FileFormatError | null {
  const [first, second] = leading;
  if (first === undefined || second === undefined) return null;
  if (first.name !== ENTRY.mimetype || second.name !== ENTRY.manifest) return null;
  let manifest: unknown;
  try {
    if (fromUtf8(first.bytes) !== MIMETYPE) return null;
    manifest = JSON.parse(fromUtf8(second.bytes));
  } catch {
    return null;
  }
  if (!isObject(manifest) || manifest.format !== "galatsa") return null;
  const needed = manifest.minReaderVersion;
  const current = (options.migrations ?? MIGRATIONS).current;
  if (!Number.isSafeInteger(needed) || (needed as number) <= current) return null;
  return newerVersion(needed as number, current);
}

/** True for the entries that are located rather than read from a source: stored assets. */
function isLocatedEntry(name: string, method: number): boolean {
  return method === 0 && name.startsWith(ENTRY.assetsPrefix);
}

/**
 * As readParts, from a source it reads ranges of: the stored assets are
 * located, not read (`FileParts.located`). Errors of the source are passed on.
 */
export async function readPartsFrom(
  source: RandomAccessSource,
  options: ReadOptions = {},
): Promise<FileParts> {
  let contents: ZipContents;
  try {
    contents = await openZipFrom(
      source,
      options.limits ?? DEFAULT_ZIP_LIMITS,
      isKnownEntry,
      isLocatedEntry,
    );
  } catch (error) {
    if (!(error instanceof FileFormatError)) throw error;
    throw (
      newerAtStart(
        await readLeadingEntriesFrom(source, 2, MAX_LEADING_MANIFEST),
        options,
      ) ?? error
    );
  }
  return wrap(() => partsOf(contents, options));
}

function partsOf(contents: ZipContents, options: ReadOptions): FileParts {
  const registry = options.migrations ?? MIGRATIONS;
  const { entries, damaged: broken, located } = contents;
  const warnings: FileWarning[] = [];

  const mimetype = entries.get(ENTRY.mimetype);
  if (mimetype && fromUtf8(mimetype) !== MIMETYPE) {
    throw new FileFormatError("not-galatsa", NOT_GALATSA);
  }
  const manifestBytes = entries.get(ENTRY.manifest);
  if (!manifestBytes) {
    if (mimetype || broken.has(ENTRY.manifest))
      throw damaged("manifest.json is missing or unreadable");
    throw new FileFormatError("not-galatsa", NOT_GALATSA);
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(fromUtf8(manifestBytes));
  } catch {
    throw damaged("manifest.json is not valid JSON");
  }
  if (!isObject(manifest) || manifest.format !== "galatsa") {
    throw new FileFormatError("not-galatsa", NOT_GALATSA);
  }
  const version = manifest.formatVersion;
  const minReader = manifest.minReaderVersion;
  if (
    !Number.isSafeInteger(version) ||
    (version as number) < 1 ||
    !Number.isSafeInteger(minReader) ||
    (minReader as number) < 1 ||
    (minReader as number) > (version as number)
  ) {
    throw damaged("the format version is invalid");
  }
  const formatVersion = version as number;
  let minReaderVersion = minReader as number;
  if (minReaderVersion > registry.current) {
    throw newerVersion(minReaderVersion, registry.current);
  }

  let snapshot: DocumentSnapshot | null = null;
  let documentProblem: string | null = null;
  let migrated = false;
  const documentBytes = entries.get(ENTRY.document);
  let parsed: unknown;
  if (!documentBytes) {
    documentProblem = broken.has(ENTRY.document)
      ? "document.json fails its checksum"
      : "document.json is missing";
  } else {
    try {
      parsed = JSON.parse(fromUtf8(documentBytes));
      if (!isObject(parsed)) documentProblem = "document.json is not a document";
    } catch {
      documentProblem = "document.json is not valid JSON";
    }
  }
  if (documentProblem === null) {
    let raw: RawFile = { manifest, document: parsed };
    if (formatVersion < registry.current) {
      const result = migrate(raw, formatVersion, registry);
      raw = result.file;
      migrated = result.changed;
      if (migrated) {
        warnings.push({
          code: "migrated",
          message: `The file was upgraded from format version ${formatVersion} to ${registry.current}.`,
        });
      }
    }
    const read = readSnapshot(raw.document);
    // Without its tables the entry is not a document at all; single records
    // and values that do not fit are a different matter (they are quarantined).
    const tables = ["settings", "elements", "stops", "routes", "assets"];
    const document = raw.document;
    if (
      !read.snapshot ||
      !isObject(document) ||
      !tables.every((t) => isObject(document[t]))
    ) {
      documentProblem = "document.json is not a document";
    } else {
      snapshot = read.snapshot;
      const details = [...read.problems];
      // The manifest's versions are the ones the file was accepted on; a
      // file older than this reader is now at this reader's version.
      const target = Math.max(formatVersion, registry.current);
      if (snapshot.schemaVersion !== target) {
        details.push("schemaVersion: does not match the manifest, which is used");
      }
      minReaderVersion = Math.max(minReaderVersion, snapshot.minReaderVersion);
      if (minReaderVersion > registry.current) {
        throw newerVersion(minReaderVersion, registry.current);
      }
      snapshot.schemaVersion = target;
      snapshot.minReaderVersion = minReaderVersion;
      if (details.length > 0) {
        warnings.push({
          code: "content-quarantined",
          message: `${read.problemCount} part(s) of the document did not fit the format and were read as defaults, left out or kept as unsupported values.`,
          details,
        });
      }
    }
  }

  const thumbnail = entries.get(ENTRY.thumbnail) ?? null;
  if (isObject(manifest.thumbnail) && !thumbnail) {
    warnings.push({ code: "thumbnail-missing", message: "The thumbnail is missing." });
  }

  // ydoc.bin is used only as the manifest describes it (section 9.3).
  let ydoc: FileParts["ydoc"] = null;
  const ydocBytes = entries.get(ENTRY.ydoc);
  const described = isObject(manifest.ydoc) ? manifest.ydoc : null;
  if ((ydocBytes || broken.has(ENTRY.ydoc)) && !migrated) {
    const maxYdoc = options.maxYdocSize ?? MAX_YDOC_SIZE;
    if (
      ydocBytes &&
      described?.encoding === YDOC_ENCODING &&
      typeof described.lineage === "string" &&
      described.lineage.length > 0 &&
      ydocBytes.length <= maxYdoc
    ) {
      ydoc = { bytes: ydocBytes, lineage: described.lineage };
    } else {
      warnings.push({
        code: "ydoc-discarded",
        message:
          "ydoc.bin is damaged, not described by the manifest, uses an unknown encoding, or is too large; the document will not merge with other copies.",
      });
    }
  }

  // The folder beside the file for media (docs/adr/0069). A value of
  // another form is left out, and said; the assets not in the file are then
  // missing, as in a file without a folder.
  const read = readExternal(manifest.external);
  if (read === "invalid") {
    warnings.push({
      code: "content-quarantined",
      message:
        "The manifest names a folder for media in a form this version does not take; it was left out.",
      details: [
        "manifest.external: not { folder } with a name a folder may have, left out",
      ],
    });
  }
  const external = read === "invalid" ? null : read;

  return {
    snapshot,
    documentProblem,
    entries,
    damaged: broken,
    located,
    thumbnail,
    formatVersion,
    minReaderVersion,
    readerVersion: registry.current,
    ydoc,
    migrated,
    external,
    warnings,
  };
}

function reportDamaged(warnings: FileWarning[], id: string): void {
  warnings.push({
    code: "asset-damaged",
    message: `The asset ${id} is damaged and was ignored.`,
  });
}

/** The ids of asset entries that failed their checksum, as the archive found them. */
function damagedAssets(parts: FileParts): string[] {
  return [...parts.damaged]
    .filter((name) => name.startsWith(ENTRY.assetsPrefix))
    .map((name) => name.slice(ENTRY.assetsPrefix.length));
}

/**
 * Reports the assets that content uses and the file does not have, or does
 * not describe. With a media folder named (docs/adr/0069), an asset not in
 * the file is not reported here: the caller looks for it in the folder
 * (`elsewhere`).
 */
function reportMissing(
  parts: FileParts,
  snapshot: DocumentSnapshot,
  has: (id: AssetId) => boolean,
  warnings: FileWarning[],
): void {
  for (const id of assetsInUse(snapshot)) {
    const described = Object.hasOwn(snapshot.assets, id);
    if (!described) {
      warnings.push({
        code: "asset-undescribed",
        message: `The document refers to the asset ${id} but does not describe it.`,
      });
    }
    if (!has(id) && parts.external === null) {
      warnings.push({
        code: "asset-missing",
        message: `The asset ${id} is not in the file.`,
      });
    }
  }
}

/** Verifies the assets in the file against their ids and reports what is missing. */
export async function readAssets(
  parts: FileParts,
  snapshot: DocumentSnapshot,
  warnings: FileWarning[],
): Promise<Map<AssetId, Uint8Array>> {
  const assets = new Map<AssetId, Uint8Array>();
  for (const id of damagedAssets(parts)) reportDamaged(warnings, id);
  for (const [name, data] of parts.entries) {
    if (!name.startsWith(ENTRY.assetsPrefix)) continue;
    const id = name.slice(ENTRY.assetsPrefix.length);
    if (!isAssetId(id)) continue;
    if ((await assetIdOf(data)) !== id) {
      reportDamaged(warnings, id);
      continue;
    }
    assets.set(id, data);
  }
  reportMissing(parts, snapshot, (id) => assets.has(id), warnings);
  return assets;
}

/**
 * With a media folder named (docs/adr/0069): the assets content in view
 * refers to that the file does not hold, which are to be found in the
 * folder. Empty for a file without a folder.
 */
export function elsewhere(
  parts: FileParts,
  snapshot: DocumentSnapshot,
  assets: ReadonlyMap<AssetId, unknown>,
): AssetId[] {
  if (parts.external === null) return [];
  return assetsInUse(snapshot).filter((id) => !assets.has(id));
}

/**
 * An asset in a file read from a source: where it is (a stored entry, as the
 * writer writes them), or its bytes (an entry another tool compressed, which
 * had to be inflated). Neither is checked against the id yet; the CRC-32 of a
 * located one is not checked either. Whoever copies it into the store checks
 * both, and treats an asset that fails as damaged (section 8.1).
 */
export type AssetInFile =
  | {
      readonly kind: "range";
      readonly offset: number;
      readonly size: number;
      readonly crc32: number;
    }
  | { readonly kind: "bytes"; readonly bytes: Uint8Array };

/** The assets of a file read from a source, by id, and reports what is missing. */
export function locateAssets(
  parts: FileParts,
  snapshot: DocumentSnapshot,
  warnings: FileWarning[],
): Map<AssetId, AssetInFile> {
  const assets = new Map<AssetId, AssetInFile>();
  for (const id of damagedAssets(parts)) reportDamaged(warnings, id);
  for (const [name, data] of parts.entries) {
    const id = name.slice(ENTRY.assetsPrefix.length);
    if (name.startsWith(ENTRY.assetsPrefix) && isAssetId(id))
      assets.set(id, { kind: "bytes", bytes: data });
  }
  for (const [name, at] of parts.located) {
    const id = name.slice(ENTRY.assetsPrefix.length);
    if (isAssetId(id)) assets.set(id, { kind: "range", ...at });
  }
  reportMissing(parts, snapshot, (id) => assets.has(id), warnings);
  return assets;
}

/**
 * Reads file bytes into the JSON form. Throws FileFormatError if the file cannot
 * be opened; never any other error for bad input. Content of document.json that
 * does not fit the format never makes the file unreadable: it is read as
 * defaults, left out or kept as unsupported values, and reported as a warning.
 */
export async function readGalatsaSnapshot(
  bytes: Uint8Array,
  options: ReadOptions = {},
): Promise<SnapshotReadResult> {
  const parts = readParts(bytes, options);
  if (!parts.snapshot)
    throw damaged(parts.documentProblem ?? "document.json is unusable");
  const warnings = [...parts.warnings];
  const assets = await readAssets(parts, parts.snapshot, warnings);
  return {
    snapshot: parts.snapshot,
    assets,
    previews: previewsFromEntries(parts.entries, parts.snapshot.assets),
    thumbnail: parts.thumbnail,
    formatVersion: parts.formatVersion,
    ydoc: parts.ydoc,
    migrated: parts.migrated,
    external: parts.external,
    elsewhere: elsewhere(parts, parts.snapshot, assets),
    warnings,
  };
}
