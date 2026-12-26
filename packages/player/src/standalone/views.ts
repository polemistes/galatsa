// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The view extensions the standalone player draws with: the program's own
// element types (shapes, text, tables, charts, maps, freehand strokes, images,
// videos and sounds) and the built-in transitions. An
// exporter asks the same host what a presentation needs (fonts-used.ts), so
// that what the page carries and what the player draws agree. See
// docs/adr/0030-the-standalone-player.md.

import { ViewHost } from "@galatsa/extension-api";
import { chartViewExtension } from "@galatsa/extension-chart/view";
import { freehandViewExtension } from "@galatsa/extension-freehand/view";
import { imageViewExtension } from "@galatsa/extension-image/view";
import { mapViewExtension } from "@galatsa/extension-map/view";
import { mediaViewExtension } from "@galatsa/extension-media/view";
import { shapeViewExtension } from "@galatsa/extension-shape/view";
import { tableViewExtension } from "@galatsa/extension-table/view";
import { textViewExtension } from "@galatsa/extension-text/view";
import { transitionsExtension } from "@galatsa/extension-transitions";
import type { I18n } from "@galatsa/i18n";

/** A view host with the standalone player's extensions. */
export function standaloneViews(i18n: I18n): ViewHost {
  const host = new ViewHost({ i18n });
  host.load([
    transitionsExtension,
    shapeViewExtension,
    textViewExtension,
    tableViewExtension,
    chartViewExtension,
    mapViewExtension,
    freehandViewExtension,
    imageViewExtension,
    mediaViewExtension,
  ]);
  return host;
}
