// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Cross: a plus sign filling the box, its two arms equally thick, a fraction
// of the box's shorter side.

import { defineShapeKind, shapeLabel, type ShapeParam } from "../kind.ts";
import { polygon } from "../outline.ts";

/** How thick the arms are, as a fraction of the shorter side. */
const ARM_WIDTH: ShapeParam = {
  type: "number",
  key: "armWidth",
  label: shapeLabel("param.armWidth"),
  min: 0.05,
  max: 1,
  step: 0.05,
  default: 0.35,
};

export const cross = defineShapeKind({
  kind: "cross",
  label: shapeLabel("kind.cross"),
  quick: false,
  closed: true,
  corners: true,
  join: "miter",
  params: [ARM_WIDTH],
  outline({ body }, { w, h, cornerRadius, params }) {
    const half = ((params["armWidth"] as number) * Math.min(w, h)) / 2;
    const x0 = w / 2 - half;
    const x1 = w / 2 + half;
    const y0 = h / 2 - half;
    const y1 = h / 2 + half;
    polygon(
      body,
      [
        { x: x0, y: 0 },
        { x: x1, y: 0 },
        { x: x1, y: y0 },
        { x: w, y: y0 },
        { x: w, y: y1 },
        { x: x1, y: y1 },
        { x: x1, y: h },
        { x: x0, y: h },
        { x: x0, y: y1 },
        { x: 0, y: y1 },
        { x: 0, y: y0 },
        { x: x0, y: y0 },
      ],
      cornerRadius,
    );
  },
});
