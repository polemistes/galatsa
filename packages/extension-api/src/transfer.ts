// SPDX-License-Identifier: GPL-3.0-or-later

// Import and export: turning other file formats into document content, and
// documents into other formats. See docs/adr/0005-extension-interface.md,
// section 6.

import type {
  AssetId,
  AssetInfo,
  DocumentSnapshot,
  ElementId,
  Fragment,
  Json,
  Point,
  Rect,
  RouteEntryId,
  RouteId,
  StopId,
} from "@galatsa/core";
import type { MessageValues } from "@galatsa/i18n";
import type { Control } from "./fields.ts";
import type { ContributionId, IconRef, Label } from "./ids.ts";

declare global {
  /**
   * The part of the File API's Blob (https://w3c.github.io/FileAPI/#blob-section)
   * the interface uses. Browsers and Node.js both have Blob; this package
   * names no environment, so it declares the part it needs, which merges with
   * the environment's own declaration where there is one.
   */
  interface Blob {
    readonly size: number;
    readonly type: string;
    arrayBuffer(): Promise<ArrayBuffer>;
    slice(start?: number, end?: number, contentType?: string): Blob;
  }
}

/** A kind of file, for file pickers, drag and drop and "save as". */
export interface FileType {
  readonly label: Label;
  /** IANA media types, for example "image/png". */
  readonly mediaTypes: readonly string[];
  /** File name extensions, lower case, without the dot. */
  readonly extensions: readonly string[];
}

/**
 * Lets the user stop a long import or export. Hosts adapt their own signal (an
 * AbortSignal in browsers and Node) to this.
 */
export interface Cancellation {
  readonly cancelled: boolean;
  /** Calls `listener` once when cancelled. Returns a function that removes it. */
  onCancel(listener: () => void): () => void;
}

/** Thrown by importers and exporters that stop because they were cancelled. */
export class CancelledError extends Error {
  constructor() {
    super("Cancelled");
    this.name = "CancelledError";
  }
}

/** Throws CancelledError if the work was cancelled. Call it between steps. */
export function throwIfCancelled(cancellation: Cancellation): void {
  if (cancellation.cancelled) throw new CancelledError();
}

/**
 * Something for the user to know about a finished import or export: what was
 * left out, approximated or could not be read.
 */
export interface Notice {
  readonly message: Label;
  readonly values?: MessageValues;
}

/** Shared by imports and exports. */
export interface TransferContext {
  readonly cancellation: Cancellation;
  /**
   * Reports progress: a fraction from 0 to 1, or undefined when the amount of
   * work is unknown. Cheap enough to call often.
   */
  progress(fraction: number | undefined): void;
}

/**
 * Where assets live while the program runs (the open file's assets, the
 * app's cache). The host provides it.
 *
 * Since 2.0 an asset goes in and comes out as a `Blob`, a handle to its
 * content that the host may keep on disk (docs/adr/0006-storage.md, section
 * 4.4): a video of a gigabyte is never read whole into memory to be stored,
 * and is read only by whoever must decode it, when it must. An importer with
 * bytes it made itself (an image inside a PDF) gives `new Blob([bytes])`.
 */
export interface AssetStore {
  /**
   * Stores the content and returns its asset id (the SHA-256 of the bytes)
   * and a description. Storing the same content twice gives the same id. The
   * Blob may be let go of afterwards; the host keeps its own copy.
   */
  put(
    content: Blob,
    facts: Omit<AssetInfo, "byteLength" | "external">,
  ): Promise<{
    readonly id: AssetId;
    readonly info: AssetInfo;
    /**
     * Since 1.39. For a video or a sound, where the host could try: whether
     * this machine plays it (docs/adr/0064-video-and-sound.md). The host
     * also makes a video's still picture then, and gives its picture size in
     * `info` where `facts` had none.
     */
    readonly media?: { readonly playable: boolean };
  }>;
  /**
   * A handle to an asset's content, or undefined if it is missing (since
   * 2.0 a Blob; its media type may be empty). Read it (`arrayBuffer()`, or a
   * part with `slice`) only where the content must be decoded.
   */
  get(id: AssetId): Promise<Blob | undefined>;
}

/**
 * A file to import. An importer reads it whole or as a stream, whichever
 * suits it, or hands it on unread (`blob()`, since 2.0).
 */
export interface ImportSource {
  readonly name: string;
  /** As the platform reports it; may be missing or wrong, so importers may sniff. */
  readonly mediaType: string | undefined;
  /** In bytes, if known. */
  readonly size: number | undefined;
  /**
   * The whole file in one buffer. Rejects with a RangeError when there is no
   * memory for it (a very large file); the host then tells the user.
   */
  bytes(): Promise<Uint8Array>;
  chunks(): AsyncIterable<Uint8Array>;
  /**
   * Since 2.0. The file as a Blob, read by no one yet: an importer that only
   * stores the file (a video) gives this to `AssetStore.put`, and reads the
   * parts it needs with `slice`.
   */
  blob(): Blob;
}

export interface ImportContext extends TransferContext {
  /** Where to put the bytes of images, video and fonts found in the file. */
  readonly assets: AssetStore;
  /**
   * The part of the canvas the user sees, in root space, when the import
   * started (since 1.5), so an importer can size what it makes to the view
   * (an image no larger than half of it, say). Absent without a view.
   */
  readonly view?: Rect;
  /**
   * Since 1.27. The camera's zoom when the import started (CSS pixels per
   * world unit), so text comes in at a size that reads in the view. Absent
   * without a view.
   */
  readonly zoom?: number;
  /**
   * Since 2.12. Where the user dropped or pasted the file, in root space, for an
   * importer whose file belongs on what is there (a file of borders on a map,
   * docs/adr/0086-importing-map-files.md). Absent where they did not point: a file
   * picked from a menu.
   */
  readonly at?: Point;
}

/**
 * What an import produced: content to paste, never writes to a document. The
 * editor pastes the fragment with one command (one undo step), where the user
 * dropped the file or in the middle of the view. The asset bytes are in the
 * store already; the fragment holds their descriptions.
 */
export interface ImportResult {
  readonly fragment: Fragment;
  readonly notices: readonly Notice[];
  /**
   * Since 1.34. What the import adds to the document that is not content to
   * paste (a font, docs/adr/0058-own-fonts.md). After the fragments are
   * pasted, the editor runs each command named here once, as one undo step,
   * with `{ items }`: the `item` of every addition for it, in the order the
   * files came. A result may have additions and an empty fragment.
   */
  readonly additions?: readonly ImportAddition[];
}

/** Since 1.34. One thing an import adds by a command (`ImportResult.additions`). */
export interface ImportAddition {
  readonly command: ContributionId;
  readonly item: Json;
}

/** Since 1.34. What a command an import adds by gets (`ImportResult.additions`). */
export interface ImportAdditionArgs {
  readonly items: readonly Json[];
}

/**
 * Since 1.27. What a paste from another program brings: its plain text and
 * its HTML, each null where the clipboard has none. The HTML is foreign
 * content: read it as text, never hand it to the page.
 */
export interface PastedContent {
  readonly text: string | null;
  readonly html: string | null;
}

export interface ImporterDefinition {
  /** Importer name; the importer id is "<extension id>/<name>". */
  readonly name: string;
  readonly label: Label;
  readonly icon?: IconRef;
  readonly fileTypes: readonly FileType[];
  /** Offered in quick mode too. Every importer is offered in advanced mode. */
  readonly quick?: boolean;
  /**
   * Recognises the file from its first bytes (at most 4096), when the name and
   * media type do not decide.
   */
  sniff?(head: Uint8Array): boolean;
  /** Reads the file. Rejects with CancelledError when cancelled. */
  read(source: ImportSource, context: ImportContext): Promise<ImportResult>;
  /**
   * Since 1.27. Reads what another program put on the clipboard, pasted on
   * the canvas: a result where the importer takes it (a table copied in a
   * spreadsheet), null where it does not. The editor asks the importers in
   * activation order, before it imports files on the clipboard, and pastes
   * the first result as an import's.
   */
  readPaste?(paste: PastedContent, context: ImportContext): ImportResult | null;
}

// ---------------------------------------------------------------------------
// Export (section 6.2; the editor's side is docs/adr/0031-export.md)
// ---------------------------------------------------------------------------

/**
 * What an export covers (since 1.19). The editor's export dialog offers the
 * kinds an exporter lists in `scopes` that the document has, and the
 * exporter gets the one the user chose.
 *
 * - "stop": one slide, as a path plays it: the step at `position` (0 is the
 *   first) of `route`'s steps (`routeSteps`), which is the visit `entry` to
 *   the slide `stop`. What the path hides there follows from the position
 *   (`hiddenAt`).
 * - "route": every slide of a path, in playing order.
 * - "selection": the selected elements.
 * - "canvas": everything on the canvas.
 */
export type ExportScope =
  | {
      readonly kind: "stop";
      readonly route: RouteId;
      readonly position: number;
      readonly entry: RouteEntryId;
      readonly stop: StopId;
    }
  | { readonly kind: "route"; readonly route: RouteId }
  | { readonly kind: "selection"; readonly elements: readonly ElementId[] }
  | { readonly kind: "canvas" };

export type ExportScopeKind = ExportScope["kind"];

/** Every scope kind, in the order the export dialog lists them. */
export const EXPORT_SCOPE_KINDS: readonly ExportScopeKind[] = [
  "stop",
  "route",
  "selection",
  "canvas",
];

/** The controls an export option can have: those that need nothing of the document. */
export type ExportControl = Extract<
  Control,
  { readonly kind: "number" | "select" | "toggle" | "text" }
>;

/**
 * A choice of the exporter's own that the export dialog shows (since 1.19):
 * a size in pixels, a background left out. The value goes to the exporter in
 * `ExportInput.options`, under `key`.
 */
export interface ExportOption {
  /** Unique within the exporter. */
  readonly key: string;
  readonly label: Label;
  /** Offered in quick mode too; in quick mode an option that is not keeps its default. */
  readonly quick?: boolean;
  readonly control: ExportControl;
  /**
   * The value before the user chooses: a number for a number, a boolean for
   * a toggle, a string for a text, one of the options' values for a select.
   */
  readonly default: Json;
  /** Whether the option applies to a scope; without it, to every scope. */
  applies?(scope: ExportScopeKind): boolean;
}

/** The options' values, by key: every option of the exporter has one. */
export type ExportOptionValues = { readonly [key: string]: Json };

/**
 * What an exporter gets. The document is always purged for sharing (removed
 * content, revisions and delete marks gone; docs/adr/0001, section 5.8), and
 * the asset reader serves only assets the purged document refers to, so
 * nothing deleted can leave the program through an export. Exporters never see
 * the live document. Since 1.19 `scope` and `options` replace `route` and
 * `selection`.
 */
export interface ExportInput {
  readonly snapshot: DocumentSnapshot;
  readonly scope: ExportScope;
  /**
   * The options' values as the user chose them. The editor gives each option
   * a value of its control's kind within its limits, but an exporter reads
   * them as any input it did not make: a value that does not fit is read as
   * its default.
   */
  readonly options: ExportOptionValues;
  readonly assets: ExportAssets;
  /**
   * The name the user chose for the export, without the file type's
   * extension (since 1.21), for an exporter of several files to name them
   * after. The host gives it; absent in an older host.
   */
  readonly name?: string;
}

/**
 * A stored reduced version of an image asset (since 1.22; docs/adr/0012):
 * its size in pixels and its encoding.
 */
export interface AssetVersion {
  readonly width: number;
  readonly height: number;
  readonly mediaType: string;
}

/**
 * The asset bytes an exporter may read: only those of assets the purged
 * document refers to.
 */
export interface ExportAssets {
  /**
   * A handle to the asset's own content (the original; since 2.0 a Blob,
   * whose media type may be empty).
   */
  get(id: AssetId): Promise<Blob | undefined>;
  /**
   * The stored reduced versions of an image, smallest first, without the
   * original (since 1.22). Absent where the host keeps none; empty for an
   * asset without them.
   */
  versions?(id: AssetId): Promise<readonly AssetVersion[]>;
  /** The bytes of one of `versions` (since 1.22). */
  version?(id: AssetId, version: AssetVersion): Promise<Uint8Array | undefined>;
  /**
   * A smaller copy of an image for sharing, at a level of
   * `IMAGE_QUALITY_LEVELS` (since 1.23): scaled down to the level's longest
   * side and encoded again. Undefined where the original is as small (an SVG,
   * a GIF, an image already smaller), and where the host cannot make one:
   * the exporter then uses the original. `info` is the asset's description
   * in the snapshot (its media type and natural size).
   */
  reduced?(
    id: AssetId,
    info: { readonly mediaType: string; readonly width: number; readonly height: number },
    level: ReducedQuality,
  ): Promise<ReducedImage | undefined>;
}

/** How much of the images' detail an export for sharing keeps (since 1.23). */
export type ImageQuality = "full" | "optimized" | "small";

/** The levels that make images smaller. */
export type ReducedQuality = Exclude<ImageQuality, "full">;

/**
 * What each level keeps (docs/adr/0037-file-size.md): the longest side of an
 * image, and the encoder's quality. "optimized": 2560 pixels, enough for a
 * 2560 x 1440 screen with the image filling it; "small": 1280, enough for an
 * image filling a laptop's screen, sharp at half of a full-HD one.
 */
export const IMAGE_QUALITY_LEVELS: Readonly<
  Record<ReducedQuality, { readonly longSide: number; readonly quality: number }>
> = {
  optimized: { longSide: 2560, quality: 0.85 },
  small: { longSide: 1280, quality: 0.75 },
};

/** A smaller copy of an image (`ExportAssets.reduced`). */
export interface ReducedImage {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  readonly width: number;
  readonly height: number;
}

/**
 * One file of the fonts the program ships (since 1.22), as a page's
 * `@font-face` rule describes it: an exporter that puts fonts in what it
 * writes takes the files it needs.
 */
export interface FontFile {
  /** The family, as the renderer names it ("Noto Sans"). */
  readonly family: string;
  /** As CSS's font-weight ("400", "700"). */
  readonly weight: string;
  /** "normal" or "italic". */
  readonly style: string;
  /** The characters the file has, as CSS's unicode-range; absent for all. */
  readonly unicodeRange?: string;
  /** The file's media type ("font/woff2"). */
  readonly mediaType: string;
  /** Reads the file. */
  bytes(): Promise<Uint8Array>;
}

/** The fonts the program ships (since 1.22). */
export interface ProgramFonts {
  /** Every file of the bundled fonts. */
  files(): Promise<readonly FontFile[]>;
}

/**
 * Where an exporter writes: once for a whole file, many times for a stream.
 * The host keeps what is written until the exporter's promise settles, and
 * only then lets it reach a file, so an export that fails or is cancelled
 * writes nothing anywhere. A chunk may be kept as it is: an exporter must not
 * change it after writing it.
 */
export interface ExportOutput {
  write(chunk: Uint8Array): Promise<void>;
  /**
   * Writes a Blob as the next chunk (since 2.1): an asset's handle from
   * `ExportAssets`, or a part of one, which the host passes on to the file
   * without reading it into memory
   * (docs/adr/0067-saving-and-opening-in-pieces.md). Where it is missing,
   * an exporter writes the Blob's bytes a piece at a time.
   */
  writeBlob?(blob: Blob): Promise<void>;
  /**
   * Starts the next file of an export that may be several files (since
   * 1.21): there only for an exporter whose `output` is "files", and then
   * the only way to write (`write` itself refuses). `name` is the file's
   * name with its extension, without a folder, unique within the export.
   * The host saves one file as that file, and several in a folder where the
   * browser can make one, else in one ZIP file; as for one file, nothing
   * reaches a file unless the exporter resolves.
   */
  file?(name: string): ExportOutput;
}

/** A region of the document to draw (`hidden` since 1.19). */
export interface RegionRequest {
  /** The container whose local space `rect` is in; null for the root. */
  readonly space: ElementId | null;
  readonly rect: Rect;
  /** Elements left out, with everything inside them: what a slide hides (`hiddenAt`). */
  readonly hidden?: ReadonlySet<ElementId>;
  /**
   * Since 2.9. The region is not what a camera shows, but what is round some
   * elements that were picked out: what keeps its size on the screen is then
   * drawn as large as it gets (`ElementBox.viewHeight`). Default false.
   */
  readonly pickedOut?: boolean;
}

/** The picture a region is drawn into. */
export interface RegionPicture {
  /** In pixels, whole numbers. The region is fitted inside and centred. */
  readonly width: number;
  readonly height: number;
  /**
   * Leaves out the canvas's background, so that what nothing covers stays
   * transparent (since 1.19). Default false: the document's background.
   */
  readonly transparent?: boolean;
}

/**
 * Draws a region of the document into an encoded image, through the renderer
 * and the element types, for exports made of pictures (PDF, a series of
 * images). The region is a rectangle in the space of a container (null for the
 * root), like a slide's view. The picture must fit in one piece
 * (`fitsInOnePiece` with `ExportContext.limits`; a RangeError otherwise); a
 * larger one is drawn with `renderBands`.
 */
export type RegionRenderer = (
  region: RegionRequest,
  image: RegionPicture & {
    readonly mediaType: "image/png" | "image/jpeg" | "image/webp";
    /**
     * For JPEG and WebP: from 0 to 1, as the browser's encoder takes it
     * (since 1.21); the browser's default where it is missing. A JPEG is
     * drawn over white, since it has no transparency.
     */
    readonly quality?: number;
  },
) => Promise<Uint8Array>;

/**
 * A horizontal band of a picture (since 1.19): `height` rows of `width`
 * pixels from row `y`, as RGBA bytes, four per pixel, not premultiplied, row
 * after row (the layout of the platform's ImageData).
 */
export interface PixelBand {
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/**
 * Draws a region into a picture of any size up to `limits.maxSide` on each
 * side, handed over as bands from the top down (since 1.19). The host
 * draws it in tiles that each fit the browser's canvas, so a poster larger
 * than any canvas can be made; the exporter encodes the bands as they come
 * (a PNG stream) and never holds the whole picture. The next band is drawn
 * when `band` has settled; a band's data is the host's again after that.
 * Rejects with CancelledError when the export is cancelled. Progress is the
 * exporter's to report.
 */
export type BandRenderer = (
  region: RegionRequest,
  image: RegionPicture,
  band: (band: PixelBand) => Promise<void>,
) => Promise<void>;

/** How large a picture the host draws (since 1.19). */
export interface RenderLimits {
  /** The largest side `render` and `renderBands` draw, in pixels. */
  readonly maxSide: number;
  /** The most pixels (width times height) `render` draws in one piece. */
  readonly maxPixels: number;
}

/** True if `render` draws a picture of this size in one piece. */
export function fitsInOnePiece(
  limits: RenderLimits,
  size: { readonly width: number; readonly height: number },
): boolean {
  return (
    size.width <= limits.maxSide &&
    size.height <= limits.maxSide &&
    size.width * size.height <= limits.maxPixels
  );
}

/**
 * Draws a region as an SVG file (since 1.24): the region's elements as
 * vectors, text as text with the program's fonts it uses embedded, image
 * files embedded as PNG, fitted into a picture of `width` × `height` as
 * `render` fits it. Returns the file's text. Rejects with CancelledError
 * when the export is cancelled.
 */
export type SvgRenderer = (
  region: RegionRequest,
  picture: {
    readonly width: number;
    readonly height: number;
    /** No background: what has none is transparent. */
    readonly transparent?: boolean;
  },
) => Promise<string>;

export interface ExportContext extends TransferContext {
  /** Present where a renderer is available (not in a headless build). */
  readonly render?: RegionRenderer;
  /** Present with `render` (since 1.19). */
  readonly renderBands?: BandRenderer;
  /** Present with `render` (since 1.19). */
  readonly limits?: RenderLimits;
  /** The program's font files, where the host can read them (since 1.22). */
  readonly fonts?: ProgramFonts;
  /** Present with `render` where the host can draw vectors (since 1.24). */
  readonly renderSvg?: SvgRenderer;
}

export interface ExporterDefinition {
  /** Exporter name; the exporter id is "<extension id>/<name>". */
  readonly name: string;
  /** Its name in the export menu and the dialog. */
  readonly label: Label;
  /** A longer text, which the command search searches too (since 1.19). */
  readonly description?: Label;
  readonly icon?: IconRef;
  readonly fileType: FileType;
  /** Offered in quick mode too. Every exporter is offered in advanced mode. */
  readonly quick?: boolean;
  /**
   * What it can export, at least one (since 1.19). The dialog chooses the
   * first the document has.
   */
  readonly scopes: readonly ExportScopeKind[];
  /** Choices of its own that the dialog shows, in this order (since 1.19). */
  readonly options?: readonly ExportOption[];
  /**
   * "files": an export may be several files, each written through
   * `ExportOutput.file` (since 1.21). Default "file": one file, written
   * through `ExportOutput.write`. `fileType` is then the type of each file.
   */
  readonly output?: "file" | "files";
  /**
   * The finished file's size is shown before it is saved (since 1.22): the
   * host waits for the user to choose Save instead of saving at once. For
   * files whose size the user cannot guess (a presentation with its images).
   */
  readonly sizeBeforeSave?: boolean;
  /**
   * Writes the export. Rejects with CancelledError when cancelled. Nothing it
   * wrote reaches a file unless it resolves.
   */
  write(
    input: ExportInput,
    output: ExportOutput,
    context: ExportContext,
  ): Promise<{
    readonly notices: readonly Notice[];
  }>;
}
