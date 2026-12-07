// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Text of the freehand extension (namespace "galatsa.freehand"). Keys ending
// in ".step" name the undo step a command makes, as in "Undo stroke".

import type nb from "./nb.ts";

export default {
  stroke: "Stroke",
  pen: "Pen",
  "pen.description":
    "Draw by hand. A pen on a tablet draws; a finger then moves the canvas",
  highlighter: "Highlighter",
  "highlighter.description": "Draw a see-through line over what is to stand out",
  eraser: "Eraser",
  "eraser.description": "Removes the strokes it touches",
  insert: "Draw stroke",
  "insert.step": "stroke",
  erase: "Erase strokes",
  "erase.step": "erasing",
  set: "Change stroke",
  "set.step": "stroke change",
  "set-tool-option": "Change the drawing tool",
  panel: "Drawing",
  color: "Colour",
  size: "Size",
  "size.thin": "Thin",
  "size.medium": "Medium",
  "size.thick": "Thick",
  width: "Width",
  "width.unit": "px",
  "stroke-width": "Width",
  smoothing: "Smoothing",
  pressure: "Pressure",
  kind: "Kind",
  "kind.pen": "Pen",
  "kind.highlight": "Highlighter",
} satisfies Record<keyof typeof nb, string>;
