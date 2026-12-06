// SPDX-License-Identifier: GPL-3.0-or-later

// Text of the PowerPoint importer (namespace "galatsa.pptx").

import type nb from "./nb.ts";

export default {
  importer: "PowerPoint files",
  "file-type": "PowerPoint presentation",
  "file-type.old": "Older PowerPoint presentation",
  "notice.damaged": "“{name}” could not be read as a PowerPoint file.",
  "notice.not-pptx": "“{name}” is not a PowerPoint presentation.",
  "notice.old-format":
    "“{name}” is an older PowerPoint file (.ppt) or is protected by a password. Open it in PowerPoint or LibreOffice, save it as .pptx without a password, and try again.",
  "notice.empty": "“{name}” has no slides.",
  "notice.too-many":
    "“{name}” has {count} slides. Only the first {limit} were inserted, so that the presentation does not get too heavy to draw.",
  "notice.slide-failed": "Slide {slide} of “{name}” could not be read and was left out.",
  "notice.hidden":
    "Hidden slides of “{name}” were inserted as frames, but left out of the path ({count}).",
  "notice.fonts-sans":
    "Fonts from “{name}” that Galatsa does not have are shown in the program's sans-serif font: {fonts}.",
  "notice.fonts-serif":
    "Fonts from “{name}” that Galatsa does not have are shown in the program's serif font: {fonts}.",
  "notice.fonts-mono":
    "Fonts from “{name}” that Galatsa does not have are shown in the program's monospaced font: {fonts}.",
  "notice.levels": "Lists with several levels in “{name}” were made into one level.",
  "notice.sizes":
    "Text boxes in “{name}” with text in different sizes got one size each ({count}).",
  "notice.underline": "Underlining in “{name}” was not kept.",
  "notice.colors":
    "Lighter and darker variants of the theme colours in “{name}” were not kept. The text has the theme's base colour.",
  "notice.image-format":
    "Images in the formats {formats} in “{name}” cannot be shown in Galatsa and were left out.",
  "notice.left-out.shapes": "Shapes in “{name}” were not kept ({count}). Their text is.",
  "notice.left-out.tables": "Tables in “{name}” were not kept ({count}).",
  "notice.left-out.charts": "Charts in “{name}” were not kept ({count}).",
  "notice.left-out.diagrams": "SmartArt graphics in “{name}” were not kept ({count}).",
  "notice.left-out.objects": "Embedded objects in “{name}” were not kept ({count}).",
  "notice.left-out.media":
    "Video and audio in “{name}” were not kept ({count}). The picture shown before playing is.",
  "notice.left-out.decorations":
    "What the template draws on the slides of “{name}” (logos, stripes and the like) was not kept.",
  "notice.left-out.flipped":
    "Mirrored elements in “{name}” were inserted without the mirroring ({count}).",
  "notice.left-out.linked": "Images that “{name}” only links to were not kept ({count}).",
  "notice.left-out.vertical":
    "Vertical text in “{name}” was inserted horizontally ({count}).",
  "notice.left-out.no-place":
    "Elements of “{name}” without a place on the slide were not kept ({count}).",
} satisfies Record<keyof typeof nb, string>;
