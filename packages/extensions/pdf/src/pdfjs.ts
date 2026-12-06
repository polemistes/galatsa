// SPDX-License-Identifier: GPL-3.0-or-later

// Drawing a PDF's pages with pdf.js (Mozilla's PDF reader, Apache-2.0; the
// npm package pdfjs-dist). Loaded only when a PDF is imported, never at the
// start or in the player: index.ts imports this module with import().
//
// pdf.js reads the file in a worker of its own and draws on a canvas here.
// What it reads besides the file (character maps, standard fonts, image
// decoders, colour profiles) the program serves itself under pdfjs/
// (apps/web/pdf-resources), so no network is needed. Scripts in a PDF are
// never run: pdf.js runs them only in a viewer that asks for it, and the
// engine for them is not shipped. pdf.js 6 compiles no code at all (no
// `eval`, no `new Function`).

import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { Cancellation } from "@galatsa/extension-api/editing";
import {
  PdfDamagedError,
  PdfPasswordError,
  type DrawnPicture,
  type OpenedPdf,
} from "./read.ts";

/** Where the program serves what pdf.js reads besides the file. */
export const RESOURCE_DIR = "pdfjs/";

/** The longest side of a page's picture, in pixels: a 4K screen's width. */
export const PAGE_PIXELS = 3840;
/** The most pixels of a page's picture (12 MP): an A4 page at 3840 pixels high fits. */
export const PAGE_MAX_PIXELS = 12_000_000;

/** A JPEG is kept where it is smaller than the PNG: pages of photographs. */
const JPEG_QUALITY = 0.92;

function resourceUrl(dir: string): string {
  return new URL(`${RESOURCE_DIR}${dir}/`, document.baseURI).href;
}

function blob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b === null ? reject(new Error(`No ${type} of the page`)) : resolve(b)),
      type,
      quality,
    ),
  );
}

/** The pixel size of a page's picture: its longest side PAGE_PIXELS, within PAGE_MAX_PIXELS. */
export function pictureScale(width: number, height: number): number {
  const byside = PAGE_PIXELS / Math.max(width, height);
  const bypixels = Math.sqrt(PAGE_MAX_PIXELS / (width * height));
  return Math.min(byside, bypixels);
}

async function drawPage(
  page: PDFPageProxy,
  cancellation: Cancellation,
): Promise<DrawnPicture> {
  const natural = page.getViewport({ scale: 1 });
  const scale = pictureScale(natural.width, natural.height);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  try {
    const task = page.render({ canvas, viewport, background: "#ffffff" });
    const stop = cancellation.onCancel(() => task.cancel());
    try {
      await task.promise;
    } finally {
      stop();
    }
    const [png, jpeg] = await Promise.all([
      blob(canvas, "image/png"),
      blob(canvas, "image/jpeg", JPEG_QUALITY),
    ]);
    const kept = jpeg.size < png.size ? jpeg : png;
    return {
      width: natural.width,
      height: natural.height,
      bytes: new Uint8Array(await kept.arrayBuffer()),
      mediaType: kept === jpeg ? "image/jpeg" : "image/png",
      pixelWidth: canvas.width,
      pixelHeight: canvas.height,
    };
  } finally {
    page.cleanup();
    // The canvas's memory goes at once, not when it is collected.
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Opens a PDF with pdf.js. Throws PdfPasswordError or PdfDamagedError. */
export async function openPdf(
  bytes: Uint8Array,
  cancellation: Cancellation,
): Promise<OpenedPdf> {
  GlobalWorkerOptions.workerSrc = workerUrl;
  const task = getDocument({
    // pdf.js takes the bytes over to its worker: a copy, so the caller keeps them.
    data: bytes.slice(),
    enableXfa: false,
    cMapUrl: resourceUrl("cmaps"),
    cMapPacked: true,
    standardFontDataUrl: resourceUrl("standard_fonts"),
    wasmUrl: resourceUrl("wasm"),
    iccUrl: resourceUrl("iccs"),
    stopAtErrors: false,
  });
  // No `onPassword`: pdf.js then refuses a file with a password
  // (PasswordException), and the user is told.
  const stop = cancellation.onCancel(() => void task.destroy());
  let pdf: PDFDocumentProxy;
  try {
    pdf = await task.promise;
  } catch (error) {
    if (cancellation.cancelled) throw error;
    const name = error instanceof Error ? error.name : "";
    if (name === "PasswordException") throw new PdfPasswordError();
    throw new PdfDamagedError(error);
  } finally {
    stop();
  }
  return {
    pages: pdf.numPages,
    async labels() {
      try {
        return await pdf.getPageLabels();
      } catch {
        return null;
      }
    },
    async draw(number) {
      const page = await pdf.getPage(number);
      return drawPage(page, cancellation);
    },
    close: () => task.destroy(),
  };
}
