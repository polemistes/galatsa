// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The renderer: draws the resolved document through the camera on a Canvas 2D,
// and answers where things are on screen. See docs/adr/0004 for the requirements
// and the interface.

import {
  type CameraView,
  type ElementId,
  type Link,
  type Point,
  type Rect,
} from "@galatsa/core";
import {
  type AssetDecoder,
  type DecodedAsset,
  frameShape,
  frameStroke,
  insideFrameShape,
  readFrameLook,
  fontIdOf,
  readDocumentFont,
  dashStyle,
  readPalette,
  resolveColor,
  resolveFill,
  type DocumentSettings,
  type DrawContext,
  type ElementBox,
  type Fill,
  type Label,
  type TextContent,
  type TextStyle,
  type ViewHost,
} from "@galatsa/extension-api";
import type { MessageValues } from "@galatsa/i18n";
import { CanvasState, type Canvas2D } from "./canvas.ts";
import { SvgCanvas } from "./svg-canvas.ts";
import {
  CanvasDrawContext,
  detailFor,
  partOwner,
  type FrameCounters,
  type LinkArea,
} from "./draw-context.ts";
import {
  DecodedCache,
  type AssetBytesSource,
  type DecodedCacheOptions,
} from "./decoded.ts";
import { ImageCache, type ImageCacheOptions, type ImageSource } from "./images.ts";
import type { MediaFrames } from "./media.ts";
import { OutlinePictures } from "./outlines.ts";
import { paintScreen } from "./paint.ts";
import { RecordedPath, paintPath } from "./path.ts";
import type { SceneAssets, SceneSource } from "./scene.ts";
import { SceneTree, type Container, type SceneNode } from "./scene-tree.ts";
import {
  bundledFaces,
  cssFamily,
  documentFontWaiter,
  fontStringFamily,
  NO_WAIT,
  type FontWaiter,
} from "./fonts.ts";
import {
  pageFontFaces,
  type DocumentFontFaces,
  type DocumentFontState,
} from "./document-fonts.ts";
import {
  canvasMeasurer,
  DEFAULT_FAMILIES,
  estimateMeasurer,
  LayoutCache,
  layoutText,
  REFERENCE_SIZE,
  type FontFamilies,
  type TextMeasurer,
} from "./text.ts";
import { storeLayout, StoredLayouts, type StoredLayout } from "./stored-layout.ts";
import { DomTextEngine } from "./text-dom.ts";
import type {
  PlacedTextEditSession,
  TextEditFactory,
  TextEditOptions,
  TextEditSession,
} from "./text-edit.ts";
import {
  apply,
  elementMatrix,
  intersection,
  invert,
  spaceMap,
  spaceMatrix,
  visibleRect,
  type SpaceMap,
  type Viewport,
} from "./transform.ts";

/** An element's rectangle on screen, in CSS pixels of the drawing area. */
export interface ScreenRect {
  /** Axis-aligned bounds. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Rotation of the element's box, in radians (0 for frames and groups). */
  readonly rotation: number;
  /** Corners of the box: top-left, top-right, bottom-right, bottom-left (before rotation). */
  readonly corners: readonly [Point, Point, Point, Point];
}

export interface HitTestOptions {
  /** How far from an element a point still hits it, in CSS pixels. Default 0. */
  readonly tolerance?: number;
  /** Elements to pass over (locked ones, say); the search continues below them. */
  readonly accept?: (id: ElementId) => boolean;
}

/** A region of the document drawn to an image (docs/adr/0005, RegionRenderer). */
export interface Region {
  /** Container whose local space `rect` is in; null for the root. */
  readonly space: ElementId | null;
  readonly rect: Rect;
  /** Of elements that were picked out, not what a camera shows (`RegionRequest.pickedOut`). */
  readonly pickedOut?: boolean;
}

export interface RegionImage {
  readonly width: number;
  readonly height: number;
  readonly mediaType: "image/png" | "image/jpeg" | "image/webp";
  /** Leave out the background: what nothing covers stays transparent. */
  readonly transparent?: boolean;
  /**
   * For JPEG and WebP, from 0 to 1, as the browser's encoder takes it; the
   * browser's default where it is missing.
   */
  readonly quality?: number;
}

export interface RendererOptions {
  /** The extension host whose element types draw the elements. */
  readonly host: ViewHost;
  /** Image bytes and stored versions. Without it, images draw their stand-ins. */
  readonly images?: ImageSource;
  readonly imageOptions?: Omit<ImageCacheOptions, "onChange">;
  /** Natural pixel sizes of image assets (the document's asset descriptions). */
  readonly assets?: SceneAssets;
  /**
   * The videos and sounds of the screen (docs/adr/0064). Without it, videos
   * show their still picture. Frames on screen only, never `renderRegion`.
   */
  readonly media?: MediaFrames;
  /** Looks up text that elements draw themselves (placeholders, "missing image"). */
  readonly t?: (label: Label, values?: MessageValues) => string;
  /**
   * What is behind everything, over the whole drawing area: a CSS colour or
   * a fill (a gradient spans the drawing area, docs/adr/0021); null leaves
   * the canvas transparent. Default white. `setBackground` changes it.
   */
  readonly background?: Fill | null;
  readonly families?: FontFamilies;
  /**
   * The bytes of an asset, for the presentation's own fonts
   * (docs/adr/0058-own-fonts.md) and for what element types read themselves
   * (`DrawContext.decoded`, docs/adr/0073-the-map-element.md). Without it, a
   * text in such a font is drawn in the program's sans serif, as a font that
   * is missing, and what an element type reads is missing.
   */
  readonly assetBytes?: AssetBytesSource;
  readonly decodedOptions?: Omit<DecodedCacheOptions, "onChange">;
  /**
   * Text measurement for the simple layout; default the canvas, or an
   * estimate where there is none.
   */
  readonly measurer?: TextMeasurer;
  /**
   * How text is laid out: "browser" (the default where there is a document)
   * lays it out in a hidden element and reads the lines back; "simple" breaks
   * lines itself from measured widths (docs/adr/0011-text.md).
   */
  readonly textLayout?: "browser" | "simple";
  /** Whether fonts are loaded; default the document's fonts, where there are any. */
  readonly fonts?: FontWaiter;
  /** Called when something changed outside render(), so the host draws again. */
  readonly onInvalidate?: () => void;
  /** Called when fonts that text waited for have loaded (after `onInvalidate`). */
  readonly onFontsLoaded?: () => void;
  /**
   * Makes the editing element of in-place text editing (`domTextEditing`).
   * Only an editor passes it; without it there is no in-place editing.
   */
  readonly textEditing?: TextEditFactory;
}

/** Counters of the last frame. */
export interface RenderStats {
  frames: number;
  lastFrameMs: number;
  elementsDrawn: number;
  containersVisited: number;
  fillText: number;
  textBars: number;
  images: number;
  imagesIncomplete: boolean;
}

/**
 * Draws above the document, after everything else, in screen space: CSS pixels
 * of the drawing area, (0, 0) at its top-left corner. `ctx.scale` is device
 * pixels per CSS pixel. An editor draws its tool previews and the selection
 * here, projecting from the document through the camera itself; so the
 * overlay does not depend on which space the camera is anchored in.
 */
export type OverlayDraw = (ctx: DrawContext) => void;

/** The drawing target of one frame. */
interface Target {
  readonly state: CanvasState;
  readonly viewport: Viewport;
  readonly camera: CameraView;
  /** Drawn above the document (frames on screen only, never in renderRegion). */
  readonly overlay?: OverlayDraw | null;
  /** A frame on screen (not renderRegion): the editing element follows it. */
  readonly screen?: boolean;
  /**
   * Where the whole picture is, in device pixels of this canvas, when the
   * canvas is a tile of a larger one (renderTile): a gradient background
   * spans the whole picture, not the tile. Default the canvas.
   */
  readonly backdrop?: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
  /** Draw no background (renderRegion and renderTile only). */
  readonly transparent?: boolean;
  /** A picture that is not what a camera shows (`Region.pickedOut`). */
  readonly pickedOut?: boolean;
  /**
   * A colour painted first, under the background: what a format without
   * transparency (JPEG) shows where the picture is not opaque.
   */
  readonly matte?: string;
}

const DEFAULT_CAMERA: CameraView = { space: null, cx: 0, cy: 0, zoom: 1 };
/** Visible area grown by this many device pixels when culling. */
const CULL_MARGIN = 2;

export class CanvasRenderer {
  readonly #host: ViewHost;
  readonly #options: RendererOptions;
  readonly #images: ImageCache | null;
  /** What element types read from the bytes of assets (`DrawContext.decoded`). */
  readonly #decoded: DecodedCache | null;
  readonly #layouts = new LayoutCache(20000, (name) =>
    fontIdOf(name) === null ? name : cssFamily(this.#families, name),
  );
  /**
   * The CSS family of a family name: the generic ones as `options.families`
   * says, the presentation's own fonts by their files.
   */
  readonly #families: FontFamilies = (name) => this.#resolveFamily(name);
  /** The page's faces of the presentation's fonts, once one was asked for. */
  #faces: DocumentFontFaces | null = null;
  #stopFaces: (() => void) | null = null;
  /** The lines round letters that frames on screen are drawn with. */
  readonly #outlines = new OutlinePictures((font, text) =>
    this.#fontWaiter().ready([font], text),
  );
  /** The linked text the screen's last frame drew (linkAt). */
  #links: LinkArea[] = [];
  readonly #stored: StoredLayouts;
  #measurer: TextMeasurer;
  #tree: SceneTree | null = null;
  #camera: CameraView = DEFAULT_CAMERA;
  #viewport: Viewport = { width: 0, height: 0, devicePixelRatio: 1 };
  #canvas: HTMLCanvasElement | null = null;
  #state: CanvasState | null = null;
  #unmount: (() => void) | null = null;
  #overlay: OverlayDraw | null = null;
  #fonts: FontWaiter | null = null;
  #textEngine: DomTextEngine | null | undefined = undefined;
  #edit: PlacedTextEditSession | null = null;
  /** The part of the element being edited (TextEditOptions.part). */
  #editPart: string | undefined = undefined;
  #regionComplete = true;
  #background: Fill | null;
  readonly stats: RenderStats = {
    frames: 0,
    lastFrameMs: 0,
    elementsDrawn: 0,
    containersVisited: 0,
    fillText: 0,
    textBars: 0,
    images: 0,
    imagesIncomplete: false,
  };

  constructor(options: RendererOptions) {
    this.#host = options.host;
    this.#options = options;
    this.#measurer = options.measurer ?? estimateMeasurer;
    this.#stored = new StoredLayouts(this.#families, () =>
      this.#options.textLayout === "simple" ? null : this.#fontWaiter(),
    );
    this.#background = options.background === undefined ? "#ffffff" : options.background;
    this.#images = options.images
      ? new ImageCache(options.images, {
          ...options.imageOptions,
          onChange: () => this.#options.onInvalidate?.(),
        })
      : null;
    this.#decoded = options.assetBytes
      ? new DecodedCache(options.assetBytes, {
          ...options.decodedOptions,
          onChange: () => this.#options.onInvalidate?.(),
        })
      : null;
  }

  get images(): ImageCache | null {
    return this.#images;
  }

  get camera(): CameraView {
    return this.#camera;
  }

  get viewport(): Viewport {
    return this.#viewport;
  }

  /**
   * Adds a canvas to `container`, sized to it, and follows changes of its size
   * and of the device pixel ratio (calling onInvalidate after each).
   */
  mount(container: HTMLElement): void {
    this.#unmount?.();
    const canvas = document.createElement("canvas");
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    container.append(canvas);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No 2D canvas context");
    this.#canvas = canvas;
    this.#preloadFonts();
    this.attach(ctx, {
      width: container.clientWidth,
      height: container.clientHeight,
      devicePixelRatio: window.devicePixelRatio || 1,
    });
    const update = (): void => {
      this.setViewport({
        width: container.clientWidth,
        height: container.clientHeight,
        devicePixelRatio: window.devicePixelRatio || 1,
      });
      this.#options.onInvalidate?.();
    };
    const resize =
      typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    resize?.observe(container);
    // A change of device pixel ratio (another screen, browser zoom) ends the
    // media query that matched the old one.
    let media: MediaQueryList | null = null;
    const watchRatio = (): void => {
      media?.removeEventListener("change", onRatio);
      media = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      media.addEventListener("change", onRatio);
    };
    const onRatio = (): void => {
      watchRatio();
      update();
    };
    watchRatio();
    this.#unmount = () => {
      resize?.disconnect();
      media?.removeEventListener("change", onRatio);
      canvas.remove();
      canvas.width = 0;
      canvas.height = 0;
    };
  }

  /**
   * Draws into a 2D context of one's own (an OffscreenCanvas, a test's recording
   * context) instead of mounting. With a canvas element behind it, setViewport()
   * resizes that canvas.
   */
  attach(ctx: Canvas2D & Partial<CanvasText>, viewport: Viewport): void {
    this.#state = new CanvasState(ctx);
    if (!this.#options.measurer && typeof ctx.measureText === "function") {
      // Measure on a context of its own, so measuring never changes the drawing font.
      this.#measurer = makeMeasurer() ?? this.#measurer;
    }
    this.setViewport(viewport);
  }

  /** Sets the size of the drawing area and the device pixel ratio. */
  setViewport(viewport: Viewport): void {
    this.#viewport = viewport;
    const canvas = this.#canvas;
    if (canvas) {
      const w = Math.max(1, Math.round(viewport.width * viewport.devicePixelRatio));
      const h = Math.max(1, Math.round(viewport.height * viewport.devicePixelRatio));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
    }
  }

  /** Hands over a resolved document; replaces what was there. */
  setScene(source: SceneSource): void {
    this.#tree = new SceneTree(source, (node) => this.#area(node));
  }

  /**
   * Reads the given elements again. `ids` are the elements whose resolution
   * changed in one transaction: added, changed and removed ones, and every
   * element whose effective parent, position, order or gone state changed
   * because of them, descendants included (what a live resolver reports as the
   * union of added, changed and removed). The ids the transaction wrote are not
   * enough in general. Without a live resolver, pass a new source from a
   * snapshot and every element id. Pass the source when the document state is a
   * new object (a new Resolver); a live source can be left out.
   */
  applyChanges(ids: Iterable<ElementId>, source?: SceneSource): void {
    if (!this.#tree) {
      if (source) this.setScene(source);
      return;
    }
    this.#tree.apply(ids, source);
  }

  /**
   * Says that assets have changed: their bytes arrived (an image that was
   * missing, or whose decode failed), changed, or went away. What was decoded or
   * remembered about them is dropped, the next frame asks the source again, and
   * onInvalidate is called. Without this call a missing asset is asked for
   * again after a growing wait (1 s, doubling up to a minute).
   */
  imagesChanged(assets: Iterable<string>): void {
    const images = this.#images;
    const decoded = this.#decoded;
    if (!images && !decoded) return;
    for (const asset of assets) {
      images?.forget(asset);
      decoded?.forget(asset);
    }
    this.#options.onInvalidate?.();
  }

  /**
   * An asset's bytes as a decoder reads them, as `DrawContext.decoded` gives
   * them, for who needs what is drawn in another way (the text of a slide).
   */
  decoded<T>(asset: string, decoder: AssetDecoder<T>): DecodedAsset<T> {
    return this.#decoded?.get(asset, decoder) ?? { state: "missing" };
  }

  /** Resolves when no asset is being read for `decoded`. Always does, within a time limit. */
  async decodedSettled(): Promise<void> {
    await this.#decoded?.settle();
  }

  /**
   * Sets what is drawn above the document in each frame on screen, in screen
   * space (see OverlayDraw; null for nothing). renderRegion never draws it. A function that
   * throws is left out of that frame; its error goes to `reportError` where the
   * platform has one.
   */
  setOverlay(draw: OverlayDraw | null): void {
    this.#overlay = draw;
  }

  /** What is behind everything (see `RendererOptions.background`), from the next frame. */
  get background(): Fill | null {
    return this.#background;
  }

  /** Sets what is behind everything, from the next frame; null for nothing (transparent). */
  setBackground(background: Fill | null): void {
    this.#background = background;
  }

  /** Sets the camera for the next frame. */
  setCamera(camera: CameraView): void {
    this.#camera = camera;
  }

  /** Draws one frame into the mounted or attached canvas. */
  render(): void {
    const state = this.#state;
    if (!state) return;
    const start = performance.now();
    this.#draw(
      {
        state,
        viewport: this.#viewport,
        camera: this.#camera,
        overlay: this.#overlay,
        screen: true,
      },
      this.stats,
    );
    this.stats.frames++;
    this.stats.lastFrameMs = performance.now() - start;
  }

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  /** The document's settings, for element types that read them (docs/adr/0023). */
  readonly #settings: DocumentSettings = (key) => this.#tree?.source.setting?.(key);

  /** The drawn area of an extension element in its local box. */
  #area(node: SceneNode): Rect {
    const box = { x: 0, y: 0, w: node.w, h: node.h };
    const record = node.record;
    try {
      const resolved = this.#host.resolve(record);
      if (resolved.status !== "known" || !resolved.type.definition.bounds) return box;
      const read = this.#host.read(record, this.#settings);
      if (!read) return box;
      return resolved.type.definition.bounds(read.model, {
        id: node.id,
        w: node.w,
        h: node.h,
      });
    } catch {
      return box;
    }
  }

  #draw(target: Target, stats: RenderStats): void {
    const { state, viewport, camera } = target;
    const tree = this.#tree;
    const widthPx = Math.max(1, Math.round(viewport.width * viewport.devicePixelRatio));
    const heightPx = Math.max(1, Math.round(viewport.height * viewport.devicePixelRatio));
    state.reset();
    // Colours of the palette (docs/adr/0059) are drawn as the palette is now.
    state.palette = readPalette(this.#settings);
    const ctx = state.ctx;
    const background =
      target.transparent === true || this.#background === null
        ? null
        : resolveFill(this.#background, state.palette);
    if (target.matte !== undefined) {
      state.fill(target.matte);
      ctx.fillRect(0, 0, widthPx, heightPx);
    }
    if (background === null) {
      if (target.matte === undefined) ctx.clearRect(0, 0, widthPx, heightPx);
    } else if (typeof background === "string") {
      state.fill(background);
      ctx.fillRect(0, 0, widthPx, heightPx);
    } else paintScreen(state, background, widthPx, heightPx, target.backdrop);
    stats.elementsDrawn = 0;
    stats.containersVisited = 0;
    if (!tree) return;
    const counters: FrameCounters = {
      fillText: 0,
      textBars: 0,
      images: 0,
      imagesIncomplete: false,
    };
    const images = this.#images;
    images?.beginFrame();
    const decoded = this.#decoded;
    decoded?.beginFrame();
    const media = target.screen === true ? this.#options.media : undefined;
    media?.beginFrame();
    const settings = this.#settings;
    const assets = this.#options.assets;
    // The screen's links are those of its last frame (linkAt).
    const links: LinkArea[] = [];
    if (target.screen === true) this.#links = links;
    const dc = new CanvasDrawContext(
      {
        state,
        view: [0, 0, widthPx, heightPx],
        ...(target.backdrop !== undefined
          ? {
              picture: [
                target.backdrop.x,
                target.backdrop.y,
                target.backdrop.x + target.backdrop.w,
                target.backdrop.y + target.backdrop.h,
              ],
            }
          : {}),
        images,
        decoded,
        imageSize: (asset) => assets?.imageSize(asset) ?? this.#naturalSize(asset),
        measurer: this.#measurer,
        families: this.#families,
        layouts: this.#layouts,
        stored: this.#stored,
        textEngine: this.#engine(),
        t: (label, values) => this.#options.t?.(label, values) ?? label,
        ...(target.screen === true ? { links, outlines: this.#outlines } : {}),
        ...(media !== undefined ? { media } : {}),
      },
      counters,
    );
    const maps = new Map<ElementId | null, SpaceMap>();
    const mapFor = (space: ElementId | null): SpaceMap => {
      let map = maps.get(space);
      if (!map) {
        map = spaceMap(camera, viewport, tree.source.offset(space, camera.space));
        maps.set(space, map);
      }
      return map;
    };
    const host = this.#host;
    /** In device pixels: a tile is a part of what the camera shows. */
    const shownPx = target.backdrop?.h ?? viewport.height * viewport.devicePixelRatio;
    const edit = this.#edit !== null && !this.#edit.ended ? this.#edit : null;
    const editing = target.screen === true && edit !== null ? edit.id : null;
    // The part of the element being edited (a table's cell), or all its text.
    const editPart = this.#editPart ?? true;
    const visit = (container: Container, map: SpaceMap, clip?: Rect): void => {
      stats.containersVisited++;
      const s = map.scale;
      const view = grow(visibleRect(map, widthPx, heightPx, CULL_MARGIN));
      const rect = clip ? intersection(view, clip) : view;
      if (!rect) return;
      for (const node of tree.visibleChildren(container, rect, 0.5 / s)) {
        if (node.kind === "element") {
          const m = elementMatrix(map, node.x, node.y, node.w, node.h, node.rot);
          dc.begin(
            m,
            s,
            detailFor(Math.max(node.w, node.h) * s),
            node.id === editing ? editPart : false,
            node.id,
          );
          host.drawElement(
            dc,
            node.record,
            node.id as ElementId,
            settings,
            target.pickedOut === true ? undefined : shownPx / s,
          );
          stats.elementsDrawn++;
          continue;
        }
        const inner = mapFor(node.id);
        if (node.kind === "frame" && !node.gone) {
          // A frame draws its fill under its contents and its outline over
          // them, both inside its box, in a visible style only; it clips
          // its contents to its shape in every style (docs/adr/0022).
          const look = readFrameLook(node.record.data);
          const box = { x: 0, y: 0, w: node.w, h: node.h };
          const m = spaceMatrix(inner, 0, 0);
          const view = [0, 0, widthPx, heightPx];
          let shape: RecordedPath | null = null;
          const shapePath = (): RecordedPath => {
            if (shape === null) {
              shape = new RecordedPath();
              frameShape(shape, look.style, node.w, node.h);
            }
            return shape;
          };
          const shown = look.style !== "none";
          if (shown && look.fill !== null)
            paintPath(
              state,
              shapePath(),
              m,
              { kind: "fill", fill: look.fill, box },
              view,
            );
          if (look.clip) {
            state.save();
            if (paintPath(state, shapePath(), m, { kind: "clip" }, view))
              visit(node.container!, inner, box);
            state.restore();
          } else visit(node.container!, inner);
          if (shown) {
            const outline = new RecordedPath();
            const stroke = frameStroke(outline, look, node.w, node.h);
            if (stroke !== null && look.stroke !== null)
              paintPath(
                state,
                outline,
                m,
                {
                  kind: "stroke",
                  style: {
                    color: look.stroke,
                    width: stroke.width,
                    ...dashStyle(look.strokeDash, stroke.width),
                  },
                },
                view,
              );
          }
        } else visit(node.container!, inner);
      }
    };
    visit(tree.root, mapFor(null));
    if (editing !== null) this.#placeEdit();
    if (target.overlay) {
      // Screen space: CSS pixels, so one unit is devicePixelRatio device pixels.
      const ratio = viewport.devicePixelRatio;
      dc.begin({ a: ratio, b: 0, c: 0, d: ratio, e: 0, f: 0 }, ratio, "full");
      state.save();
      try {
        target.overlay(dc);
      } catch (error) {
        const report = (globalThis as { reportError?: (error: unknown) => void })
          .reportError;
        if (typeof report === "function") report(error);
      } finally {
        state.restore();
      }
    }
    images?.endFrame();
    decoded?.endFrame();
    media?.endFrame();
    state.identity();
    stats.fillText = counters.fillText;
    stats.textBars = counters.textBars;
    stats.images = counters.images;
    stats.imagesIncomplete = counters.imagesIncomplete;
  }

  /** The natural size of an image from its stored versions (the last is the original). */
  #naturalSize(asset: string): { w: number; h: number } | undefined {
    const levels = this.#options.images?.levels(asset);
    const original = levels?.[levels.length - 1];
    return original ? { w: original.width, h: original.height } : undefined;
  }

  // -------------------------------------------------------------------------
  // Questions about the screen
  // -------------------------------------------------------------------------

  #map(space: ElementId | null): SpaceMap | null {
    if (!this.#tree) return null;
    return spaceMap(
      this.#camera,
      this.#viewport,
      this.#tree.source.offset(space, this.#camera.space),
    );
  }

  /**
   * What a click at a point of the screen (CSS pixels) is on, for links
   * (docs/adr/0057): the element on top there, as `hitTest` finds it, and
   * the link of its characters there, as the screen's last frame drew them
   * (null where they link nowhere). Null where no element is hit. Only
   * links core reads as links: http, https and mailto addresses, and stops.
   * A link on the whole element (its `ext` slot `core.link`) is the
   * caller's to read.
   */
  linkAt(
    x: number,
    y: number,
    options: HitTestOptions = {},
  ): { readonly element: ElementId; readonly link: Link | null } | null {
    const element = this.hitTest(x, y, options);
    if (element === null) return null;
    const dpr = this.#viewport.devicePixelRatio;
    const links = this.#links;
    for (let i = links.length - 1; i >= 0; i--) {
      const area = links[i]!;
      if (area.owner !== element) continue;
      const p = invert(area.matrix, x * dpr, y * dpr);
      if (
        p.x >= area.x &&
        p.x <= area.x + area.w &&
        p.y >= area.y &&
        p.y <= area.y + area.h
      )
        return { element, link: area.link };
    }
    return { element, link: null };
  }

  /**
   * The topmost element at a point (CSS pixels in the drawing area): an
   * extension element, or a frame where nothing inside it is hit. Groups are
   * never returned; the editor decides what a click inside a group selects.
   */
  hitTest(x: number, y: number, options: HitTestOptions = {}): ElementId | null {
    const tree = this.#tree;
    if (!tree) return null;
    const dpr = this.#viewport.devicePixelRatio;
    const px = x * dpr;
    const py = y * dpr;
    const tolPx = (options.tolerance ?? 0) * dpr;
    const accept = options.accept ?? (() => true);
    const search = (container: Container, space: ElementId | null): ElementId | null => {
      const map = this.#map(space)!;
      const s = map.scale;
      const lx = (px - map.ox) / s;
      const ly = (py - map.oy) / s;
      const tol = tolPx / s;
      // Twice as far away: a type may take what is very small on the screen from there.
      const near = { x: lx - 2 * tol, y: ly - 2 * tol, w: 4 * tol, h: 4 * tol };
      // Elements under half a device pixel are not drawn, so they are not hit.
      const candidates = tree.visibleChildren(container, grow(near), 0.5 / s);
      for (let i = candidates.length - 1; i >= 0; i--) {
        const node = candidates[i]!;
        if (node.kind === "element") {
          if (accept(node.id) && this.#hitsElement(node, map, px, py, tol))
            return node.id;
          continue;
        }
        const insideFrame =
          node.kind === "frame" &&
          !node.gone &&
          lx >= node.x - tol &&
          lx <= node.x + node.w + tol &&
          ly >= node.y - tol &&
          ly <= node.y + node.h + tol;
        // A frame is hit inside its shape: an ellipse not in the corners of
        // its box, as it looks. A clipping frame's contents are hit only
        // there too (the corners are clipped away).
        const look =
          node.kind === "frame" && !node.gone ? readFrameLook(node.record.data) : null;
        const clips = look !== null && look.clip;
        const insideShape =
          insideFrame &&
          insideFrameShape(look!.style, node.w, node.h, lx - node.x, ly - node.y, tol);
        if (!clips || insideShape) {
          const hit = search(node.container!, node.id);
          if (hit !== null) return hit;
        }
        if (insideShape && accept(node.id)) return node.id;
      }
      return null;
    };
    return search(tree.root, null);
  }

  #hitsElement(
    node: SceneNode,
    map: SpaceMap,
    px: number,
    py: number,
    tol: number,
  ): boolean {
    const m = elementMatrix(map, node.x, node.y, node.w, node.h, node.rot);
    const p = invert(m, px, py);
    const box = this.#boxOf(node, map);
    try {
      const resolved = this.#host.resolve(node.record);
      if (resolved.status === "known" && resolved.type.definition.hitTest) {
        const read = this.#host.read(node.record, this.#settings);
        if (read) return resolved.type.definition.hitTest(read.model, p, box, tol);
      }
    } catch {
      // A failing type is hit like a placeholder: by its box.
    }
    return p.x >= -tol && p.x <= node.w + tol && p.y >= -tol && p.y <= node.h + tol;
  }

  /** An element's box, with how high what the camera shows is. */
  #boxOf({ id, w, h }: SceneNode, map: SpaceMap): ElementBox {
    const { height, devicePixelRatio } = this.#viewport;
    return { id, w, h, viewHeight: (height * devicePixelRatio) / map.scale };
  }

  /** What an element takes of its box now (`ElementTypeView.seen`). */
  #seen(node: SceneNode, map: SpaceMap): Rect {
    const whole = { x: 0, y: 0, w: node.w, h: node.h };
    if (node.kind !== "element") return whole;
    try {
      const resolved = this.#host.resolve(node.record);
      if (resolved.status !== "known" || !resolved.type.definition.seen) return whole;
      const read = this.#host.read(node.record, this.#settings);
      if (read === undefined) return whole;
      return resolved.type.definition.seen(read.model, this.#boxOf(node, map));
    } catch {
      return whole;
    }
  }

  /**
   * The screen rectangle of an element as it is seen, or null if it is not in the
   * scene or draws nothing.
   */
  screenBounds(id: ElementId): ScreenRect | null {
    const node = this.#tree?.nodes.get(id);
    if (!node?.bounds) return null;
    const map = this.#map(node.parent);
    if (!map) return null;
    const dpr = this.#viewport.devicePixelRatio;
    let corners: [Point, Point, Point, Point];
    let rotation = 0;
    if (node.kind === "element" || (node.kind === "frame" && !node.gone)) {
      const m = elementMatrix(map, node.x, node.y, node.w, node.h, node.rot);
      const at = (x: number, y: number): Point => {
        const p = apply(m, x, y);
        return { x: p.x / dpr, y: p.y / dpr };
      };
      const { x, y, w, h } = this.#seen(node, map);
      corners = [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)];
      rotation = node.rot;
    } else {
      const b = node.bounds;
      const at = (x: number, y: number): Point => ({
        x: (x * map.scale + map.ox) / dpr,
        y: (y * map.scale + map.oy) / dpr,
      });
      corners = [
        at(b.x, b.y),
        at(b.x + b.w, b.y),
        at(b.x + b.w, b.y + b.h),
        at(b.x, b.y + b.h),
      ];
    }
    const xs = corners.map((c) => c.x);
    const ys = corners.map((c) => c.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, rotation, corners };
  }

  /**
   * Elements whose screen bounds meet (or, with `inside`, lie within) a
   * rectangle in CSS pixels, at the top level of `space` (the root by default),
   * in drawing order. For rubber-band selection. Gone elements are never
   * returned; the members of a gone container (a dissolved group, say) are, in
   * its place, as the user sees them.
   */
  elementsInRect(
    rect: Rect,
    options: { space?: ElementId | null; inside?: boolean } = {},
  ): ElementId[] {
    const tree = this.#tree;
    if (!tree) return [];
    const dpr = this.#viewport.devicePixelRatio;
    const out: ElementId[] = [];
    const collect = (space: ElementId | null): void => {
      const container = tree.container(space);
      const map = this.#map(space);
      if (!container || !map) return;
      const local = {
        x: (rect.x * dpr - map.ox) / map.scale,
        y: (rect.y * dpr - map.oy) / map.scale,
        w: (rect.w * dpr) / map.scale,
        h: (rect.h * dpr) / map.scale,
      };
      for (const node of tree.visibleChildren(container, local, 0)) {
        if (node.gone) {
          if (node.container) collect(node.id);
          continue;
        }
        const b = node.bounds!;
        if (
          options.inside &&
          !(
            b.x >= local.x &&
            b.y >= local.y &&
            b.x + b.w <= local.x + local.w &&
            b.y + b.h <= local.y + local.h
          )
        )
          continue;
        out.push(node.id);
      }
    };
    collect(options.space ?? null);
    return out;
  }

  // -------------------------------------------------------------------------
  // Text
  // -------------------------------------------------------------------------

  /** Whether fonts are ready (the document's font set, where there is one). */
  #fontWaiter(): FontWaiter {
    if (this.#fonts !== null) return this.#fonts;
    const fonts = (globalThis as { document?: Document }).document?.fonts;
    const base =
      this.#options.fonts ??
      (fonts
        ? documentFontWaiter(fonts, () => {
            this.#options.onInvalidate?.();
            this.#options.onFontsLoaded?.();
          })
        : NO_WAIT);
    // A font of the presentation's own is not ready while its files are
    // read: before that the page does not know its family at all, and the
    // browser would lay the text out in a fallback.
    this.#fonts = {
      ready: (list, text) => {
        let ready = base.ready(list, text);
        const faces = this.#faces;
        if (faces !== null)
          for (const font of list) {
            const family = fontStringFamily(font);
            if (family !== null && faces.state(family) === "loading") ready = false;
          }
        return ready;
      },
      settled: () => {
        const waiting = [base.settled?.() ?? null, this.#faces?.settled() ?? null].filter(
          (p) => p !== null,
        );
        return waiting.length === 0 ? null : Promise.all(waiting).then(() => {});
      },
    };
    return this.#fonts;
  }

  /** The page's faces of the presentation's fonts; null where there is no page. */
  #documentFaces(): DocumentFontFaces | null {
    if (this.#faces !== null) return this.#faces;
    const faces = pageFontFaces();
    if (faces === null) return null;
    this.#faces = faces;
    this.#stopFaces = faces.onChange(() => {
      this.#options.onInvalidate?.();
      this.#options.onFontsLoaded?.();
    });
    return faces;
  }

  #resolveFamily(name: string): string | undefined {
    const base = this.#options.families ?? DEFAULT_FAMILIES;
    const id = fontIdOf(name);
    if (id === null) return typeof base === "function" ? base(name) : base[name];
    // A font the presentation does not have (removed, or the text came from
    // another presentation) is drawn in sans serif, and the editor says so.
    const font = readDocumentFont(this.#settings, id);
    const faces = font === null ? null : this.#documentFaces();
    if (font === null || faces === null) return undefined;
    const { family } = faces.ensure(font, this.#options.assetBytes ?? null);
    return `"${family}", ${cssFamily(base, "sans")}`;
  }

  /**
   * How one of the presentation's fonts is here (docs/adr/0058-own-fonts.md):
   * "missing" where the presentation has no such font, or a file of it is
   * missing or could not be read; "loading" while its files are read.
   */
  documentFontState(id: string): Exclude<DocumentFontState, "failed"> | "missing" {
    const font = readDocumentFont(this.#settings, id);
    if (font === null) return "missing";
    const faces = this.#documentFaces();
    if (faces === null) return "missing";
    const state = faces.ensure(font, this.#options.assetBytes ?? null).state;
    return state === "failed" ? "missing" : state;
  }

  /**
   * The files of a CSS family of the presentation's own fonts that have
   * loaded, for an export that carries them (SVG); empty for any other.
   */
  documentFontFiles(family: string): readonly {
    readonly weight: string;
    readonly style: string;
    readonly bytes: Uint8Array;
  }[] {
    return this.#faces?.files(family) ?? [];
  }

  /** Settles when the fonts text has asked for have loaded; null when none are loading. */
  #fontsSettled(): Promise<void> | null {
    return this.#fontWaiter().settled?.() ?? null;
  }

  /** The browser's text layout, where there is a document and it is wanted. */
  #engine(): DomTextEngine | null {
    if (this.#textEngine !== undefined) return this.#textEngine;
    const doc = (globalThis as { document?: Document }).document;
    this.#textEngine =
      this.#options.textLayout !== "simple" && doc?.body
        ? new DomTextEngine(doc, this.#families, this.#fontWaiter())
        : null;
    return this.#textEngine;
  }

  /**
   * Starts editing an element's text in place: an editable element over the
   * text area (`options.box`, in the element's local box), laid out like the
   * drawn text and following the camera, while the canvas leaves the
   * element's text out. Needs a mounted canvas and the browser's text
   * layout. Ends any other session.
   */
  beginTextEdit(id: ElementId, options: TextEditOptions): TextEditSession {
    const container = this.#canvas?.parentElement;
    const make = this.#options.textEditing;
    if (!make) throw new Error(`No in-place text editing here (element ${id})`);
    if (!container || !this.#engine())
      throw new Error(`In-place text editing needs a mounted canvas (element ${id})`);
    this.#edit?.end();
    this.#editPart = options.part;
    const session = make(id, container, this.#families, options, (color) =>
      resolveColor(color, readPalette(this.#settings)),
    );
    this.#edit = session;
    this.#placeEdit();
    // Where the caret goes is known only once the element is over the text.
    session.placeCaret();
    this.#options.onInvalidate?.();
    return session;
  }

  /**
   * How tall text is when laid out in `style` at `width`, as it is drawn
   * (docs/adr/0011): for fitting a box to its text when its look changes
   * without editing (docs/adr/0023). `provisional` where a font it needs had
   * not loaded yet: the height is a guess, to be measured again once
   * `onFontsLoaded` is called. With `owner` (the element's id), the layouts
   * kept for it are bounded as the drawing's are.
   */
  textHeight(
    content: TextContent,
    style: TextStyle,
    width: number,
    owner?: string,
  ): { readonly height: number; readonly provisional: boolean } {
    const { height, provisional } = this.textLayout(content, style, width, owner);
    return { height, provisional };
  }

  /**
   * The height of text by the line breaking stored with it, where that is
   * for this content, style and width; null otherwise
   * (docs/adr/0032-same-text-everywhere.md). Lays nothing out.
   */
  storedHeight(
    stored: unknown,
    content: TextContent,
    style: TextStyle,
    width: number,
  ): number | null {
    if (!(style.fontSize > 0) || !Number.isFinite(style.fontSize)) return null;
    return this.#stored.peek(stored, content, style, width)?.height ?? null;
  }

  /**
   * Lays text out as `textHeight` does, and gives the line breaking to store
   * with it (stored-layout.ts, docs/adr/0032-same-text-everywhere.md): what
   * the machine that changes a text writes, so that every engine draws the
   * lines where this one broke them. Null where the layout is provisional.
   * Always laid out here, never read from what is stored: this is the
   * breaking anew that a change of the text asks for.
   */
  textLayout(
    content: TextContent,
    style: TextStyle,
    width: number,
    owner?: string,
  ): {
    readonly height: number;
    readonly provisional: boolean;
    readonly stored: StoredLayout | null;
  } {
    if (!(style.fontSize > 0) || !Number.isFinite(style.fontSize))
      return { height: 0, provisional: false, stored: null };
    const engine = this.#engine();
    const families = this.#families;
    // Kept in the layout cache (not when provisional), where the drawing of
    // the same text finds it, from whichever object holds that text.
    const layout = this.#layouts.get(
      content,
      style,
      width,
      () =>
        engine
          ? engine.layout(content, style, width)
          : layoutText(this.#measurer, families, content, style, width),
      owner,
    );
    return {
      height: layout.height,
      provisional: layout.provisional,
      stored: layout.provisional
        ? null
        : storeLayout(layout, content, style, width, families),
    };
  }

  /**
   * The lines an element's text was last drawn with: where each starts, its
   * characters, the height, and whether they came from the line breaking
   * stored with the text (docs/adr/0032-same-text-everywhere.md). For tests
   * and checks; null for an element that has drawn no text.
   */
  drawnText(
    id: ElementId,
    part?: string,
  ): {
    readonly lines: readonly {
      readonly start: number;
      readonly text: string;
      /** Where the line stands and how large its largest characters are (world units). */
      readonly top: number;
      readonly height: number;
      readonly baseline: number;
      readonly fontSize: number;
      readonly fragments: readonly {
        readonly text: string;
        readonly x: number;
        readonly width: number;
        readonly fontSize: number;
      }[];
    }[];
    readonly height: number;
    readonly stored: boolean;
  } | null {
    const layout = this.#layouts.last(part === undefined ? id : partOwner(id, part));
    if (layout === undefined) return null;
    return {
      lines: layout.lines.map((line) => ({
        start: line.start,
        text: line.text,
        top: line.top,
        height: line.height,
        baseline: line.baseline,
        fontSize: line.fontSize,
        fragments: line.fragments.map((f) => ({
          text: f.text,
          x: f.x,
          width: f.width,
          fontSize: f.fontSize,
        })),
      })),
      height: layout.height,
      stored: layout.stored,
    };
  }

  /** How many text layouts the renderer keeps (for tests of its memory). */
  get textLayoutCount(): number {
    return this.#layouts.size;
  }

  /** The open editing session, if any. */
  get textEdit(): TextEditSession | null {
    return this.#edit !== null && !this.#edit.ended ? this.#edit : null;
  }

  /** Puts the editing element over its element, as the camera shows it now. */
  #placeEdit(): void {
    const edit = this.#edit;
    if (edit === null || edit.ended) return;
    const node = this.#tree?.nodes.get(edit.id as ElementId);
    const map =
      node && node.kind === "element" && !node.gone ? this.#map(node.parent) : null;
    if (!node || !map) {
      edit.place(null, this.#viewport.devicePixelRatio);
      return;
    }
    edit.place(
      elementMatrix(map, node.x, node.y, node.w, node.h, node.rot),
      this.#viewport.devicePixelRatio,
    );
  }

  /** Starts loading the bundled fonts, so the first text need not wait for them. */
  #preloadFonts(): void {
    const fonts = (globalThis as { document?: Document }).document?.fonts;
    if (!fonts || this.#options.textLayout === "simple") return;
    for (const face of bundledFaces(this.#families))
      fonts.load(face, "Aa").then(
        () => this.#options.onInvalidate?.(),
        () => {},
      );
  }

  // -------------------------------------------------------------------------
  // Region rendering
  // -------------------------------------------------------------------------

  /**
   * Draws a region of the document into an image of the given size and encodes
   * it, waiting for the image versions it needs. The region is fitted inside the
   * image and centred. Shape of RegionRenderer in docs/adr/0005.
   */
  async renderRegion(region: Region, image: RegionImage): Promise<Uint8Array> {
    // JPEG has no transparency: what is not opaque is shown over white,
    // where the browser's encoder would show it over black.
    const canvas = await this.#drawRegion(
      region,
      image,
      { x: 0, y: 0, width: image.width, height: image.height },
      image.transparent === true,
      image.mediaType === "image/jpeg" ? "#ffffff" : undefined,
    );
    const blob = await encode(canvas, image.mediaType, image.quality);
    return new Uint8Array(await blob.arrayBuffer());
  }

  /**
   * Draws one tile of a picture of a region and returns its pixels: the part
   * `tile` (in pixels of the picture, whole numbers) of the picture of
   * `picture`'s size that `renderRegion` would draw, as RGBA bytes, not
   * premultiplied, row after row. Tiles of one picture fit together without a
   * seam, and a gradient background spans the whole picture. For pictures
   * larger than one canvas can be (docs/adr/0005, BandRenderer).
   */
  async renderTile(
    region: Region,
    picture: { readonly width: number; readonly height: number },
    tile: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    },
    options: { readonly transparent?: boolean } = {},
  ): Promise<Uint8ClampedArray> {
    const canvas = await this.#drawRegion(
      region,
      picture,
      tile,
      options.transparent === true,
    );
    const ctx = canvas.getContext("2d") as
      OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!ctx) throw new Error("No 2D canvas context");
    return ctx.getImageData(0, 0, tile.width, tile.height).data;
  }

  /** Draws `tile` of the picture of a region into a canvas of the tile's size. */
  async #drawRegion(
    region: Region,
    picture: { readonly width: number; readonly height: number },
    tile: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    },
    transparent: boolean,
    matte?: string,
  ): Promise<AnyCanvas> {
    const { rect } = region;
    const sizes = [
      picture.width,
      picture.height,
      rect.w,
      rect.h,
      tile.width,
      tile.height,
    ];
    if (
      !sizes.every((v) => Number.isFinite(v) && v > 0) ||
      !Number.isFinite(rect.x) ||
      !Number.isFinite(rect.y) ||
      ![picture.width, picture.height, tile.x, tile.y, tile.width, tile.height].every(
        Number.isInteger,
      ) ||
      tile.x < 0 ||
      tile.y < 0 ||
      tile.x + tile.width > picture.width ||
      tile.y + tile.height > picture.height
    )
      throw new RangeError(
        "renderRegion needs a region and an image of positive, finite size",
      );
    const { canvas, ctx } = makeCanvas(tile.width, tile.height);
    const target = this.#regionTarget(
      new CanvasState(ctx),
      region,
      picture,
      tile,
      transparent,
      matte,
    );
    // Counters of its own, so the frames on screen keep theirs.
    const stats: RenderStats = { ...this.stats };
    // Drawn again until the images, the data element types read (a map's) and
    // the fonts it asked for have come: text laid out or drawn before its
    // font is there would be in a fallback font in the picture.
    for (let round = 0; round < 20; round++) {
      this.#draw(target, stats);
      const images =
        stats.imagesIncomplete && this.#images?.busy ? this.#images.settle() : null;
      const decoded =
        stats.imagesIncomplete && this.#decoded?.busy ? this.#decoded.settle() : null;
      const fonts = this.#options.textLayout === "simple" ? null : this.#fontsSettled();
      if (images === null && decoded === null && fonts === null) break;
      await Promise.all([images, decoded, fonts]);
    }
    this.#regionComplete = !stats.imagesIncomplete;
    return canvas;
  }

  /**
   * Draws a region of the document as SVG (docs/adr/0045-export-to-svg.md):
   * as `renderRegion` would draw it at `picture`'s size, into an `SvgCanvas`.
   * It is drawn on a canvas first, until the images and fonts it needs have
   * come, then once as SVG. Returns the SVG canvas, for its `finish`.
   */
  async renderRegionSvg(
    region: Region,
    picture: { readonly width: number; readonly height: number },
    options: { readonly transparent?: boolean } = {},
  ): Promise<SvgCanvas> {
    const whole = { x: 0, y: 0, width: picture.width, height: picture.height };
    const transparent = options.transparent === true;
    await this.#drawRegion(region, picture, whole, transparent);
    const svg = new SvgCanvas(picture.width, picture.height);
    const target = this.#regionTarget(
      new CanvasState(svg),
      region,
      picture,
      whole,
      transparent,
    );
    this.#draw(target, { ...this.stats });
    return svg;
  }

  /** Where `#draw` draws a tile of the picture of a region. */
  #regionTarget(
    state: CanvasState,
    region: Region,
    picture: { readonly width: number; readonly height: number },
    tile: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    },
    transparent: boolean,
    matte?: string,
  ): Target {
    const { rect } = region;
    const zoom = Math.min(picture.width / rect.w, picture.height / rect.h);
    // The tile's middle, as an offset in pixels from the picture's middle.
    const dx = tile.x + tile.width / 2 - picture.width / 2;
    const dy = tile.y + tile.height / 2 - picture.height / 2;
    const camera: CameraView = {
      space: region.space,
      cx: rect.x + rect.w / 2 + dx / zoom,
      cy: rect.y + rect.h / 2 + dy / zoom,
      zoom,
    };
    const whole = tile.width === picture.width && tile.height === picture.height;
    const target: Target = {
      state,
      viewport: { width: tile.width, height: tile.height, devicePixelRatio: 1 },
      camera,
      transparent,
      ...(matte !== undefined ? { matte } : {}),
      ...(region.pickedOut === true ? { pickedOut: true } : {}),
      ...(whole
        ? {}
        : { backdrop: { x: -tile.x, y: -tile.y, w: picture.width, h: picture.height } }),
    };
    return target;
  }

  /**
   * Whether the last region drawn by `renderRegion` had every image at the
   * version it wanted (false: some were stand-ins or smaller versions, and a
   * later drawing would show more).
   */
  get lastRegionComplete(): boolean {
    return this.#regionComplete;
  }

  dispose(): void {
    this.#stopFaces?.();
    this.#stopFaces = null;
    this.#edit?.end();
    this.#edit = null;
    this.#textEngine?.dispose();
    this.#textEngine = null;
    this.#unmount?.();
    this.#unmount = null;
    this.#canvas = null;
    this.#state = null;
    this.#tree = null;
    this.#images?.dispose();
    this.#decoded?.dispose();
    this.#layouts.clear();
    this.#outlines.clear();
  }
}

interface CanvasText {
  measureText(text: string): { width: number };
}

/** Grows a rectangle by a hair relative to its coordinates, against rounding. */
function grow(r: Rect): Rect {
  const eps = (Math.abs(r.x) + Math.abs(r.y) + r.w + r.h) * 2 ** -40;
  return { x: r.x - eps, y: r.y - eps, w: r.w + 2 * eps, h: r.h + 2 * eps };
}

function makeMeasurer(): TextMeasurer | null {
  try {
    const { ctx } = makeCanvas(1, 1);
    const c = ctx as unknown as {
      font: string;
      measureText(t: string): { width: number };
    };
    c.font = `400 ${REFERENCE_SIZE}px sans-serif`;
    return canvasMeasurer(c);
  } catch {
    return null;
  }
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

function makeCanvas(width: number, height: number): { canvas: AnyCanvas; ctx: Canvas2D } {
  if (typeof OffscreenCanvas === "function") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (ctx) return { canvas, ctx: ctx as unknown as Canvas2D };
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas context");
  return { canvas, ctx };
}

function encode(canvas: AnyCanvas, type: string, quality?: number): Promise<Blob> {
  if ("convertToBlob" in canvas)
    return canvas.convertToBlob(quality === undefined ? { type } : { type, quality });
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Encoding failed"))),
      type,
      quality,
    ),
  );
}
