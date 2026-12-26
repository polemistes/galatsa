// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The shape kinds the shape extension offers, in the order of its menus and
// toolbar. A new kind is one file in this folder, listed here (README.md).

import type { ShapeKind } from "../kind.ts";
import { arrow } from "./arrow.ts";
import { blockArrow } from "./block-arrow.ts";
import { bracket } from "./bracket.ts";
import { cloud } from "./cloud.ts";
import { cross } from "./cross.ts";
import { elbow } from "./elbow.ts";
import { ellipse } from "./ellipse.ts";
import { front } from "./front.ts";
import { line } from "./line.ts";
import { parallelogram } from "./parallelogram.ts";
import { path } from "./path.ts";
import { polygon } from "./polygon.ts";
import { rect } from "./rect.ts";
import { speechBubble } from "./speech-bubble.ts";
import { star } from "./star.ts";
import { sweep } from "./sweep.ts";
import { triangle } from "./triangle.ts";

export const SHAPE_KINDS: readonly ShapeKind[] = [
  rect,
  ellipse,
  triangle,
  line,
  arrow,
  sweep,
  elbow,
  front,
  bracket,
  speechBubble,
  blockArrow,
  star,
  polygon,
  parallelogram,
  cross,
  cloud,
  path,
];
