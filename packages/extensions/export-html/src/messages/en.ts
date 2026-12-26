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
  media: "Video and sound",
  "media.auto": "In the HTML file, or beside it when they are large",
  "media.page": "In the HTML file",
  "media.beside": "Beside the HTML file, in a folder",
  "notice.media-missing":
    "{count, plural, one {# video or sound file could not be read. The file shows its still picture.} other {# video and sound files could not be read. The file shows their still pictures.}}",
  "notice.media-beside":
    "Video and sound were too large to go into the HTML file, so they are beside it in the folder. Send and move the whole folder.",
  "images.small": "Small (sharp on a laptop)",
  "notice.missing":
    "{count, plural, one {# version of an image file could not be read and is missing from the file.} other {# versions of image files could not be read and are missing from the file.}}",
  "notice.data-missing":
    "{count, plural, one {The data of # map could not be read. The map is empty in the file.} other {The data of # maps could not be read. The maps are empty in the file.}}",
  "notice.no-fonts":
    "The program's fonts could not be read, so the file shows its text in the viewer's own fonts.",
};
