// SPDX-License-Identifier: GPL-3.0-or-later

// Reading a PDF into slides (docs/adr/0054-import-svg-and-pdf.md): the pages
// are drawn one at a time, each stored as an image as soon as it is drawn,
// with the progress told page by page; a cancel stops between pages and
// inside one. What could not be done is told in notices. The drawing itself
// is pdf.js's (pdfjs.ts), given here as `open` so that the rest can be
// tested without a browser.

import type { Fragment } from "@galatsa/core";
import {
  buildFragment,
  throwIfCancelled,
  type Cancellation,
  type ImportContext,
  type Notice,
} from "@galatsa/extension-api/editing";
import type { Label } from "@galatsa/extension-api";
import { baseName, pagesFragment, type DrawnPage } from "./layout.ts";

/** A page drawn as a picture: its size in PDF units, and the picture's bytes. */
export interface DrawnPicture {
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array;
  readonly mediaType: "image/png" | "image/jpeg";
  readonly pixelWidth: number;
  readonly pixelHeight: number;
}

/** An open PDF. */
export interface OpenedPdf {
  readonly pages: number;
  /** The pages' labels, where the file gives them. */
  labels(): Promise<readonly (string | null)[] | null>;
  /** Draws a page (from 1). */
  draw(number: number): Promise<DrawnPicture>;
  close(): Promise<void>;
}

export type OpenPdf = (
  bytes: Uint8Array,
  cancellation: Cancellation,
) => Promise<OpenedPdf>;

/** The file has a password. */
export class PdfPasswordError extends Error {
  constructor() {
    super("The PDF has a password");
    this.name = "PdfPasswordError";
  }
}

/** The file could not be read as a PDF. */
export class PdfDamagedError extends Error {
  constructor(cause?: unknown) {
    super("The PDF could not be read", { cause });
    this.name = "PdfDamagedError";
  }
}

/**
 * The most pages one import takes: a frame and an image per page, within
 * the 2 000 elements the drawing was measured with (docs/adr/0004).
 */
export const MAX_PAGES = 1000;

/** True if the first bytes are a PDF's: "%PDF-" within the first 1024 bytes, as readers allow. */
export function isPdf(head: Uint8Array): boolean {
  const end = Math.min(head.length, 1024) - 5;
  for (let i = 0; i <= end; i++)
    if (
      head[i] === 0x25 &&
      head[i + 1] === 0x50 &&
      head[i + 2] === 0x44 &&
      head[i + 3] === 0x46 &&
      head[i + 4] === 0x2d
    )
      return true;
  return false;
}

/** A page's label where it says more than its number. */
function labelOf(
  labels: readonly (string | null)[] | null,
  number: number,
): string | undefined {
  const label = labels?.[number - 1];
  if (typeof label !== "string") return undefined;
  const trimmed = label.trim();
  return trimmed === "" || trimmed === String(number) ? undefined : trimmed;
}

/**
 * Reads a PDF into a fragment of slides. `label` makes the notices' labels
 * (the extension's namespace). Rejects with CancelledError when cancelled.
 */
export async function readPdf(
  source: { readonly name: string; bytes(): Promise<Uint8Array> },
  context: ImportContext,
  open: OpenPdf,
  label: (key: PdfNotice) => Label,
): Promise<{ fragment: Fragment; notices: Notice[] }> {
  const name = source.name;
  const empty = (notice: PdfNotice, values: Notice["values"] = { name }) => ({
    fragment: buildFragment([]),
    notices: [{ message: label(notice), values }],
  });
  context.progress(0);
  const bytes = await source.bytes();
  throwIfCancelled(context.cancellation);
  let pdf: OpenedPdf;
  try {
    pdf = await open(bytes, context.cancellation);
  } catch (error) {
    throwIfCancelled(context.cancellation);
    if (error instanceof PdfPasswordError) return empty("notice.password");
    if (error instanceof PdfDamagedError) return empty("notice.damaged");
    throw error;
  }
  try {
    throwIfCancelled(context.cancellation);
    if (pdf.pages < 1) return empty("notice.empty");
    const notices: Notice[] = [];
    const count = Math.min(pdf.pages, MAX_PAGES);
    if (pdf.pages > MAX_PAGES)
      notices.push({
        message: label("notice.too-many"),
        values: { name, count: pdf.pages, limit: MAX_PAGES },
      });
    const labels = await pdf.labels();
    const pages: DrawnPage[] = [];
    const base = baseName(name);
    for (let number = 1; number <= count; number++) {
      throwIfCancelled(context.cancellation);
      let picture: DrawnPicture;
      try {
        picture = await pdf.draw(number);
      } catch (error) {
        throwIfCancelled(context.cancellation);
        console.error(error);
        notices.push({
          message: label("notice.page-failed"),
          values: { name, page: number },
        });
        context.progress(number / count);
        continue;
      }
      throwIfCancelled(context.cancellation);
      const extension = picture.mediaType === "image/png" ? "png" : "jpg";
      const { id, info } = await context.assets.put(
        new Blob([picture.bytes as Uint8Array<ArrayBuffer>]),
        {
          mediaType: picture.mediaType,
          name: `${base}-${number}.${extension}`,
          width: picture.pixelWidth,
          height: picture.pixelHeight,
        },
      );
      const pageLabel = labelOf(labels, number);
      pages.push({
        number,
        ...(pageLabel !== undefined ? { label: pageLabel } : {}),
        width: picture.width,
        height: picture.height,
        asset: id,
        info,
      });
      context.progress(number / count);
    }
    throwIfCancelled(context.cancellation);
    return { fragment: pagesFragment(pages, base, context.view), notices };
  } finally {
    await pdf.close().catch(() => {});
  }
}

/** The keys of the notices `readPdf` gives. */
export type PdfNotice =
  | "notice.password"
  | "notice.damaged"
  | "notice.empty"
  | "notice.page-failed"
  | "notice.too-many";
