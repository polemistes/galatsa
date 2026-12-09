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
    "Some colour variants in “{name}” were not understood, and those colours have the theme's base colour (slide {slides}).",
  "notice.image-format":
    "Images in the formats {formats} in “{name}” cannot be shown in Galatsa. They are marked boxes with the file's name (slide {slides}).",
  "notice.shapes-unknown":
    "Shapes in “{name}” that Galatsa does not have were drawn as rectangles: {shapes} (slide {slides}).",
  "notice.left-out.charts":
    "Charts in “{name}” were not kept. They are marked boxes with their names (slide {slides}).",
  "notice.left-out.diagrams":
    "SmartArt graphics in “{name}” were not kept. They are marked boxes with their names (slide {slides}).",
  "notice.left-out.objects":
    "Embedded objects in “{name}” were inserted as the images that show them, or as marked boxes where the file has no such image (slide {slides}).",
  "notice.left-out.media":
    "Video and sound in “{name}” were not kept. The still picture shown before playing is kept (slide {slides}).",
  "notice.left-out.animations": "Animations in “{name}” were not kept (slide {slides}).",
  "notice.left-out.transitions":
    "The transitions between the slides of “{name}” were not kept (slide {slides}).",
  "notice.left-out.flipped":
    "Mirrored groups, text boxes and images in “{name}” were inserted without the mirroring (slide {slides}).",
  "notice.left-out.linked":
    "Images that “{name}” only links to were not kept (slide {slides}).",
  "notice.left-out.vertical":
    "Vertical text in “{name}” was inserted horizontally (slide {slides}).",
  "notice.left-out.no-place":
    "Elements of “{name}” without a place on the slide were not kept (slide {slides}).",
  "notice.left-out.masks":
    "Images cropped to a shape in “{name}” were inserted as rectangles (slide {slides}).",
  "notice.left-out.effects":
    "Shadows, glows and 3D effects in “{name}” were not kept (slide {slides}).",
  "notice.left-out.table-style":
    "Tables in “{name}” use a table style the file does not have, and were inserted without its colours (slide {slides}).",
  "notice.left-out.table-borders":
    "Tables in “{name}” with borders of different colours or widths got one border each (slide {slides}).",
  "notice.left-out.table-cut":
    "Tables in “{name}” with more than {limit} cells got only their first rows (slide {slides}).",
  "notice.left-out.picture-fill":
    "Shapes filled with an image in “{name}” were inserted without the image (slide {slides}).",
  "notice.left-out.pattern-fill":
    "Patterns in “{name}” were inserted as one colour (slide {slides}).",
  "notice.left-out.gradient-stops":
    "Gradients of more than two colours in “{name}” got their first and last colours (slide {slides}).",
  "notice.left-out.dashes":
    "Dashed lines in “{name}” were inserted as solid lines (slide {slides}).",
} satisfies Record<keyof typeof nb, string>;
