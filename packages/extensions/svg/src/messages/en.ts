// SPDX-License-Identifier: GPL-3.0-or-later

// Text of SVG conversion (namespace "galatsa.svg").

import type nb from "./nb.ts";

export default {
  "to-shapes": "Convert to shapes",
  "to-shapes.description":
    "Turns the SVG image into shapes, text boxes and images that can each be edited",
  "to-shapes.step": "conversion to shapes",
  "notice.not-svg": "“{name}” could not be read as an SVG file.",
  "notice.missing": "The file of “{name}” is not available here.",
  "notice.nothing": "“{name}” has nothing that can be turned into shapes.",
  "notice.too-many":
    "“{name}” would make more than {limit} shapes. It was kept as an image.",
  "notice.dashes": "Dashed lines are drawn solid.",
  "notice.markers": "Arrowheads and other markers on lines were left out.",
  "notice.filter": "Filters (such as shadows and blur) were left out.",
  "notice.mask": "Masks were left out.",
  "notice.clip": "Clipping of parts of the drawing was left out.",
  "notice.pattern": "Pattern fills were left out.",
  "notice.text-path": "Text along a path was set on a straight line.",
  "notice.foreign-object": "Embedded HTML was left out.",
  "notice.external-image": "Images the drawing loads from elsewhere were left out.",
  "notice.image-unreadable": "An embedded image could not be read and was left out.",
  "notice.gradient-stops":
    "Gradients with more than two colours kept only the first and the last.",
  "notice.stroke-gradient": "Gradients in outlines were replaced with one colour.",
  "notice.skewed": "Skewed or mirrored texts and images were straightened.",
  "notice.stroke-uneven":
    "Outlines that were thicker one way than the other got one width.",
  "notice.font": "The font “{font}” was replaced with one of the program’s fonts.",
  "notice.css": "{count} style rules could not be used.",
  "notice.group-opacity":
    "Transparency of groups was given to each part, so overlaps may look different.",
  "notice.even-odd":
    "Some shapes with holes that cross themselves may be filled a little differently.",
  "notice.too-many-points": "A shape with very many points was shortened.",
  "notice.text-letters":
    "Text with a position or angle for each letter was set on a line.",
  "notice.text-sizes": "Texts with several font sizes got one size.",
  "notice.incomplete":
    "The file could not be read completely; only what could be read is included.",
  "notice.clip-lost":
    "Parts of the drawing hidden outside the image now show, because the image was turned.",
  "notice.image-look":
    "Adjustments and the mask of the image were not carried over to the shapes.",
} satisfies Record<keyof typeof nb, string>;
