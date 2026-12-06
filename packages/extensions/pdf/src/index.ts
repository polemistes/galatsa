// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-pdf: the PDF importer (docs/adr/0054-import-svg-and-pdf.md).
// A PDF dropped, pasted or picked becomes slides: each page a frame the
// size of the page with the page drawn as an image in it, and a path
// through the frames in the pages' order, named after the file. An editing
// extension only: the player draws frames and images as ever.
//
// pdf.js, which draws the pages, is loaded the first time a PDF is imported
// (pdfjs.ts), so it is neither in the program's start nor in the player.

import {
  defineViewExtension,
  EXTENSION_API_VERSION,
  messageKey,
  type Label,
} from "@galatsa/extension-api";
import {
  defineEditExtension,
  type EditExtension,
  type ImporterDefinition,
} from "@galatsa/extension-api/editing";
import type { BundleKey } from "@galatsa/i18n";
import { pdfMessages } from "./messages/index.ts";
import { isPdf, readPdf, type OpenPdf } from "./read.ts";

export {
  isPdf,
  MAX_PAGES,
  PdfDamagedError,
  PdfPasswordError,
  readPdf,
  type DrawnPicture,
  type OpenedPdf,
  type OpenPdf,
} from "./read.ts";
export {
  baseName,
  pagePlaces,
  pageScale,
  pagesFragment,
  PAGE_FIT,
  PAGE_GAP,
} from "./layout.ts";
export { pdfMessages };

export const PDF_EXTENSION = "galatsa.pdf";
export const PDF_IMPORTER = `${PDF_EXTENSION}/files`;

export function pdfLabel(key: BundleKey<typeof pdfMessages>): Label {
  return messageKey(pdfMessages, key);
}

/** pdf.js, loaded when it is first needed. */
const openWithPdfjs: OpenPdf = async (bytes, cancellation) => {
  const { openPdf } = await import("./pdfjs.ts");
  return openPdf(bytes, cancellation);
};

/** The importer, drawing pages with `open` (pdf.js, unless a test gives another). */
export function pdfImporter(open: OpenPdf = openWithPdfjs): ImporterDefinition {
  return {
    name: "files",
    label: pdfLabel("importer"),
    quick: true,
    fileTypes: [
      {
        label: pdfLabel("file-type"),
        mediaTypes: ["application/pdf"],
        extensions: ["pdf"],
      },
    ],
    sniff: isPdf,
    read: (source, context) => readPdf(source, context, open, pdfLabel),
  };
}

export const pdfViewExtension = defineViewExtension({
  id: PDF_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [pdfMessages],
});

export const pdfExtension: EditExtension = defineEditExtension({
  view: pdfViewExtension,
  contributes: { importers: [pdfImporter()] },
});
