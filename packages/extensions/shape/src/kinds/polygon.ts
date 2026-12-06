// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Polygon: a regular polygon stretched to fill the box. With an odd number of
// sides a corner points straight up (a pentagon); with an even number the top
// is an edge (a hexagon lies on its side, as it usually does).

import { defineShapeKind, shapeLabel, type ShapeParam } from "../kind.ts";
import { fillBox, polygon as polygonOutline } from "../outline.ts";

/** How many sides; a value between whole numbers is drawn as the nearest. */
const SIDES: ShapeParam = {
  type: "number",
  key: "sides",
  label: shapeLabel("param.sides"),
  min: 3,
  max: 32,
  step: 1,
  default: 6,
};

export const polygon = defineShapeKind({
  kind: "polygon",
  label: shapeLabel("kind.polygon"),
  quick: false,
  closed: true,
  corners: true,
  join: "miter",
  params: [SIDES],
  outline({ body }, { w, h, cornerRadius, params }) {
    const sides = Math.round(params["sides"] as number);
    const start = -Math.PI / 2 + (sides % 2 === 0 ? Math.PI / sides : 0);
    const points = [];
    for (let i = 0; i < sides; i += 1) {
      const angle = start + (i * 2 * Math.PI) / sides;
      points.push({ x: Math.cos(angle), y: Math.sin(angle) });
    }
    polygonOutline(body, fillBox(points, w, h), cornerRadius);
  },
});
