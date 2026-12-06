// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Parallelogram: the box with its upper edge moved right (or left, for a
// negative slant) by a fraction of the width, and the lower edge the other way.

import { defineShapeKind, shapeLabel, type ShapeParam } from "../kind.ts";
import { polygon } from "../outline.ts";

/** How far the upper edge is moved, as a fraction of the width; negative leans the other way. */
const SLANT: ShapeParam = {
  type: "number",
  key: "slant",
  label: shapeLabel("param.slant"),
  min: -1,
  max: 1,
  step: 0.05,
  default: 0.25,
};

export const parallelogram = defineShapeKind({
  kind: "parallelogram",
  label: shapeLabel("kind.parallelogram"),
  quick: false,
  closed: true,
  corners: true,
  join: "miter",
  params: [SLANT],
  outline({ body }, { w, h, cornerRadius, params }) {
    const s = (params["slant"] as number) * w;
    const a = Math.max(0, s);
    const b = Math.max(0, -s);
    polygon(
      body,
      [
        { x: a, y: 0 },
        { x: w - b, y: 0 },
        { x: w - a, y: h },
        { x: b, y: h },
      ],
      cornerRadius,
    );
  },
});
