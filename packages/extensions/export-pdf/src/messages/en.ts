// SPDX-License-Identifier: GPL-3.0-or-later

// Text of the PDF export (namespace "galatsa.export-pdf").

export default {
  name: "PDF export",
  pdf: "The path as PDF",
  "pdf.description":
    "Save the path as a PDF: one page per slide, with an overview of the path first, and text that can be searched and copied",
  "file-type": "PDF document",
  images: "Pictures",
  "images.full": "Full quality",
  "images.optimized": "Optimised (sharp on large screens)",
  "images.small": "Small (sharp on a laptop)",
  overview: "An overview of the path first",
  map: "A small map on each page",
  between: "Pages between slides far apart",
  notes: "The notes under each slide",
  steps: "Slides shown one at a time",
  "steps.all": "One page with everything shown",
  "steps.each": "One page per step",
  "notice.nothing": "The path has no slides to export.",
  "notice.skipped":
    "{count, plural, one {# slide shows nothing and was left out.} other {# slides show nothing and were left out.}}",
};
