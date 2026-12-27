// SPDX-License-Identifier: GPL-3.0-or-later

// Drawing for exports (docs/adr/0031-export.md): pictures of regions of the
// document purged for sharing, never of the live document, by a renderer of
// their own over a snapshot (so an export sees one state of the document,
// however long it takes and whatever is edited meanwhile, and the canvas on
// screen keeps its renderer). A picture that fits in one canvas is drawn
// and encoded by the browser (`render`); a larger one is drawn in tiles and
// handed over in bands of rows from the top (`renderBands`), each tile small
// enough for every browser.

import {
  type AssetId,
  type DocumentSnapshot,
  type ElementId,
  type Size,
} from "@galatsa/core";
import { backgroundOf, type Label, type ViewHost } from "@galatsa/extension-api";
import {
  CancelledError,
  fitsInOnePiece,
  throwIfCancelled,
  type BandRenderer,
  type Cancellation,
  type PixelBand,
  type ProgramFonts,
  type RegionRenderer,
  type RegionRequest,
  type RenderLimits,
  type SvgRenderer,
} from "@galatsa/extension-api/editing";
import type { MessageValues } from "@galatsa/i18n";
import {
  CanvasRenderer,
  sceneFromSnapshot,
  type ImageSource,
  type AssetBytesSource,
  type SceneAssets,
  type SceneSource,
} from "@galatsa/renderer";

/**
 * The most pixels one canvas is asked to hold: 8192 × 8192, the smallest
 * canvas area any of the three engines allows (WebKit on iOS; Chromium and
 * WebKit elsewhere allow 2^28, Firefox 2^30 by its preference). A larger
 * picture is drawn in bands.
 */
export const ONE_PIECE_PIXELS = 8192 * 8192;

/**
 * The largest side of an exported picture: 65535, the largest side a canvas
 * may have in Chromium and Firefox, and the largest a JPEG can record (its
 * sizes are 16-bit numbers), so that every picture format has the same limit.
 */
export const EXPORT_MAX_SIDE = 65535;

/**
 * The most pixels of one tile of a picture drawn in bands: 4096 × 4096, a
 * quarter of `ONE_PIECE_PIXELS`. It is not the browsers' limit but memory: a
 * tile is 64 MiB of canvas and as much again when its pixels are read, and
 * the band it goes into is at most as large.
 */
export const TILE_PIXELS = 4096 * 4096;

/**
 * The widest tile: 16384, the side of the largest square canvas of WebKit
 * outside iOS. A band wider than it is drawn in several tiles side by side.
 */
export const TILE_SIDE = 16384;

/** The limits the export renderer offers exporters. */
export const EXPORT_LIMITS: RenderLimits = {
  maxSide: EXPORT_MAX_SIDE,
  maxPixels: ONE_PIECE_PIXELS,
};

/** One tile of a band: where it is in the picture, in pixels. */
export interface TilePlan {
  readonly x: number;
  readonly width: number;
}

/** One band of a picture, top down, and its tiles, left to right. */
export interface BandPlan {
  readonly y: number;
  readonly height: number;
  readonly tiles: readonly TilePlan[];
}

/**
 * How a picture is cut into bands and tiles: bands of whole rows, as many
 * rows as `tilePixels` allows over the whole width (at least one), each cut
 * into tiles at most `tileSide` wide. Every tile then has at most
 * `tilePixels` pixels, except where a single row is wider than that.
 */
export function planBands(
  width: number,
  height: number,
  tilePixels = TILE_PIXELS,
  tileSide = TILE_SIDE,
): BandPlan[] {
  const across = Math.max(1, Math.ceil(width / tileSide));
  const tileWidth = Math.ceil(width / across);
  const rows = Math.max(1, Math.min(height, Math.floor(tilePixels / width)));
  const bands: BandPlan[] = [];
  for (let y = 0; y < height; y += rows) {
    const tiles: TilePlan[] = [];
    for (let x = 0; x < width; x += tileWidth)
      tiles.push({ x, width: Math.min(tileWidth, width - x) });
    bands.push({ y, height: Math.min(rows, height - y), tiles });
  }
  return bands;
}

/**
 * The fewest pixels a tile's canvas has: 256 × 256. WebKit smooths edges
 * differently on a small canvas than on a large one (WebKitGTK 2.54.3 under
 * Xvfb: a canvas of 12800 pixels or less drew a horizontal edge at a third
 * of a pixel 13 levels darker than one of 20000 or more), so a tile smaller
 * than this is drawn as a larger piece of the picture around it and cut
 * out. Five times the largest small canvas seen drawn differently.
 */
export const MIN_TILE_PIXELS = 256 * 256;

/** Where a tile is drawn: a part of the picture that holds it, and where it is in that part. */
export interface TileCanvas {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** The tile's place in the part drawn. */
  readonly dx: number;
  readonly dy: number;
}

/**
 * The part of a picture of `width` × `height` drawn for a tile: the tile
 * itself, or, when it has fewer than `min` pixels, the tile grown down and
 * up, then right and left, within the picture, until it has.
 */
export function tileCanvas(
  tile: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  width: number,
  height: number,
  min = MIN_TILE_PIXELS,
): TileCanvas {
  let h = tile.height;
  let w = tile.width;
  if (w * h < min) h = Math.min(height, Math.max(h, Math.ceil(min / w)));
  if (w * h < min) w = Math.min(width, Math.max(w, Math.ceil(min / h)));
  const y = Math.min(tile.y, height - h);
  const x = Math.min(tile.x, width - w);
  return { x, y, width: w, height: h, dx: tile.x - x, dy: tile.y - y };
}

/**
 * Lets the page do its other work (draw the progress, take a click on
 * Cancel) before the next step of a long export: a task of its own, not a
 * microtask, which would run before the page gets a turn.
 */
export function yieldToPage(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** The document, with some elements and everything inside them read as gone. */
class HidingScene implements SceneSource {
  readonly #base: SceneSource;
  hidden: ReadonlySet<ElementId> = new Set();

  constructor(base: SceneSource) {
    this.#base = base;
  }

  children(parent: ElementId | null) {
    return this.#base.children(parent);
  }
  parentOf(id: ElementId) {
    return this.#base.parentOf(id);
  }
  isGone(id: ElementId) {
    return this.hidden.has(id) || this.#base.isGone(id);
  }
  isContainer(id: ElementId | null) {
    return this.#base.isContainer(id);
  }
  localPosition(id: ElementId) {
    return this.#base.localPosition(id);
  }
  offset(from: ElementId | null, to: ElementId | null) {
    return this.#base.offset(from, to);
  }
  element(id: ElementId) {
    return this.#base.element(id);
  }
  setting(key: string) {
    return this.#base.setting?.(key);
  }

  /**
   * The hidden elements with everything inside them: hiding a container
   * hides what the user sees inside it; one that is gone hides nothing.
   */
  expand(hidden: ReadonlySet<ElementId>): ReadonlySet<ElementId> {
    const base = this.#base;
    const all = new Set<ElementId>();
    const add = (id: ElementId): void => {
      if (all.has(id)) return;
      all.add(id);
      if (base.isContainer(id)) for (const child of base.children(id)) add(child);
    };
    for (const id of hidden)
      if (base.element(id) !== undefined && !base.isGone(id)) add(id);
    return all;
  }
}

/** Natural pixel sizes from a snapshot's asset descriptions. */
export function snapshotAssets(snapshot: Pick<DocumentSnapshot, "assets">): SceneAssets {
  return {
    imageSize(asset): Size | undefined {
      const info = Object.hasOwn(snapshot.assets, asset)
        ? snapshot.assets[asset as AssetId]
        : undefined;
      const { width, height } = info ?? {};
      return typeof width === "number" &&
        typeof height === "number" &&
        width > 0 &&
        height > 0
        ? { w: width, h: height }
        : undefined;
    },
  };
}

/** What the export renderer needs. */
export interface ExportRenderOptions {
  /** The document purged for sharing. */
  readonly snapshot: DocumentSnapshot;
  readonly host: ViewHost;
  readonly images?: ImageSource;
  /** The bytes of the presentation's own fonts (docs/adr/0058-own-fonts.md). */
  readonly assetBytes?: AssetBytesSource;
  readonly t: (label: Label, values?: MessageValues) => string;
  readonly cancellation: Cancellation;
  /** The program's fonts, embedded in an SVG for the text it has (docs/adr/0045). */
  readonly fonts?: ProgramFonts;
  /** For tests: smaller tiles. */
  readonly tilePixels?: number;
  readonly tileSide?: number;
  readonly minTilePixels?: number;
  /** For tests: another limit for one piece. */
  readonly limits?: RenderLimits;
}

/** The drawing an export context offers, and how to let it go. */
export interface ExportRender {
  readonly render: RegionRenderer;
  readonly renderBands: BandRenderer;
  readonly limits: RenderLimits;
  readonly renderSvg: SvgRenderer;
  dispose(): void;
}

/**
 * The `@font-face` rules for the program's fonts that text in an SVG is in
 * (docs/adr/0045-export-to-svg.md): every file of each family named, as a
 * data URL, so the SVG shows the same letters wherever it is opened.
 */
export async function svgFontFaces(
  families: Iterable<string>,
  fonts: ProgramFonts | undefined,
): Promise<string> {
  if (fonts === undefined) return "";
  const named = [...families].join(",");
  const rules: string[] = [];
  for (const file of await fonts.files()) {
    if (!named.includes(file.family)) continue;
    const bytes = await file.bytes();
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const range =
      file.unicodeRange !== undefined ? `unicode-range:${file.unicodeRange};` : "";
    rules.push(
      `@font-face{font-family:"${file.family}";font-weight:${file.weight};font-style:${file.style};${range}src:url(data:${file.mediaType};base64,${btoa(binary)});}`,
    );
  }
  return rules.join("");
}

/**
 * The `@font-face` rules for the presentation's own fonts that text in an
 * SVG is in (docs/adr/0058-own-fonts.md): each face's file as it is, as a
 * data URL, under the family the renderer named it by.
 */
export function documentFontFaces(
  families: Iterable<string>,
  files: (family: string) => readonly {
    readonly weight: string;
    readonly style: string;
    readonly bytes: Uint8Array;
  }[],
): string {
  const rules: string[] = [];
  // Each as CSS lists it: the font's own family first, then the fallbacks.
  const first = new Set(
    [...families].map((list) =>
      (list.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, ""),
    ),
  );
  for (const family of first) {
    for (const file of files(family)) {
      let binary = "";
      for (let i = 0; i < file.bytes.length; i += 0x8000)
        binary += String.fromCharCode(...file.bytes.subarray(i, i + 0x8000));
      rules.push(
        `@font-face{font-family:"${family}";font-weight:${file.weight};font-style:${file.style};src:url(data:font/sfnt;base64,${btoa(binary)});}`,
      );
    }
  }
  return rules.join("");
}

function checkSize(width: number, height: number, limits: RenderLimits): void {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > limits.maxSide ||
    height > limits.maxSide
  )
    throw new RangeError(
      `A picture of ${width} × ${height} pixels is not one this program draws (at most ${limits.maxSide} on each side)`,
    );
}

/**
 * Drawing over a purged snapshot, for one export. The renderer is made when
 * first asked for and let go with `dispose`.
 */
export function exportRender(options: ExportRenderOptions): ExportRender {
  const limits = options.limits ?? EXPORT_LIMITS;
  let renderer: CanvasRenderer | null = null;
  let scene: HidingScene | null = null;
  let disposed = false;

  const prepared = (hidden: ReadonlySet<ElementId> | undefined): CanvasRenderer => {
    if (disposed) throw new CancelledError();
    if (renderer === null || scene === null) {
      scene = new HidingScene(sceneFromSnapshot(options.snapshot));
      renderer = new CanvasRenderer({
        host: options.host,
        ...(options.images ? { images: options.images } : {}),
        ...(options.assetBytes ? { assetBytes: options.assetBytes } : {}),
        assets: snapshotAssets(options.snapshot),
        t: options.t,
        // As on the canvas: white where the document sets no background.
        background: backgroundOf(options.snapshot.settings) ?? "#ffffff",
      });
      renderer.setScene(scene);
    }
    const next = scene.expand(hidden ?? new Set());
    const now = scene.hidden;
    const changed: ElementId[] = [];
    for (const id of next) if (!now.has(id)) changed.push(id);
    for (const id of now) if (!next.has(id)) changed.push(id);
    scene.hidden = next;
    if (changed.length > 0) renderer.applyChanges(changed);
    return renderer;
  };

  const region = (request: RegionRequest) => ({
    space: request.space,
    rect: request.rect,
    ...(request.pickedOut === true ? { pickedOut: true } : {}),
  });

  const render: RegionRenderer = async (request, image) => {
    throwIfCancelled(options.cancellation);
    checkSize(image.width, image.height, limits);
    if (!fitsInOnePiece(limits, image))
      throw new RangeError(
        `A picture of ${image.width} × ${image.height} pixels does not fit in one piece; draw it in bands`,
      );
    const bytes = await prepared(request.hidden).renderRegion(region(request), {
      width: image.width,
      height: image.height,
      mediaType: image.mediaType,
      ...(image.transparent === true ? { transparent: true } : {}),
      ...(image.quality !== undefined ? { quality: image.quality } : {}),
    });
    throwIfCancelled(options.cancellation);
    return bytes;
  };

  const renderBands: BandRenderer = async (request, image, band) => {
    throwIfCancelled(options.cancellation);
    const { width, height } = image;
    checkSize(width, height, limits);
    const drawer = prepared(request.hidden);
    const plans = planBands(width, height, options.tilePixels, options.tileSide);
    let data: Uint8ClampedArray | null = null;
    for (const plan of plans) {
      throwIfCancelled(options.cancellation);
      const size = width * plan.height * 4;
      if (data === null || data.length !== size) data = new Uint8ClampedArray(size);
      for (const tile of plan.tiles) {
        // The page draws and takes clicks (Cancel) between tiles.
        await yieldToPage();
        throwIfCancelled(options.cancellation);
        const part = tileCanvas(
          { x: tile.x, y: plan.y, width: tile.width, height: plan.height },
          width,
          height,
          options.minTilePixels,
        );
        const pixels = await drawer.renderTile(
          region(request),
          { width, height },
          { x: part.x, y: part.y, width: part.width, height: part.height },
          { transparent: image.transparent === true },
        );
        if (
          plan.tiles.length === 1 &&
          part.width === width &&
          part.dy === 0 &&
          part.height === plan.height
        )
          data.set(pixels);
        else
          for (let row = 0; row < plan.height; row++) {
            const from = ((part.dy + row) * part.width + part.dx) * 4;
            data.set(
              pixels.subarray(from, from + tile.width * 4),
              (row * width + tile.x) * 4,
            );
          }
      }
      throwIfCancelled(options.cancellation);
      const out: PixelBand = { y: plan.y, width, height: plan.height, data };
      await band(out);
    }
  };

  const renderSvg: SvgRenderer = async (request, picture) => {
    throwIfCancelled(options.cancellation);
    checkSize(picture.width, picture.height, limits);
    const svg = await prepared(request.hidden).renderRegionSvg(region(request), picture, {
      transparent: picture.transparent === true,
    });
    throwIfCancelled(options.cancellation);
    const drawn = prepared(request.hidden);
    const fontFaces =
      (await svgFontFaces(svg.families, options.fonts)) +
      documentFontFaces(svg.families, (family) => drawn.documentFontFiles(family));
    throwIfCancelled(options.cancellation);
    return svg.finish({ fontFaces });
  };

  return {
    render,
    renderBands,
    limits,
    renderSvg,
    dispose() {
      disposed = true;
      renderer?.dispose();
      renderer = null;
      scene = null;
    },
  };
}
