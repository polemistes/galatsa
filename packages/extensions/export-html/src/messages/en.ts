// SPDX-License-Identifier: GPL-3.0-or-later

// Text of the HTML export (namespace "galatsa.export-html").

export default {
  name: "HTML export",
  presentation: "Presentation as an HTML file",
  "presentation.description":
    "Save the whole presentation as one HTML file that opens in a web browser, without Galatsa and without a network",
  "file-type": "HTML file",
  images: "Image files",
  "images.full": "Full quality (the originals)",
  "images.optimized": "Optimised (sharp on large screens)",
  "images.small": "Small (sharp on a laptop)",
  "notice.missing":
    "{count, plural, one {# version of an image file could not be read and is missing from the file.} other {# versions of image files could not be read and are missing from the file.}}",
  "notice.no-fonts":
    "The program's fonts could not be read, so the file shows its text in the viewer's own fonts.",
};
