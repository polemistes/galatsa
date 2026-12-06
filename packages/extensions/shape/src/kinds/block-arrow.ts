// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Block arrow: a broad arrow pointing right, a shaft and a head in one closed
// outline, filling the box. Turn the shape to point it elsewhere.

import { defineShapeKind, shapeLabel, type ShapeParam } from "../kind.ts";
import { polygon } from "../outline.ts";

/** How long the head is, as a fraction of the width. */
const HEAD_LENGTH: ShapeParam = {
  type: "number",
  key: "headLength",
  label: shapeLabel("param.headLength"),
  min: 0,
  max: 1,
  step: 0.05,
  default: 0.4,
};

/** How wide the shaft is, as a fraction of the height. */
const SHAFT_WIDTH: ShapeParam = {
  type: "number",
  key: "shaftWidth",
  label: shapeLabel("param.shaftWidth"),
  min: 0,
  max: 1,
  step: 0.05,
  default: 0.5,
};

export const blockArrow = defineShapeKind({
  kind: "block-arrow",
  label: shapeLabel("kind.block-arrow"),
  quick: false,
  closed: true,
  corners: true,
  join: "miter",
  params: [HEAD_LENGTH, SHAFT_WIDTH],
  outline({ body }, { w, h, cornerRadius, params }) {
    const neck = w - (params["headLength"] as number) * w;
    const half = ((params["shaftWidth"] as number) * h) / 2;
    const top = h / 2 - half;
    const bottom = h / 2 + half;
    polygon(
      body,
      [
        { x: 0, y: top },
        { x: neck, y: top },
        { x: neck, y: 0 },
        { x: w, y: h / 2 },
        { x: neck, y: h },
        { x: neck, y: bottom },
        { x: 0, y: bottom },
      ],
      cornerRadius,
    );
  },
});
