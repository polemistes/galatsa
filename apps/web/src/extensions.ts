// SPDX-License-Identifier: GPL-3.0-or-later

// The program's extensions: text, tables, charts, shapes, freehand strokes, images, maps, video and sound, paths and slides
// (routes), the PDF and PowerPoint importers, converting SVG images to shapes, and the exports (pictures as PNG and JPG, the presentation as an
// HTML file, the path as PDF, a copy to share). The shape, image, text and selection sketches are left out: the
// extensions replace three of them, and the editor's own selection tool
// (galatsa.select) is loaded first and is the default tool. In a file of its
// own, so that the tests of the whole program load the same list as the page.

import { chartExtension } from "@galatsa/extension-chart";
import { exportHtmlExtension } from "@galatsa/extension-export-html";
import { exportImageExtension } from "@galatsa/extension-export-image";
import { exportPdfExtension } from "@galatsa/extension-export-pdf";
import { freehandExtension } from "@galatsa/extension-freehand";
import { imageExtension } from "@galatsa/extension-image";
import { mapExtension } from "@galatsa/extension-map";
import { mediaExtension } from "@galatsa/extension-media";
import { pdfExtension } from "@galatsa/extension-pdf";
import { pptxExtension } from "@galatsa/extension-pptx";
import { routesExtension } from "@galatsa/extension-routes";
import { shareCopyExtension } from "@galatsa/extension-share-copy";
import { shapeExtension } from "@galatsa/extension-shape";
import { svgExtension } from "@galatsa/extension-svg";
import { tableExtension } from "@galatsa/extension-table";
import { textExtension } from "@galatsa/extension-text";

export const PROGRAM_EXTENSIONS = [
  textExtension,
  tableExtension,
  chartExtension,
  shapeExtension,
  freehandExtension,
  imageExtension,
  mapExtension,
  mediaExtension,
  pdfExtension,
  pptxExtension,
  svgExtension,
  routesExtension,
  exportImageExtension,
  exportHtmlExtension,
  exportPdfExtension,
  shareCopyExtension,
] as const;
