// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Star: tips around the middle of the box, the first straight up, the dents
// between them a fraction of the way in. The star is stretched to fill the
// box, so a five-pointed star's lower tips reach the bottom edge.

import { defineShapeKind, shapeLabel, type ShapeParam } from "../kind.ts";
import { fillBox, polygon } from "../outline.ts";

/** How many tips; a value between whole numbers is drawn as the nearest. */
const TIPS: ShapeParam = {
  type: "number",
  key: "tips",
  label: shapeLabel("param.tips"),
  min: 3,
  max: 32,
  step: 1,
  default: 5,
};

/** How far out the dents between the tips are, as a fraction of the way to the tips. */
const INNER_RADIUS: ShapeParam = {
  type: "number",
  key: "innerRadius",
  label: shapeLabel("param.innerRadius"),
  min: 0.05,
  max: 1,
  step: 0.05,
  default: 0.4,
};

export const star = defineShapeKind({
  kind: "star",
  label: shapeLabel("kind.star"),
  quick: false,
  closed: true,
  corners: true,
  join: "miter",
  params: [TIPS, INNER_RADIUS],
  outline({ body }, { w, h, cornerRadius, params }) {
    const tips = Math.round(params["tips"] as number);
    const inner = params["innerRadius"] as number;
    const points = [];
    for (let i = 0; i < 2 * tips; i += 1) {
      const angle = -Math.PI / 2 + (i * Math.PI) / tips;
      const r = i % 2 === 0 ? 1 : inner;
      points.push({ x: r * Math.cos(angle), y: r * Math.sin(angle) });
    }
    polygon(body, fillBox(points, w, h), cornerRadius);
  },
});
