// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Thumbnails: small pictures of regions of the document, kept up to date as
// the document changes, drawn with `renderRegion` (docs/adr/0018). The path
// panel of the editor shows one per slide; the presenter's notes can show the
// slides the same way.
//
// - A renderer of their own over the document as it is (no previews of a
//   gesture), so that what a slide hides can be left out without touching
//   what is on screen: a hidden element, and what is inside it, reads as gone.
// - Only pictures that are shown are drawn, one at a time, when the page is
//   idle and a little while after the last change, so that editing does not
//   stutter. A picture is drawn again only when what it shows may have
//   changed: an element changed, or the request (region, hidden elements,
//   size) is another.
// - Each picture is handed over as a URL of an encoded image, which any page
//   of the same origin can show (the notes are another window).

import type { ElementId } from "@galatsa/core";
import type { Fill } from "@galatsa/extension-api";
import { CanvasRenderer, type Region, type RendererOptions } from "./renderer.ts";
import type { SceneSource } from "./scene.ts";

/** What a thumbnail shows. */
export interface ThumbnailRequest {
  /** The region, fitted into the picture and centred, as a camera would show it. */
  readonly region: Region;
  /** Elements left out, with everything inside them. */
  readonly hidden?: ReadonlySet<ElementId>;
  /** The picture's size in pixels (whole numbers). */
  readonly width: number;
  readonly height: number;
}

/** A thumbnail being kept up to date. */
export interface ThumbnailWatch {
  /** Whether the picture is on screen now; only those are drawn. Default true. */
  shown(visible: boolean): void;
  /** What the request reads may have changed: read it again, and draw if it did. */
  refresh(): void;
  /** Stops; the last picture's URL is let go. */
  dispose(): void;
}

/** When to work. The default uses the browser's idle callbacks. */
export interface ThumbnailScheduler {
  /** Calls `work` after `ms` milliseconds; returns how to cancel. */
  later(ms: number, work: () => void): () => void;
  /**
   * Calls `work` when the page is idle, with how many milliseconds of idle
   * time are left (Infinity when it waited too long and must work now);
   * returns how to cancel.
   */
  idle(work: (left: () => number) => void): () => void;
}

/** What a URL is made from and let go with; default object URLs of blobs. */
export interface PictureUrls {
  make(bytes: Uint8Array, mediaType: string): string;
  revoke(url: string): void;
}

export interface ThumbnailOptions extends Pick<
  RendererOptions,
  | "host"
  | "images"
  | "imageOptions"
  | "assets"
  | "t"
  | "background"
  | "families"
  | "assetBytes"
> {
  /** The document as it is (not a preview of a gesture). */
  readonly scene: SceneSource;
  readonly schedule?: ThumbnailScheduler;
  readonly urls?: PictureUrls;
  /** How long to wait after a change before drawing, in milliseconds. Default 150. */
  readonly settle?: number;
  /** Called after each picture is drawn, with the time drawing took (for tests and measuring). */
  readonly onDrawn?: (ms: number) => void;
  /**
   * Whether drawing now would be in the way (the presentation's camera is
   * flying). While it is, no picture is drawn, also when one has waited
   * longer than `THUMBNAIL_MAX_WAIT`; they are drawn when it no longer is.
   */
  readonly busy?: () => boolean;
}

/** How long a picture may wait for idle time before it is drawn anyway, in milliseconds. */
export const THUMBNAIL_MAX_WAIT = 700;
/** How often pictures that wait for `busy` to end look again, in milliseconds. */
const BUSY_RETRY = 100;

const NOTHING: ReadonlySet<ElementId> = new Set();
/** What a watch drew when its request was null. */
const NONE = "";

/** The scheduler of a browser: idle callbacks where there are any, timers elsewhere. */
export function browserThumbnailScheduler(): ThumbnailScheduler {
  const g = globalThis as {
    requestIdleCallback?: (
      work: (deadline: { timeRemaining(): number; didTimeout: boolean }) => void,
      options?: { timeout: number },
    ) => number;
    cancelIdleCallback?: (handle: number) => void;
  };
  return {
    later(ms, work) {
      const handle = setTimeout(work, ms);
      return () => clearTimeout(handle);
    },
    idle(work) {
      if (typeof g.requestIdleCallback === "function") {
        const handle = g.requestIdleCallback(
          (deadline) =>
            work(() => (deadline.didTimeout ? Infinity : deadline.timeRemaining())),
          { timeout: THUMBNAIL_MAX_WAIT },
        );
        return () => g.cancelIdleCallback?.(handle);
      }
      // Safari has no idle callbacks: after the next frame, a short slice.
      const handle = setTimeout(() => {
        const start = performance.now();
        work(() => Math.max(0, 10 - (performance.now() - start)));
      }, 50);
      return () => clearTimeout(handle);
    },
  };
}

function blobUrls(): PictureUrls {
  return {
    make: (bytes, mediaType) =>
      URL.createObjectURL(
        new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mediaType }),
      ),
    revoke: (url) => URL.revokeObjectURL(url),
  };
}

/** The document with some elements, and everything inside them, read as gone. */
class HidingScene implements SceneSource {
  readonly #base: SceneSource;
  hidden: ReadonlySet<ElementId> = NOTHING;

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
}

interface Watch {
  readonly read: () => ThumbnailRequest | null;
  readonly deliver: (url: string | null) => void;
  visible: boolean;
  /** What was drawn last (the request and the document's state then). */
  drawn: string | null;
  /** The last picture lacked images (not yet decoded): an image that arrives draws it again. */
  incomplete: boolean;
  url: string | null;
  disposed: boolean;
}

/** The key of a request in the document's state: equal keys give equal pictures. */
function keyOf(request: ThumbnailRequest, epoch: number): string {
  const { region, width, height } = request;
  const hidden = request.hidden === undefined ? [] : [...request.hidden].sort();
  return JSON.stringify([
    epoch,
    region.space,
    region.rect.x,
    region.rect.y,
    region.rect.w,
    region.rect.h,
    width,
    height,
    hidden,
  ]);
}

function usable(request: ThumbnailRequest): boolean {
  const { rect } = request.region;
  return (
    [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) &&
    rect.w > 0 &&
    rect.h > 0 &&
    Number.isInteger(request.width) &&
    Number.isInteger(request.height) &&
    request.width > 0 &&
    request.height > 0
  );
}

export class Thumbnails {
  readonly #base: SceneSource;
  readonly #scene: HidingScene;
  readonly #renderer: CanvasRenderer;
  readonly #schedule: ThumbnailScheduler;
  readonly #urls: PictureUrls;
  readonly #settle: number;
  readonly #onDrawn: ((ms: number) => void) | undefined;
  readonly #busy: (() => boolean) | undefined;
  readonly #watches = new Set<Watch>();
  /** Rises with every change of the elements: every picture may be out of date. */
  #epoch = 0;
  /** The pending wait or idle callback, if any. */
  #cancel: (() => void) | null = null;
  #drawing = false;
  /** How long a picture took to draw, as a running estimate in milliseconds. */
  #estimate = 4;
  /**
   * When the picture now out of date first found too little idle time, or
   * null. After `THUMBNAIL_MAX_WAIT` it is drawn anyway: without idle
   * callbacks (Safari) a slice is at most 10 ms, and a picture whose estimate
   * is longer would otherwise wait for ever.
   */
  #waitingSince: number | null = null;
  /**
   * Rises whenever images arrive. A picture drawn without some of its
   * images is drawn again if they arrived while it was being finished: it
   * was not yet known to lack them when they came.
   */
  #imageEpoch = 0;
  #disposed = false;

  constructor(options: ThumbnailOptions) {
    this.#base = options.scene;
    this.#scene = new HidingScene(options.scene);
    this.#renderer = new CanvasRenderer({
      host: options.host,
      ...(options.images ? { images: options.images } : {}),
      ...(options.imageOptions ? { imageOptions: options.imageOptions } : {}),
      ...(options.assets ? { assets: options.assets } : {}),
      ...(options.t ? { t: options.t } : {}),
      ...(options.families ? { families: options.families } : {}),
      ...(options.assetBytes ? { assetBytes: options.assetBytes } : {}),
      background: options.background === undefined ? "#ffffff" : options.background,
      // An image that arrived later: the pictures that lacked it are drawn again.
      onInvalidate: () => this.#imagesChanged(),
    });
    this.#renderer.setScene(this.#scene);
    this.#schedule = options.schedule ?? browserThumbnailScheduler();
    this.#urls = options.urls ?? blobUrls();
    this.#settle = options.settle ?? 150;
    this.#onDrawn = options.onDrawn;
    this.#busy = options.busy;
  }

  /** The renderer that draws the pictures. */
  get renderer(): CanvasRenderer {
    return this.#renderer;
  }

  /**
   * Keeps a picture of what `read()` asks for, while the watch lasts. The
   * first picture comes when the page is next idle.
   */
  watch(
    read: () => ThumbnailRequest | null,
    deliver: (url: string | null) => void,
  ): ThumbnailWatch {
    const watch: Watch = {
      read,
      deliver,
      visible: true,
      drawn: null,
      incomplete: false,
      url: null,
      disposed: false,
    };
    this.#watches.add(watch);
    this.#kick(0);
    return {
      shown: (visible) => {
        if (watch.disposed || watch.visible === visible) return;
        watch.visible = visible;
        if (visible) this.#kick(0);
      },
      refresh: () => {
        if (!watch.disposed) this.#kick(this.#settle);
      },
      dispose: () => {
        if (watch.disposed) return;
        watch.disposed = true;
        this.#watches.delete(watch);
        if (watch.url !== null) this.#urls.revoke(watch.url);
        watch.url = null;
      },
    };
  }

  /**
   * The document's elements changed (the ids a live resolver reports): they
   * are read again, and every picture is drawn again a little later.
   */
  changed(ids: Iterable<ElementId>): void {
    if (this.#disposed) return;
    this.#renderer.applyChanges(ids);
    this.#epoch++;
    this.#kick(this.#settle);
  }

  /**
   * The canvas's background changed (docs/adr/0021): every picture shows it,
   * so each is drawn again a little later. The same background changes nothing.
   */
  setBackground(background: Fill | null): void {
    if (this.#disposed) return;
    if (JSON.stringify(background) === JSON.stringify(this.#renderer.background)) return;
    this.#renderer.setBackground(background);
    this.#epoch++;
    this.#kick(this.#settle);
  }

  /**
   * Image assets changed: their bytes or reduced versions arrived, as for a
   * file just imported. What was remembered of them is dropped, and the
   * pictures drawn without some of their images are drawn again. Without
   * this, a picture drawn before an image's versions were stored showed it
   * as missing until something else drew it again.
   */
  imagesChanged(assets: Iterable<string>): void {
    if (!this.#disposed) this.#renderer.imagesChanged(assets);
  }

  /** Something the requests read changed (slides, paths): each is read again. */
  refreshAll(): void {
    if (!this.#disposed) this.#kick(this.#settle);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#cancel?.();
    this.#cancel = null;
    for (const watch of this.#watches) {
      watch.disposed = true;
      if (watch.url !== null) this.#urls.revoke(watch.url);
    }
    this.#watches.clear();
    this.#renderer.dispose();
  }

  /**
   * An image was decoded (or failed): only the pictures drawn without some
   * of their images are drawn again; the others show nothing it changes.
   */
  #imagesChanged(): void {
    if (this.#disposed) return;
    this.#imageEpoch++;
    let any = false;
    for (const watch of this.#watches)
      if (watch.incomplete) {
        watch.incomplete = false;
        watch.drawn = null;
        any = true;
      }
    if (any) this.#kick(this.#settle);
  }

  /** Starts working after `wait` milliseconds unless work is pending. */
  #kick(wait: number): void {
    if (this.#disposed || this.#drawing) return;
    // A change while waiting starts the wait again, so that a run of changes
    // (typing) is drawn once after it.
    if (this.#cancel !== null && wait === 0) return;
    this.#cancel?.();
    this.#cancel = this.#schedule.later(wait, () => {
      this.#cancel = this.#schedule.idle((left) => {
        this.#cancel = null;
        void this.#work(left);
      });
    });
  }

  /**
   * The first shown watch whose picture is out of date, with its request.
   * A watch whose request is null is told so once, on the way.
   */
  #next(): { watch: Watch; request: ThumbnailRequest; key: string } | null {
    for (const watch of this.#watches) {
      if (!watch.visible) continue;
      let request: ThumbnailRequest | null;
      try {
        request = watch.read();
      } catch (error) {
        console.error(error);
        request = null;
      }
      if (request === null || !usable(request)) {
        if (watch.drawn !== NONE) {
          watch.drawn = NONE;
          this.#give(watch, null);
        }
        continue;
      }
      const key = keyOf(request, this.#epoch);
      if (key !== watch.drawn) return { watch, request, key };
    }
    return null;
  }

  #give(watch: Watch, url: string | null): void {
    const old = watch.url;
    watch.url = url;
    try {
      watch.deliver(url);
    } catch (error) {
      console.error(error);
    }
    if (old !== null && old !== url) this.#urls.revoke(old);
  }

  /**
   * Draws one picture if there is idle time for it, and asks for idle time
   * again while pictures are out of date: one picture per idle period, so a
   * long list never holds the page.
   */
  async #work(left: () => number): Promise<void> {
    if (this.#disposed) return;
    const next = this.#next();
    if (next === null) return;
    if (this.#busy?.() === true) {
      this.#kick(BUSY_RETRY);
      return;
    }
    if (left() < this.#estimate) {
      const now = performance.now();
      this.#waitingSince ??= now;
      if (now - this.#waitingSince < THUMBNAIL_MAX_WAIT) {
        this.#kick(0);
        return;
      }
    }
    this.#waitingSince = null;
    this.#drawing = true;
    try {
      await this.#draw(next.watch, next.request, next.key);
    } finally {
      this.#drawing = false;
    }
    this.#kick(0);
  }

  async #draw(watch: Watch, request: ThumbnailRequest, key: string): Promise<void> {
    this.#hide(request.hidden ?? NOTHING);
    const images = this.#imageEpoch;
    const start = performance.now();
    let promise: Promise<Uint8Array>;
    try {
      promise = this.#renderer.renderRegion(request.region, {
        width: request.width,
        height: request.height,
        mediaType: "image/png",
      });
    } catch (error) {
      console.error(error);
      watch.drawn = key;
      return;
    }
    // renderRegion draws before it first waits: this is the drawing's cost.
    const ms = performance.now() - start;
    this.#estimate = Math.min(50, this.#estimate * 0.7 + ms * 0.3);
    let bytes: Uint8Array;
    try {
      bytes = await promise;
    } catch (error) {
      console.error(error);
      watch.drawn = key;
      return;
    }
    this.#onDrawn?.(ms);
    if (watch.disposed || this.#disposed) return;
    watch.incomplete = !this.#renderer.lastRegionComplete;
    // Images that arrived while it was drawn: drawn again with them.
    watch.drawn = watch.incomplete && this.#imageEpoch !== images ? null : key;
    this.#give(watch, this.#urls.make(bytes, "image/png"));
  }

  /** Makes the renderer read the document with these elements hidden. */
  #hide(hidden: ReadonlySet<ElementId>): void {
    const next = this.#expand(hidden);
    const now = this.#scene.hidden;
    const changed: ElementId[] = [];
    for (const id of next) if (!now.has(id)) changed.push(id);
    for (const id of now) if (!next.has(id)) changed.push(id);
    this.#scene.hidden = next;
    if (changed.length > 0) this.#renderer.applyChanges(changed);
  }

  /**
   * The hidden elements with everything inside them: hiding a container
   * hides what the user sees inside it; a container that is gone hides
   * nothing (docs/adr/0001, section 6.4).
   */
  #expand(hidden: ReadonlySet<ElementId>): ReadonlySet<ElementId> {
    if (hidden.size === 0) return NOTHING;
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
