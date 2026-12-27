// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Image levels of detail. Every image comes in stored versions (reduced-size
// copies made when the image was added, and the original), smallest first. The
// renderer decodes the smallest version that is at least as large as the image
// is on screen, and draws the nearest decoded version until it arrives. The
// original is decoded only when no reduced version is large enough, so loading a
// document never decodes originals (docs/adr/0004, "Image levels of detail").
//
// Decoding, by what the browser has:
// - WebCodecs ImageDecoder (Chromium, Firefox): off the main thread, and able to
//   decode an original at reduced size (Chromium picks 1/2, 1/4 or 1/8, Firefox
//   the exact size), so a large original is never decoded at full size unless it
//   is that large on screen. Where it gives images with transparency the wrong
//   colours (WebKit 27, `imageDecoderKeepsColours`), it decodes only JPEG, which
//   has none, and the others go the next way;
// - otherwise createImageBitmap in a worker (WebKit before it had ImageDecoder),
//   so decoding never blocks the main thread;
// - otherwise createImageBitmap on the main thread.
//
// A version with a colour matrix (docs/adr/0051-image-adjustments-and-masks.md)
// is made from a decoded version by the renderer itself: in a worker for the
// version that is drawn, once the matrix has stood still for ADJUST_SETTLE_MS,
// and at once on the main thread from the smallest decoded version, so a
// slider being dragged is followed at every frame. Adjusted versions count
// against the same budget.
//
// Decoded versions beyond a byte budget are closed, least recently drawn first;
// the smallest version of each image is kept. The budget follows the screen
// (`imageBudgetFor`, docs/adr/0039-desktop-integration.md).

import {
  applyColorMatrix,
  colorMatrixKey,
  isIdentityMatrix,
  type ColorMatrix,
} from "@galatsa/extension-api";

/** Pixel size of a stored version of an image. */
export interface ImageLevel {
  readonly width: number;
  readonly height: number;
  /**
   * The level can be decoded at any size, larger ones included: the original
   * of a vector image (SVG). Its width and height are its natural size.
   */
  readonly scalable?: boolean;
}

/** The longest side a scalable (vector) original is drawn at, in pixels. */
export const MAX_SCALABLE_SIDE = 4096;

/** The media type of SVG, which is decoded on the main thread through an image element. */
export const SVG_TYPE = "image/svg+xml";

/** Where the renderer gets image bytes. */
export interface ImageSource {
  /**
   * The stored versions of an image asset, smallest first; the last is the
   * original. Undefined if the asset is unknown or has no bytes (missing).
   */
  levels(asset: string): readonly ImageLevel[] | undefined;
  /** The encoded file of one stored version (an index into levels()). */
  blob(asset: string, level: number): Blob | Promise<Blob>;
  /**
   * A stored version could not be read or decoded. The renderer draws other
   * versions meanwhile; the source may make it again and then call
   * `imagesChanged`.
   */
  failed?(asset: string, level: number): void;
  /**
   * True while it is finding out which versions an asset has (`levels` gave
   * undefined for it meanwhile). A picture drawn for an export waits for it
   * and asks again (docs/adr/0064: a video's still picture is looked up
   * only when the video itself cannot be drawn).
   */
  busy?(): boolean;
}

/** A decoded image the canvas can draw. */
export interface Decoded {
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  close(): void;
}

/** Decodes an encoded file, at (width, height) if it can decode at reduced size. */
export type DecodeFn = (blob: Blob, width: number, height: number) => Promise<Decoded>;

export type DecoderKind = "imagedecoder" | "worker" | "main";

/** The decoder this browser supports best. */
export function defaultDecoderKind(): DecoderKind {
  if (typeof ImageDecoder === "function") return "imagedecoder";
  if (typeof Worker === "function" && typeof URL.createObjectURL === "function")
    return "worker";
  return "main";
}

function fromBitmap(bitmap: ImageBitmap): Decoded {
  return {
    image: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    close: () => bitmap.close(),
  };
}

/** One white pixel, a quarter opaque, as a PNG file. */
const FAINT_PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP4//+/AwAJPAM+W75algAAAABJRU5ErkJggg==";

let keepsColours: Promise<boolean> | null = null;

/**
 * Whether ImageDecoder gives an image with transparency its right colours. In
 * WebKit 27.2 it does not: the colours come multiplied by how opaque they are,
 * marked as if they were not, and are multiplied again when they are drawn, so
 * faint white comes out as grey. Found out once, from one pixel, and not by the
 * browser's name: so it is used again where that has been put right.
 */
export function imageDecoderKeepsColours(): Promise<boolean> {
  return (keepsColours ??= drawFaintPixel().catch(() => false));
}

async function drawFaintPixel(): Promise<boolean> {
  const data = Uint8Array.from(atob(FAINT_PIXEL), (char) => char.charCodeAt(0));
  const decoder = new ImageDecoder({ data, type: "image/png" });
  try {
    const { image } = await decoder.decode();
    try {
      const ctx = makeCanvas(1, 1).getContext("2d") as
        CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
      if (!ctx) return false;
      ctx.drawImage(image, 0, 0);
      // 255 where it is right, about 64 where it was multiplied twice.
      return ctx.getImageData(0, 0, 1, 1).data[0]! > 200;
    } finally {
      image.close();
    }
  } finally {
    decoder.close();
  }
}

/** Whether ImageDecoder is there and right for files of this media type. */
export async function imageDecoderIsRightFor(type: string): Promise<boolean> {
  if (typeof ImageDecoder !== "function") return false;
  return type === "image/jpeg" || (await imageDecoderKeepsColours());
}

/** WebCodecs: decodes at reduced size where the format allows it. */
export async function decodeWithImageDecoder(
  blob: Blob,
  width: number,
  height: number,
): Promise<Decoded> {
  const decoder = new ImageDecoder({
    data: blob.stream(),
    type: blob.type || "image/jpeg",
    desiredWidth: width,
    desiredHeight: height,
  });
  try {
    const { image } = await decoder.decode();
    try {
      const bitmap =
        image.displayWidth === width && image.displayHeight === height
          ? await createImageBitmap(image)
          : await createImageBitmap(image, {
              resizeWidth: width,
              resizeHeight: height,
              resizeQuality: "medium",
            });
      return fromBitmap(bitmap);
    } finally {
      image.close();
    }
  } finally {
    decoder.close();
  }
}

/** Pixels per unit of the absolute CSS lengths SVG sizes are given in. */
const CSS_UNITS: { readonly [unit: string]: number } = {
  "": 1,
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  pt: 96 / 72,
  pc: 16,
};

/**
 * An absolute SVG length in pixels, or undefined (percentages, em, missing).
 * The same conversion as the image extension's when it reads an SVG's natural
 * size (`svgLength` in @galatsa/extension-image); the two must agree.
 */
export function svgLength(value: string | null | undefined): number | undefined {
  if (value === null || value === undefined) return undefined;
  const text = value.trim().toLowerCase();
  let unitStart = text.length;
  while (unitStart > 0 && text[unitStart - 1]! >= "a" && text[unitStart - 1]! <= "z")
    unitStart--;
  if (unitStart > 0 && text[unitStart] === "e" && unitStart + 1 === text.length)
    return undefined;
  const number = text.slice(0, unitStart).trim();
  const factor = CSS_UNITS[text.slice(unitStart)];
  if (number === "" || factor === undefined || !/^[0-9.e+-]+$/.test(number))
    return undefined;
  const n = Number(number) * factor;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** The size browsers give SVG without one of its own. */
const SVG_DEFAULT = { width: 300, height: 150 };

/** Elements that could make a canvas the SVG is drawn on unreadable, or pull in other content. */
const UNSAFE_SVG = new Set(["foreignobject", "script", "iframe", "object", "embed"]);

/** A raster image embedded in SVG may stay; anything else an `image` names is removed. */
const SAFE_HREF = /^data:image\/(?:png|jpeg|gif|webp);/i;

/**
 * An SVG file prepared to be drawn at a given size, or null if it is not SVG
 * the browser can parse. Its root gets that width and height, so the browser
 * draws the vector picture at that size rather than scaling a picture of its
 * natural size; an SVG without a viewBox gets one from its own width and
 * height, converted as its natural size was (300 by 150 where it gives none).
 * Content that could taint the canvas (`foreignObject`: HTML in the picture)
 * or pull in other documents (scripts, frames, images that are not embedded
 * PNG, JPEG, GIF or WebP, such as another SVG) is removed first.
 */
export function svgAtSize(text: string, width: number, height: number): string | null {
  if (typeof DOMParser !== "function" || typeof XMLSerializer !== "function") return null;
  const parsed = new DOMParser().parseFromString(text, SVG_TYPE);
  const root = parsed.documentElement;
  if (root.localName !== "svg" || parsed.getElementsByTagName("parsererror").length > 0)
    return null;
  for (const element of [...parsed.getElementsByTagName("*")]) {
    const name = element.localName.toLowerCase();
    if (UNSAFE_SVG.has(name)) {
      element.remove();
      continue;
    }
    if (name === "image" || name === "feimage") {
      const href =
        element.getAttribute("href") ??
        element.getAttributeNS("http://www.w3.org/1999/xlink", "href") ??
        "";
      if (!SAFE_HREF.test(href.trim())) element.remove();
    }
  }
  if (!root.hasAttribute("viewBox")) {
    const w = svgLength(root.getAttribute("width")) ?? SVG_DEFAULT.width;
    const h = svgLength(root.getAttribute("height")) ?? SVG_DEFAULT.height;
    root.setAttribute("viewBox", `0 0 ${w} ${h}`);
  }
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  return new XMLSerializer().serializeToString(parsed);
}

/**
 * Decodes SVG at (width, height) through an image element, on the main thread.
 * An SVG image runs no scripts and loads nothing from outside.
 */
export async function decodeSvg(
  blob: Blob,
  width: number,
  height: number,
): Promise<Decoded> {
  const text = svgAtSize(await blob.text(), width, height);
  if (text === null) throw new Error("not SVG the browser can read");
  const url = URL.createObjectURL(new Blob([text], { type: SVG_TYPE }));
  try {
    const image = new Image(width, height);
    image.decoding = "async";
    image.src = url;
    await image.decode();
    // Drawn onto a canvas of the size asked for: browsers that cannot make a
    // bitmap of an SVG element directly can still draw it.
    const canvas = makeCanvas(width, height);
    const ctx = canvas.getContext("2d") as
      CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new Error("no 2D context for SVG");
    ctx.drawImage(image, 0, 0, width, height);
    // Whatever slipped through: a picture that made its canvas unreadable is
    // not used, so it can never make the document's canvas unreadable too
    // (renderRegion, thumbnails and exports read their canvas).
    try {
      ctx.getImageData(0, 0, 1, 1);
    } catch {
      throw new Error("the SVG would make the canvas unreadable");
    }
    return fromBitmap(await createImageBitmap(canvas));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A canvas to draw into off screen: an OffscreenCanvas where there is one. */
export function makeCanvas(
  width: number,
  height: number,
): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** Makes a version of a decoded image with a colour matrix applied. */
export type AdjustFn = (decoded: Decoded, matrix: ColorMatrix) => Promise<Decoded>;

/**
 * The pixels of a decoded image, scaled down to at most `maxPixels` where
 * given, or null where they cannot be read.
 */
function pixelsOf(
  decoded: Decoded,
  maxPixels = Infinity,
): {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  data: ImageData;
} | null {
  if (!(decoded.width > 0 && decoded.height > 0)) return null;
  const f = Math.min(1, Math.sqrt(maxPixels / (decoded.width * decoded.height)));
  const width = Math.max(1, Math.round(decoded.width * f));
  const height = Math.max(1, Math.round(decoded.height * f));
  try {
    const canvas = makeCanvas(width, height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true }) as
      OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!ctx) return null;
    ctx.drawImage(decoded.image, 0, 0, width, height);
    return { canvas, ctx, data: ctx.getImageData(0, 0, width, height) };
  } catch {
    return null;
  }
}

/**
 * A colour matrix applied on the main thread, at once: a canvas holding the
 * result, scaled down to at most `maxPixels` where given, or null where the
 * pixels cannot be read (no canvas in tests).
 */
export function adjustNow(
  decoded: Decoded,
  matrix: ColorMatrix,
  maxPixels?: number,
): Decoded | null {
  const read = pixelsOf(decoded, maxPixels);
  if (read === null) return null;
  applyColorMatrix(read.data.data, matrix);
  read.ctx.putImageData(read.data, 0, 0);
  const canvas = read.canvas;
  return {
    image: canvas,
    width: canvas.width,
    height: canvas.height,
    close: () => {
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}

/** A colour matrix applied on the main thread, as an AdjustFn (where there is no worker). */
export async function adjustOnMainThread(
  decoded: Decoded,
  matrix: ColorMatrix,
): Promise<Decoded> {
  const result = adjustNow(decoded, matrix);
  if (result === null) throw new Error("the image's pixels cannot be read");
  if (typeof createImageBitmap !== "function") return result;
  const bitmap = await createImageBitmap(result.image as ImageBitmapSource);
  result.close();
  return fromBitmap(bitmap);
}

/**
 * The worker that applies colour matrices. Its matrix code is the same
 * function the main thread uses (`applyColorMatrix`), so both give the same
 * bytes.
 */
function adjustWorkerSource(): string {
  return `
const applyColorMatrix = (${applyColorMatrix.toString()});
self.onmessage = (event) => {
  const { id, bitmap, matrix } = event.data;
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    applyColorMatrix(data.data, matrix);
    ctx.putImageData(data, 0, 0);
    const out = canvas.transferToImageBitmap();
    self.postMessage({ id, bitmap: out }, [out]);
  } catch (error) {
    self.postMessage({ id, error: String(error) });
  }
};
`;
}

/**
 * Applies colour matrices in a dedicated worker, made from a string like the
 * decoding worker. The image is copied to a new bitmap, which the worker
 * gets. Where the worker cannot be made, does not answer within
 * WORKER_START_TIMEOUT_MS, or reports an error, every later call goes to
 * `adjustOnMainThread`.
 */
export function workerAdjuster(): {
  adjust: AdjustFn;
  dispose(): void;
  /** Where matrices are applied: "worker", "main" (no worker could be used), or "unused" yet. */
  readonly kind: "worker" | "main" | "unused";
} {
  let worker: Worker | null = null;
  let url = "";
  let broken = false;
  let answered = false;
  let next = 0;
  const waiting = new Map<
    number,
    {
      decoded: Decoded;
      matrix: ColorMatrix;
      resolve: (d: Decoded) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout> | undefined;
    }
  >();
  const elsewhere = (id: number): void => {
    const entry = waiting.get(id);
    if (!entry) return;
    waiting.delete(id);
    clearTimeout(entry.timer);
    adjustOnMainThread(entry.decoded, entry.matrix).then(entry.resolve, entry.reject);
  };
  const giveUp = (): void => {
    broken = true;
    worker?.terminate();
    worker = null;
    for (const id of [...waiting.keys()]) elsewhere(id);
  };
  const start = (): Worker | null => {
    if (worker || broken) return worker;
    if (
      typeof Worker !== "function" ||
      typeof OffscreenCanvas !== "function" ||
      typeof createImageBitmap !== "function"
    ) {
      broken = true;
      return null;
    }
    try {
      url = URL.createObjectURL(
        new Blob([adjustWorkerSource()], { type: "text/javascript" }),
      );
      worker = new Worker(url);
    } catch {
      giveUp();
      return null;
    }
    worker.onerror = () => giveUp();
    worker.onmessage = (event: MessageEvent) => {
      answered = true;
      const { id, bitmap } = event.data as { id: number; bitmap?: ImageBitmap };
      const entry = waiting.get(id);
      if (!entry) {
        bitmap?.close();
        return;
      }
      if (bitmap) {
        waiting.delete(id);
        clearTimeout(entry.timer);
        entry.resolve(fromBitmap(bitmap));
      } else elsewhere(id);
    };
    return worker;
  };
  return {
    get kind() {
      return broken ? "main" : worker !== null ? "worker" : "unused";
    },
    async adjust(decoded, matrix) {
      if (broken || start() === null) return adjustOnMainThread(decoded, matrix);
      const copy = await createImageBitmap(decoded.image as ImageBitmapSource);
      const w = start();
      if (w === null) {
        copy.close();
        return adjustOnMainThread(decoded, matrix);
      }
      const id = next++;
      return new Promise<Decoded>((resolve, reject) => {
        const entry = {
          decoded,
          matrix,
          resolve,
          reject,
          timer: undefined as ReturnType<typeof setTimeout> | undefined,
        };
        waiting.set(id, entry);
        entry.timer = setTimeout(
          () => {
            if (!waiting.has(id)) return;
            if (!answered) giveUp();
            else elsewhere(id);
          },
          answered ? WORKER_DECODE_TIMEOUT_MS : WORKER_START_TIMEOUT_MS,
        );
        w.postMessage({ id, bitmap: copy, matrix: [...matrix] }, [copy]);
      });
    },
    dispose() {
      worker?.terminate();
      worker = null;
      if (url) URL.revokeObjectURL(url);
      for (const entry of waiting.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error("disposed"));
      }
      waiting.clear();
    },
  };
}

/** createImageBitmap on the main thread (the browser may still decode elsewhere). */
export async function decodeOnMainThread(blob: Blob): Promise<Decoded> {
  return fromBitmap(await createImageBitmap(blob));
}

const WORKER_SOURCE = `
self.onmessage = async (event) => {
  const { id, blob, size } = event.data;
  try {
    const bitmap = await createImageBitmap(blob, size);
    self.postMessage({ id, bitmap }, [bitmap]);
  } catch (error) {
    self.postMessage({ id, error: String(error) });
  }
};
`;

/** A worker that has not answered at all after this long is taken as broken. */
export const WORKER_START_TIMEOUT_MS = 5000;
/** One decode in a working worker may take this long before it is redone elsewhere. */
export const WORKER_DECODE_TIMEOUT_MS = 60000;

/** The parts of the Worker API the decoder uses (tests pass a stand-in). */
export interface WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
}

export interface WorkerDecoderOptions {
  /** Makes the worker; by default a dedicated worker from a string. */
  readonly create?: () => WorkerLike;
  /** Where decodes go when the worker cannot be used. Default the main thread. */
  readonly fallback?: DecodeFn;
  /** Gives the size asked for, and not the file's own. Default false. */
  readonly resize?: boolean;
  readonly startTimeoutMs?: number;
  readonly decodeTimeoutMs?: number;
}

/**
 * A decoder that runs createImageBitmap in a dedicated worker. The worker is
 * made from a string, so it needs no separate file in any build. If the worker
 * cannot be made, reports an error, or does not answer at all within
 * startTimeoutMs (a content security policy that forbids blob: workers, for
 * example), every waiting and later decode goes to the fallback instead; a
 * single decode that takes longer than decodeTimeoutMs is redone there too.
 */
export function workerDecoder(options: WorkerDecoderOptions = {}): {
  decode: DecodeFn;
  dispose(): void;
  readonly broken: boolean;
} {
  const fallback: DecodeFn = options.fallback ?? ((blob) => decodeOnMainThread(blob));
  const startTimeout = options.startTimeoutMs ?? WORKER_START_TIMEOUT_MS;
  const decodeTimeout = options.decodeTimeoutMs ?? WORKER_DECODE_TIMEOUT_MS;
  let worker: WorkerLike | null = null;
  let url = "";
  let next = 0;
  let broken = false;
  let answered = false;
  interface Waiting {
    readonly blob: Blob;
    readonly width: number;
    readonly height: number;
    readonly resolve: (d: Decoded) => void;
    readonly reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout> | undefined;
  }
  const waiting = new Map<number, Waiting>();
  const elsewhere = (entry: Waiting): void => {
    clearTimeout(entry.timer);
    fallback(entry.blob, entry.width, entry.height).then(entry.resolve, entry.reject);
  };
  const giveUp = (): void => {
    broken = true;
    worker?.terminate();
    worker = null;
    const list = [...waiting.values()];
    waiting.clear();
    for (const entry of list) elsewhere(entry);
  };
  const start = (): WorkerLike | null => {
    if (worker || broken) return worker;
    try {
      if (options.create) worker = options.create();
      else {
        url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
        worker = new Worker(url) as unknown as WorkerLike;
      }
    } catch {
      giveUp();
      return null;
    }
    worker.onerror = () => giveUp();
    worker.onmessage = (event: MessageEvent) => {
      answered = true;
      const { id, bitmap, error } = event.data as {
        id: number;
        bitmap?: ImageBitmap;
        error?: string;
      };
      const entry = waiting.get(id);
      waiting.delete(id);
      if (!entry) {
        bitmap?.close();
        return;
      }
      clearTimeout(entry.timer);
      if (bitmap) entry.resolve(fromBitmap(bitmap));
      else entry.reject(new Error(error ?? "decode failed"));
    };
    return worker;
  };
  return {
    get broken() {
      return broken;
    },
    decode(blob, width, height) {
      if (broken) return fallback(blob, width, height);
      const id = next++;
      return new Promise<Decoded>((resolve, reject) => {
        const entry: Waiting = { blob, width, height, resolve, reject, timer: undefined };
        waiting.set(id, entry);
        const w = start();
        if (!w) return; // giveUp() has sent it elsewhere
        entry.timer = setTimeout(
          () => {
            if (!waiting.has(id)) return;
            if (!answered) giveUp();
            else {
              waiting.delete(id);
              elsewhere(entry);
            }
          },
          answered ? decodeTimeout : startTimeout,
        );
        const size = options.resize ? resizeTo(width, height) : undefined;
        w.postMessage({ id, blob, size });
      });
    },
    dispose() {
      worker?.terminate();
      worker = null;
      if (url) URL.revokeObjectURL(url);
      for (const entry of waiting.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error("disposed"));
      }
      waiting.clear();
    },
  };
}

const resizeTo = (width: number, height: number): ImageBitmapOptions => ({
  resizeWidth: width,
  resizeHeight: height,
  resizeQuality: "medium",
});

/**
 * Decodes what ImageDecoder gets wrong (`imageDecoderKeepsColours`), at the size
 * asked for as it does: in a worker, but on the main thread in a page without an
 * origin of its own, as one opened from a disk (the standalone player): WebKit
 * lets it start no worker made from a string.
 */
function decoderBesideImageDecoder(): { decode: DecodeFn; dispose(): void } {
  const onMainThread: DecodeFn = async (blob, width, height) =>
    fromBitmap(await createImageBitmap(blob, resizeTo(width, height)));
  if (self.origin === "null") return { decode: onMainThread, dispose: () => {} };
  return workerDecoder({ resize: true, fallback: onMainThread });
}

/** A version the cache can decode: a stored level, at its own or a reduced size. */
export interface Version {
  /** Index of the stored level that is decoded. */
  readonly level: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The versions of an image the cache can produce, smallest first. With a decoder
 * that decodes at reduced size, the original also offers halves, quarters and so
 * on that are larger than the largest reduced level.
 */
export function versionsOf(
  levels: readonly ImageLevel[],
  reducedDecode: boolean,
): Version[] {
  const out: Version[] = levels.map((l, level) => ({
    level,
    width: l.width,
    height: l.height,
  }));
  if (levels.length === 0) return out;
  const original = levels.length - 1;
  const scalable = levels[original]!.scalable === true;
  if (scalable) {
    // A vector original is drawn at any size: also at twice, four times ... its
    // natural size, up to MAX_SCALABLE_SIDE, so it stays sharp when zoomed in.
    const { width, height } = levels[original]!;
    for (let f = 2; Math.max(width, height) * f <= MAX_SCALABLE_SIDE; f *= 2) {
      out.push({ level: original, width: width * f, height: height * f });
    }
  }
  if (!reducedDecode && !scalable) return out;
  const { width, height } = levels[original]!;
  const largestReduced = original > 0 ? levels[original - 1]!.width : 0;
  const extra: Version[] = [];
  for (let f = 2; width / f > largestReduced && width / f >= 1; f *= 2) {
    extra.push({
      level: original,
      width: Math.max(1, Math.round(width / f)),
      height: Math.max(1, Math.round(height / f)),
    });
  }
  extra.reverse();
  out.splice(original, 0, ...extra);
  return out;
}

/**
 * Index of the version to use for an image drawn `pixels` device pixels wide:
 * the smallest that is at least that wide, else the largest.
 */
export function pickVersion(versions: readonly Version[], pixels: number): number {
  for (let i = 0; i < versions.length; i++) {
    if (versions[i]!.width >= pixels) return i;
  }
  return versions.length - 1;
}

interface Slot {
  decoded: Decoded | null;
  pending: boolean;
  /** The last decode failed; tried again from retryAt on. */
  failed: boolean;
  retryAt: number;
  retryDelay: number;
  lastUsed: number;
  bytes: number;
  /** Kept outside the byte budget: the smallest version, if it is small. */
  kept: boolean;
}

/**
 * The smallest version of an image is kept outside the byte budget only up to
 * this many pixels (512 by 512, 1 MB decoded): a larger smallest version (an
 * image without reduced versions, decoded whole where the decoder cannot
 * reduce) counts like any other and may be closed.
 */
export const KEPT_PIXELS = 512 * 512;

/** An asset the source did not have; asked again from retryAt on. */
interface Missing {
  readonly missing: true;
  readonly retryAt: number;
  readonly retryDelay: number;
}

/** First wait before asking again for a missing image or a failed decode. */
export const RETRY_FIRST_MS = 1000;
/** Longest wait between tries; the wait doubles up to this. */
export const RETRY_MAX_MS = 60000;

interface Entry {
  readonly asset: string;
  /** Width of the stored original (the last level). */
  readonly originalWidth: number;
  readonly versions: readonly Version[];
  readonly slots: Slot[];
  /** Versions with a colour matrix, by `adjustedKey`. */
  readonly adjusted: Map<string, Adjusted>;
}

/** A version with a colour matrix applied, made from the decoded version `index`. */
interface Adjusted {
  readonly index: number;
  readonly key: string;
  /** Made at once on the main thread (a stand-in while a slider moves). */
  readonly now: boolean;
  decoded: Decoded | null;
  pending: boolean;
  /** The last try failed; tried again from retryAt on. */
  failed: boolean;
  retryAt: number;
  lastUsed: number;
  bytes: number;
}

/** A version with a colour matrix asked for, not yet made. */
interface AdjustWant {
  readonly entry: Entry;
  readonly index: number;
  readonly matrix: ColorMatrix;
  readonly key: string;
  /** When it was first asked for, for ADJUST_SETTLE_MS. */
  readonly since: number;
  frame: number;
}

function adjustedKey(index: number, matrixKey: string): string {
  return `${index}|${matrixKey}`;
}

/**
 * A version with a colour matrix is made in the worker only once the same
 * matrix has been asked for this long: a slider being dragged asks for a new
 * matrix at every pointer event, some 8 to 16 ms apart, and is followed by
 * the small version made at once; once it stands still (let go), the image
 * sharpens about a tenth of a second later. A choice, not measured.
 */
export const ADJUST_SETTLE_MS = 120;

/**
 * The most pixels a colour matrix is applied to on the main thread at once,
 * while the version drawn is made in the worker: 512 by 512 (a stored
 * version of 256 or 512 pixels; a larger decoded version is scaled down to
 * this first), a few milliseconds of a frame. A choice, not measured.
 */
export const ADJUST_NOW_PIXELS = 512 * 512;

/** Colour matrices applied in the worker at once. */
const ADJUST_IN_FLIGHT = 2;

/** What drawImage gets back from the cache. */
export type Pick =
  | { readonly state: "drawn"; readonly decoded: Decoded; readonly exact: boolean }
  | { readonly state: "loading" | "missing" };

/**
 * The rule for the decoded pixels kept (E29: a limit follows what the machine
 * has, here its screen): sixteen screens' worth of pixels at four bytes each,
 * at least 256 MiB and at most 1 GiB. A full-HD screen gets the floor; a 4K
 * screen 530 MB. The numbers are a starting point, to be checked against the
 * users' measurements in the desktop app (docs/adr/0039-desktop-integration.md);
 * not measured.
 */
export const IMAGE_BUDGET = {
  screens: 16,
  min: 256 * 2 ** 20,
  max: 2 ** 30,
  /** Without a screen to go by (tests, workers): the budget before the rule. */
  fallback: 384 * 2 ** 20,
} as const;

/** The image budget for a screen of `width` by `height` CSS pixels at `pixelRatio`. */
export function imageBudgetFor(
  screen: { readonly width: number; readonly height: number } | undefined,
  pixelRatio = 1,
): number {
  if (screen === undefined || !(screen.width > 0) || !(screen.height > 0))
    return IMAGE_BUDGET.fallback;
  const pixels = screen.width * screen.height * Math.max(1, pixelRatio) ** 2;
  return Math.min(
    IMAGE_BUDGET.max,
    Math.max(IMAGE_BUDGET.min, pixels * 4 * IMAGE_BUDGET.screens),
  );
}

export interface ImageCacheOptions {
  readonly decoder?: DecoderKind;
  /** A decode function of one's own (tests); overrides `decoder`. */
  readonly decode?: DecodeFn;
  /** How SVG is decoded (tests); default `decode` if given, else `decodeSvg`. */
  readonly decodeSvg?: DecodeFn;
  /** Whether `decode` decodes at reduced size. */
  readonly reducedDecode?: boolean;
  /** Bytes of decoded pixels kept, besides the smallest version of each image. */
  readonly budgetBytes?: number;
  /** Decodes running at once. */
  readonly maxInFlight?: number;
  /** Called when a decode finished, so the host can draw again. */
  readonly onChange?: () => void;
  /** Clock for the retry waits, in milliseconds (tests). Default performance.now. */
  readonly now?: () => number;
  /**
   * How a colour matrix is applied to the version drawn (tests); default in
   * a worker, else on the main thread.
   */
  readonly adjust?: AdjustFn;
  /**
   * How a colour matrix is applied at once to a small version (tests);
   * default `adjustNow`. Null where it cannot be.
   */
  readonly adjustNow?: (
    decoded: Decoded,
    matrix: ColorMatrix,
    maxPixels?: number,
  ) => Decoded | null;
}

export interface ImageCacheStats {
  decodes: number;
  failures: number;
  evictions: number;
  decodedBytes: number;
  peakDecodedBytes: number;
  /** Decodes of an original at full size. */
  originalDecodes: number;
  /**
   * Decodes of an original at any size (an original decoded at reduced size
   * included): what opening a document with stored reduced versions must not do.
   */
  originalLevelDecodes: number;
  /** Versions with a colour matrix made in the worker (or its stand-in). */
  adjusts: number;
  /** Versions with a colour matrix made at once on the main thread. */
  adjustsNow: number;
}

export class ImageCache {
  readonly #source: ImageSource;
  readonly #decode: DecodeFn;
  readonly #reduced: boolean;
  readonly #budget: number;
  readonly #maxInFlight: number;
  readonly #onChange: (() => void) | undefined;
  readonly #dispose: (() => void) | undefined;
  readonly #decodeSvg: DecodeFn;
  readonly #entries = new Map<string, Entry | Missing>();
  readonly #now: () => number;
  readonly #wants = new Map<
    Slot,
    { entry: Entry; index: number; frame: number; pixels: number }
  >();
  readonly #adjustWants = new Map<Adjusted, AdjustWant>();
  readonly #adjust: AdjustFn;
  readonly #adjustNow: (
    decoded: Decoded,
    matrix: ColorMatrix,
    maxPixels?: number,
  ) => Decoded | null;
  readonly #disposeAdjust: (() => void) | undefined;
  #adjustTimer: ReturnType<typeof setTimeout> | undefined;
  #adjusterKind: () => "worker" | "main" | "unused" | "custom" = () => "custom";
  #adjustInFlight = 0;
  #frame = 0;
  #inFlight = 0;
  #bytes = 0;
  #disposed = false;
  readonly stats: ImageCacheStats = {
    decodes: 0,
    failures: 0,
    evictions: 0,
    decodedBytes: 0,
    peakDecodedBytes: 0,
    originalDecodes: 0,
    originalLevelDecodes: 0,
    adjusts: 0,
    adjustsNow: 0,
  };
  readonly decoderKind: DecoderKind | "custom";

  constructor(source: ImageSource, options: ImageCacheOptions = {}) {
    this.#source = source;
    const g = globalThis as {
      screen?: { width: number; height: number };
      devicePixelRatio?: number;
    };
    this.#budget = options.budgetBytes ?? imageBudgetFor(g.screen, g.devicePixelRatio);
    this.#maxInFlight = options.maxInFlight ?? 3;
    this.#onChange = options.onChange;
    this.#now = options.now ?? (() => performance.now());
    this.#decodeSvg = options.decodeSvg ?? options.decode ?? decodeSvg;
    this.#adjustNow = options.adjustNow ?? adjustNow;
    if (options.adjust) {
      this.#adjust = options.adjust;
      this.#disposeAdjust = undefined;
    } else {
      // The worker is made on first use, so images without a matrix never start it.
      let adjuster: ReturnType<typeof workerAdjuster> | null = null;
      this.#adjust = (decoded, matrix) =>
        (adjuster ??= workerAdjuster()).adjust(decoded, matrix);
      this.#disposeAdjust = () => adjuster?.dispose();
      this.#adjusterKind = () => adjuster?.kind ?? "unused";
    }
    if (options.decode) {
      this.#decode = options.decode;
      this.#reduced = options.reducedDecode ?? false;
      this.decoderKind = "custom";
      this.#dispose = undefined;
    } else {
      const kind = options.decoder ?? defaultDecoderKind();
      this.decoderKind = kind;
      if (kind === "imagedecoder") {
        // Made on first use: only where ImageDecoder is wrong about transparency.
        let other: ReturnType<typeof decoderBesideImageDecoder> | null = null;
        this.#decode = async (blob, width, height) => {
          if (await imageDecoderIsRightFor(blob.type))
            return decodeWithImageDecoder(blob, width, height);
          if (this.#disposed) throw new Error("disposed");
          other ??= decoderBesideImageDecoder();
          return other.decode(blob, width, height);
        };
        this.#reduced = true;
        this.#dispose = () => other?.dispose();
      } else if (kind === "worker") {
        const worker = workerDecoder();
        this.#decode = worker.decode;
        this.#reduced = false;
        this.#dispose = () => worker.dispose();
      } else {
        this.#decode = (blob) => decodeOnMainThread(blob);
        this.#reduced = false;
        this.#dispose = undefined;
      }
    }
  }

  #entry(asset: string): Entry | null {
    const known = this.#entries.get(asset);
    if (known && !("missing" in known)) return known;
    const now = this.#now();
    if (known && now < known.retryAt) return null;
    const levels = this.#source.levels(asset);
    if (!levels || levels.length === 0) {
      // Not there (yet): ask again later, waiting longer each time. forget()
      // asks again at once.
      const delay = known ? Math.min(known.retryDelay * 2, RETRY_MAX_MS) : RETRY_FIRST_MS;
      this.#entries.set(asset, {
        missing: true,
        retryAt: now + delay,
        retryDelay: delay,
      });
      return null;
    }
    const versions = versionsOf(levels, this.#reduced);
    const entry: Entry = {
      asset,
      originalWidth: levels[levels.length - 1]!.width,
      versions,
      slots: versions.map(() => ({
        decoded: null,
        pending: false,
        failed: false,
        retryAt: 0,
        retryDelay: 0,
        lastUsed: -1,
        bytes: 0,
        kept: false,
      })),
      adjusted: new Map(),
    };
    this.#entries.set(asset, entry);
    return entry;
  }

  /** True if the slot may be decoded now (never failed, or its wait is over). */
  #mayTry(slot: Slot): boolean {
    return !slot.failed || this.#now() >= slot.retryAt;
  }

  /** Call at the start of each frame. */
  beginFrame(): void {
    this.#frame++;
  }

  /**
   * The best decoded version for an image drawn `pixels` device pixels wide (the
   * width of the whole image on screen, not of a crop), and a request for the
   * right one if it is missing. With a colour matrix that changes something,
   * the version with the matrix applied (see `#pickAdjusted`).
   */
  pick(asset: string, pixels: number, matrix?: ColorMatrix): Pick {
    const entry = this.#entry(asset);
    if (!entry) return { state: "missing" };
    const base = this.#pickBase(entry, pixels);
    if (matrix === undefined || isIdentityMatrix(matrix) || base.state !== "drawn")
      return base.pick;
    return this.#pickAdjusted(entry, base, matrix);
  }

  /**
   * The version with `matrix` applied of the decoded version `base` gives:
   * that, if made; else it is asked for (made in the worker once it has been
   * asked for ADJUST_SETTLE_MS), and meanwhile the nearest version with the
   * same matrix is drawn, or one made at once from the smallest decoded
   * version, or as a last resort the version without the matrix.
   */
  #pickAdjusted(
    entry: Entry,
    base: { readonly index: number; readonly pick: Pick & { readonly state: "drawn" } },
    matrix: ColorMatrix,
  ): Pick {
    const matrixKey = colorMatrixKey(matrix);
    const key = adjustedKey(base.index, matrixKey);
    let adjusted = entry.adjusted.get(key);
    if (adjusted?.decoded) {
      adjusted.lastUsed = this.#frame;
      return { state: "drawn", decoded: adjusted.decoded, exact: base.pick.exact };
    }
    if (adjusted === undefined) {
      adjusted = {
        index: base.index,
        key,
        now: false,
        decoded: null,
        pending: false,
        failed: false,
        retryAt: 0,
        lastUsed: this.#frame,
        bytes: 0,
      };
      entry.adjusted.set(key, adjusted);
    }
    if (adjusted.failed && this.#now() >= adjusted.retryAt) adjusted.failed = false;
    if (!adjusted.pending && !adjusted.failed) {
      const want = this.#adjustWants.get(adjusted);
      if (want) want.frame = this.#frame;
      else
        this.#adjustWants.set(adjusted, {
          entry,
          index: base.index,
          matrix,
          key: matrixKey,
          since: this.#now(),
          frame: this.#frame,
        });
    }
    // Another version with the same matrix, the nearest in size, larger first.
    let best: Adjusted | null = null;
    for (const other of entry.adjusted.values()) {
      if (!other.decoded || !other.key.endsWith(`|${matrixKey}`)) continue;
      const d = other.index - base.index;
      const bestD = best === null ? Infinity : best.index - base.index;
      const better =
        best === null ||
        Math.abs(d) < Math.abs(bestD) ||
        (Math.abs(d) === Math.abs(bestD) && d > bestD);
      if (better) best = other;
    }
    if (best !== null) {
      best.lastUsed = this.#frame;
      return { state: "drawn", decoded: best.decoded!, exact: false };
    }
    // Made at once from the smallest decoded version; one larger than
    // ADJUST_NOW_PIXELS is scaled down first (kept apart, as version -1).
    for (let i = 0; i < entry.slots.length; i++) {
      const slot = entry.slots[i]!;
      if (!slot.decoded) continue;
      const small = slot.decoded.width * slot.decoded.height <= ADJUST_NOW_PIXELS;
      const now = this.#makeNow(entry, small ? i : -1, slot.decoded, matrix, matrixKey);
      if (now !== null) {
        slot.lastUsed = this.#frame;
        return {
          state: "drawn",
          decoded: now,
          exact: small && i === base.index && base.pick.exact,
        };
      }
      break;
    }
    return { ...base.pick, exact: false };
  }

  /**
   * Applies a matrix at once to a decoded version (scaled down to
   * ADJUST_NOW_PIXELS), and keeps the result as version `index`.
   */
  #makeNow(
    entry: Entry,
    index: number,
    decoded: Decoded,
    matrix: ColorMatrix,
    matrixKey: string,
  ): Decoded | null {
    let made: Decoded | null;
    try {
      made = this.#adjustNow(decoded, matrix, ADJUST_NOW_PIXELS);
    } catch {
      made = null;
    }
    if (made === null) return null;
    const key = adjustedKey(index, matrixKey);
    const old = entry.adjusted.get(key);
    // One made in the worker may be on its way; it is dropped when it comes.
    if (old) this.#adjustWants.delete(old);
    // Those made at once for matrices no longer drawn (a slider's earlier
    // values) go, rather than wait for the budget.
    for (const other of [...entry.adjusted.values()]) {
      if (!other.now || !other.decoded || other.lastUsed >= this.#frame - 1) continue;
      other.decoded.close();
      entry.adjusted.delete(other.key);
      this.#bytes -= other.bytes;
      this.stats.decodedBytes -= other.bytes;
    }
    const adjusted: Adjusted = {
      index,
      key,
      now: true,
      decoded: made,
      pending: false,
      failed: false,
      retryAt: 0,
      lastUsed: this.#frame,
      bytes: made.width * made.height * 4,
    };
    entry.adjusted.set(key, adjusted);
    this.#bytes += adjusted.bytes;
    this.stats.adjustsNow++;
    this.stats.decodedBytes += adjusted.bytes;
    this.stats.peakDecodedBytes = Math.max(
      this.stats.peakDecodedBytes,
      this.stats.decodedBytes,
    );
    return made;
  }

  /** The best decoded version without a matrix, and which one it is. */
  #pickBase(
    entry: Entry,
    pixels: number,
  ):
    | {
        readonly state: "drawn";
        readonly index: number;
        readonly pick: Pick & { readonly state: "drawn" };
      }
    | { readonly state: "loading" | "missing"; readonly pick: Pick } {
    let wanted = pickVersion(entry.versions, pixels);
    // A version that failed gives way to the nearest one that has not, larger
    // ones first, so a stored version that does not decode never leaves the
    // image loading (it is tried again only when all have failed).
    if (entry.slots[wanted]!.failed) {
      for (let d = 1; d < entry.slots.length; d++) {
        const larger = entry.slots[wanted + d];
        const smaller = entry.slots[wanted - d];
        if (larger !== undefined && !larger.failed) {
          wanted += d;
          break;
        }
        if (smaller !== undefined && !smaller.failed) {
          wanted -= d;
          break;
        }
      }
    }
    const slot = entry.slots[wanted]!;
    if (slot.decoded) {
      slot.lastUsed = this.#frame;
      return {
        state: "drawn",
        index: wanted,
        pick: { state: "drawn", decoded: slot.decoded, exact: true },
      };
    }
    if (this.#mayTry(slot)) this.#want(entry, wanted, pixels);
    // Nearest decoded version, preferring larger ones.
    for (let d = 1; d < entry.slots.length; d++) {
      for (const i of [wanted + d, wanted - d]) {
        const other = entry.slots[i];
        if (other?.decoded) {
          other.lastUsed = this.#frame;
          return {
            state: "drawn",
            index: i,
            pick: { state: "drawn", decoded: other.decoded, exact: false },
          };
        }
      }
    }
    if (entry.slots.every((s) => s.failed && !s.pending))
      return { state: "missing", pick: { state: "missing" } };
    return { state: "loading", pick: { state: "loading" } };
  }

  #want(entry: Entry, index: number, pixels: number): void {
    const slot = entry.slots[index]!;
    if (slot.pending) return;
    const want = this.#wants.get(slot);
    if (want) {
      want.frame = this.#frame;
      want.pixels = pixels;
    } else this.#wants.set(slot, { entry, index, frame: this.#frame, pixels });
  }

  /** Call at the end of each frame: starts decodes for what this frame wanted. */
  endFrame(): void {
    // Versions that stood in for others while those loaded may now be idle.
    if (this.#bytes > this.#budget) this.#evict();
    for (const [slot, want] of this.#wants) {
      if (want.frame < this.#frame - 1) this.#wants.delete(slot);
    }
    while (this.#inFlight < this.#maxInFlight && this.#wants.size > 0) {
      let best: { slot: Slot; frame: number; pixels: number } | null = null;
      for (const [slot, want] of this.#wants) {
        if (
          !best ||
          want.frame > best.frame ||
          (want.frame === best.frame && want.pixels > best.pixels)
        )
          best = { slot, frame: want.frame, pixels: want.pixels };
      }
      if (!best) break;
      const want = this.#wants.get(best.slot)!;
      this.#wants.delete(best.slot);
      void this.#load(want.entry, want.index);
    }
    this.#startAdjusts();
  }

  /**
   * Starts the colour matrices asked for in this frame or the one before
   * that have been asked for ADJUST_SETTLE_MS; for the others, draws again
   * when they will have been.
   */
  #startAdjusts(): void {
    const now = this.#now();
    let soonest = Infinity;
    for (const [adjusted, want] of this.#adjustWants) {
      if (want.frame < this.#frame - 1 || !this.#entryCurrent(want.entry)) {
        this.#adjustWants.delete(adjusted);
        // Never made and no longer asked for: not kept.
        if (!adjusted.decoded && !adjusted.pending)
          want.entry.adjusted.delete(adjusted.key);
        continue;
      }
      if (this.#adjustInFlight >= ADJUST_IN_FLIGHT) continue;
      const wait = want.since + ADJUST_SETTLE_MS - now;
      if (wait > 0) {
        soonest = Math.min(soonest, wait);
        continue;
      }
      this.#adjustWants.delete(adjusted);
      void this.#makeAdjusted(want, adjusted);
    }
    if (soonest < Infinity && this.#adjustTimer === undefined && !this.#disposed)
      this.#adjustTimer = setTimeout(() => {
        this.#adjustTimer = undefined;
        this.#onChange?.();
      }, soonest);
  }

  #entryCurrent(entry: Entry): boolean {
    return !this.#disposed && this.#entries.get(entry.asset) === entry;
  }

  async #makeAdjusted(want: AdjustWant, adjusted: Adjusted): Promise<void> {
    const source = want.entry.slots[want.index]!.decoded;
    if (source === null) return;
    adjusted.pending = true;
    this.#adjustInFlight++;
    try {
      const made = await this.#adjust(source, want.matrix);
      // Dropped meanwhile (forgotten, or replaced by one made at once).
      if (
        !this.#entryCurrent(want.entry) ||
        want.entry.adjusted.get(adjusted.key) !== adjusted
      ) {
        made.close();
        return;
      }
      adjusted.decoded = made;
      adjusted.lastUsed = this.#frame;
      adjusted.bytes = made.width * made.height * 4;
      this.#bytes += adjusted.bytes;
      this.stats.adjusts++;
      this.stats.decodedBytes += adjusted.bytes;
      this.stats.peakDecodedBytes = Math.max(
        this.stats.peakDecodedBytes,
        this.stats.decodedBytes,
      );
      this.#evict();
      this.#onChange?.();
    } catch {
      // Not made: the smaller one or the one without the matrix stays drawn,
      // and it is tried again after a while.
      adjusted.failed = true;
      adjusted.retryAt = this.#now() + RETRY_FIRST_MS;
      this.stats.failures++;
    } finally {
      adjusted.pending = false;
      this.#adjustInFlight--;
    }
  }

  /** Where the versions with a colour matrix are made (for checks). */
  get adjusterKind(): "worker" | "main" | "unused" | "custom" {
    return this.#adjusterKind();
  }

  /** True while decodes or colour matrices run or wait, or the source finds out versions. */
  get busy(): boolean {
    return (
      this.#inFlight > 0 ||
      this.#wants.size > 0 ||
      this.#adjustInFlight > 0 ||
      this.#adjustWants.size > 0 ||
      this.#source.busy?.() === true
    );
  }

  /** Decodes the smallest version of each asset (for a viewer that opens a document). */
  async preload(assets: Iterable<string>, concurrency = 4): Promise<void> {
    const queue: Entry[] = [];
    for (const asset of assets) {
      const entry = this.#entry(asset);
      if (entry) queue.push(entry);
    }
    const run = async (): Promise<void> => {
      for (let entry = queue.shift(); entry; entry = queue.shift())
        await this.#load(entry, 0);
    };
    await Promise.all(Array.from({ length: concurrency }, run));
  }

  /** Resolves when no decode is running or waiting and the source is not busy. */
  async settle(): Promise<void> {
    let learning = false;
    while (this.busy && !this.#disposed) {
      if (this.#source.busy?.() === true) learning = true;
      this.endFrame();
      await new Promise((r) => setTimeout(r, 10));
    }
    // Assets the source found out about meanwhile are asked for again at
    // once, not after the wait of one that is missing.
    if (learning)
      for (const [asset, entry] of this.#entries)
        if ("missing" in entry) this.#entries.delete(asset);
  }

  async #load(entry: Entry, index: number): Promise<void> {
    const slot = entry.slots[index]!;
    if (slot.decoded || slot.pending || !this.#mayTry(slot)) return;
    const version = entry.versions[index]!;
    slot.pending = true;
    this.#inFlight++;
    // forget() may drop the entry while this runs; then the result is not kept.
    const current = (): boolean =>
      !this.#disposed && this.#entries.get(entry.asset) === entry;
    try {
      const blob = await this.#source.blob(entry.asset, version.level);
      if (!current()) return;
      // SVG needs an image element, which neither ImageDecoder nor a worker has.
      const decoded =
        blob.type === SVG_TYPE
          ? await this.#decodeSvg(blob, version.width, version.height)
          : await this.#decode(blob, version.width, version.height);
      if (!current()) {
        decoded.close();
        return;
      }
      slot.failed = false;
      const original = entry.versions[entry.versions.length - 1]!.level;
      if (version.level === original) {
        this.stats.originalLevelDecodes++;
        if (version.width === entry.originalWidth) this.stats.originalDecodes++;
      }
      slot.decoded = decoded;
      slot.lastUsed = this.#frame;
      slot.bytes = decoded.width * decoded.height * 4;
      slot.kept = index === 0 && decoded.width * decoded.height <= KEPT_PIXELS;
      if (!slot.kept) this.#bytes += slot.bytes;
      this.stats.decodes++;
      this.stats.decodedBytes += slot.bytes;
      this.stats.peakDecodedBytes = Math.max(
        this.stats.peakDecodedBytes,
        this.stats.decodedBytes,
      );
      this.#evict();
      this.#onChange?.();
    } catch {
      if (!current()) return;
      // Try again later, waiting longer each time.
      slot.retryDelay = slot.failed
        ? Math.min(slot.retryDelay * 2, RETRY_MAX_MS)
        : RETRY_FIRST_MS;
      slot.retryAt = this.#now() + slot.retryDelay;
      slot.failed = true;
      this.stats.failures++;
      try {
        this.#source.failed?.(entry.asset, version.level);
      } catch {
        // A source that throws here changes nothing for drawing.
      }
      this.#onChange?.();
    } finally {
      slot.pending = false;
      this.#inFlight--;
    }
  }

  #evict(): void {
    while (this.#bytes > this.#budget) {
      let victim: Slot | Adjusted | null = null;
      let owner: Entry | null = null;
      for (const entry of this.#entries.values()) {
        if ("missing" in entry) continue;
        for (let i = 0; i < entry.slots.length; i++) {
          const slot = entry.slots[i]!;
          if (slot.kept || !slot.decoded || slot.lastUsed >= this.#frame) continue;
          if (!victim || slot.lastUsed < victim.lastUsed) {
            victim = slot;
            owner = entry;
          }
        }
        for (const adjusted of entry.adjusted.values()) {
          if (!adjusted.decoded || adjusted.lastUsed >= this.#frame) continue;
          if (!victim || adjusted.lastUsed < victim.lastUsed) {
            victim = adjusted;
            owner = entry;
          }
        }
      }
      if (!victim) return;
      victim.decoded!.close();
      victim.decoded = null;
      if ("key" in victim) owner?.adjusted.delete(victim.key);
      this.#bytes -= victim.bytes;
      this.stats.decodedBytes -= victim.bytes;
      this.stats.evictions++;
    }
  }

  /**
   * Forgets everything about an asset: its decoded versions are closed, a
   * decode still running for it is dropped when it ends, and a record that it
   * was missing or failed is cleared, so the next frame asks the source again.
   * Call it when an asset's bytes arrive, change or go away (the renderer's
   * imagesChanged() does).
   */
  forget(asset: string): void {
    const entry = this.#entries.get(asset);
    if (entry && !("missing" in entry)) {
      for (let i = 0; i < entry.slots.length; i++) {
        const slot = entry.slots[i]!;
        if (slot.decoded) {
          slot.decoded.close();
          if (!slot.kept) this.#bytes -= slot.bytes;
          this.stats.decodedBytes -= slot.bytes;
        }
        this.#wants.delete(slot);
      }
      for (const adjusted of entry.adjusted.values()) {
        this.#adjustWants.delete(adjusted);
        if (adjusted.decoded) {
          adjusted.decoded.close();
          this.#bytes -= adjusted.bytes;
          this.stats.decodedBytes -= adjusted.bytes;
        }
      }
      entry.adjusted.clear();
    }
    this.#entries.delete(asset);
  }

  dispose(): void {
    this.#disposed = true;
    for (const entry of this.#entries.values()) {
      if ("missing" in entry) continue;
      for (const slot of entry.slots) slot.decoded?.close();
      for (const adjusted of entry.adjusted.values()) adjusted.decoded?.close();
    }
    this.#entries.clear();
    this.#wants.clear();
    this.#adjustWants.clear();
    clearTimeout(this.#adjustTimer);
    this.#dispose?.();
    this.#disposeAdjust?.();
  }
}
