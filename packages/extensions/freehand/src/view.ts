// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// @galatsa/extension-freehand/view: the viewing part of the freehand
// extension, what the renderer and the player need to draw strokes
// (docs/adr/0062). Nothing reachable from here imports editing code, Yjs or
// the document's operations.

import {
  EXTENSION_API_VERSION,
  defineElementView,
  defineViewExtension,
  messageKey,
  type Label,
} from "@galatsa/extension-api";
import type { BundleKey } from "@galatsa/i18n";
import { drawStroke, hitStroke, strokeBounds } from "./geometry.ts";
import { freehandMessages } from "./messages/index.ts";
import { FREEHAND_EXTENSION, readStroke, type StrokeModel } from "./model.ts";

export * from "./model.ts";
export * from "./geometry.ts";
export { freehandMessages } from "./messages/index.ts";

export function freehandLabel(key: BundleKey<typeof freehandMessages>): Label {
  return messageKey(freehandMessages, key);
}

export const strokeView = defineElementView<StrokeModel>({
  name: "stroke",
  label: freehandLabel("stroke"),
  typeVersion: 1,
  read: (data, _typeVersion, report) => readStroke(data, report),
  draw: (model, ctx, box) => drawStroke(model, ctx, box),
  bounds: (model, box) => strokeBounds(model, box),
  hitTest: (model, point, box, tolerance) => hitStroke(model, point, box, tolerance),
});

export const freehandViewExtension = defineViewExtension({
  id: FREEHAND_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [freehandMessages],
  elementTypes: [strokeView],
});
