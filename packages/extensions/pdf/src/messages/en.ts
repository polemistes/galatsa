// SPDX-License-Identifier: GPL-3.0-or-later

// Text of the PDF importer (namespace "galatsa.pdf").

import type nb from "./nb.ts";

export default {
  importer: "PDF files",
  "file-type": "PDF document",
  "notice.password":
    "“{name}” is protected by a password and cannot be inserted. Save a copy without a password and try again.",
  "notice.damaged": "“{name}” could not be read as a PDF file.",
  "notice.empty": "“{name}” has no pages.",
  "notice.page-failed": "Page {page} of “{name}” could not be drawn and was left out.",
  "notice.too-many": "“{name}” has {count} pages. Only the first {limit} were inserted.",
  "notice.not-drawn": "PDF files cannot be inserted here: this browser cannot draw them.",
} satisfies Record<keyof typeof nb, string>;
