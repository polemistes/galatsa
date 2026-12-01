// SPDX-License-Identifier: GPL-3.0-or-later

// The PNG export (docs/adr/0031-export.md): one slide of a path as a PNG
// file, as a screen of the presentation's format shows it at rest, with
// everything the path shows there (also what the slide shows one at a time),
// at a width the user chooses. A picture that fits in one canvas is drawn and
// encoded by the browser; a larger one is drawn in bands and encoded here
// (png.ts), so its size is limited only by the program's largest side.
//
// It is the export foundation's proof: one file, registered as an extension,
// that the editor's export menu, dialog and command search offer without a
// change to the editor.

import {
  Resolver,
  fitToAspect,
  hiddenAt,
  lookupFromRecord,
  stopRegion,
  type DocumentSnapshot,
} from "@galatsa/core";
import {
  EXTENSION_API_VERSION,
  defineViewExtension,
  messageKey,
} from "@galatsa/extension-api";
import {
  defineEditExtension,
  fitsInOnePiece,
  throwIfCancelled,
  type EditExtension,
  type ExporterDefinition,
  type ExportOptionValues,
} from "@galatsa/extension-api/editing";
import {
  DEFAULT_SCREEN_FORMAT,
  SCREEN_FORMAT_SETTING,
  aspectOf,
  isScreenFormat,
} from "@galatsa/extension-routes/format";
import type { BundleKey } from "@galatsa/i18n";
import { exportPngMessages } from "./messages/index.ts";
import { PngWriter } from "./png.ts";

export { PngWriter, chunk, crc32, type PngOptions } from "./png.ts";
export { exportPngMessages };

export const EXPORT_PNG_EXTENSION = "galatsa.export-png";

/** The exporter's id. */
export const SLIDE_PNG = `${EXPORT_PNG_EXTENSION}/slide`;

/**
 * The width a slide is exported at unless the user chooses another: 1920
 * pixels, the width of a full HD screen, the most common screen a
 * presentation is shown on.
 */
export const DEFAULT_WIDTH = 1920;
/** The narrowest: 16 pixels, below which a slide is not a picture of anything. */
export const MIN_WIDTH = 16;
/**
 * The widest the option offers: 65535, the program's largest side of an
 * exported picture (the editor's `EXPORT_MAX_SIDE`). The host's
 * `limits.maxSide` is what counts; a wider choice is cut to it.
 */
export const MAX_WIDTH = 65535;

function label(key: BundleKey<typeof exportPngMessages>) {
  return messageKey(exportPngMessages, key);
}

/** Width over height of the presentation's screen (docs/adr/0018). */
export function screenAspect(snapshot: Pick<DocumentSnapshot, "settings">): number {
  const value = Object.hasOwn(snapshot.settings, SCREEN_FORMAT_SETTING)
    ? snapshot.settings[SCREEN_FORMAT_SETTING]
    : undefined;
  return aspectOf(isScreenFormat(value) ? value : DEFAULT_SCREEN_FORMAT);
}

/** The chosen width, as a whole number of pixels within the limits. */
export function chosenWidth(options: ExportOptionValues, maxSide: number): number {
  const value = options["width"];
  const width =
    typeof value === "number" && Number.isFinite(value)
      ? Math.round(value)
      : DEFAULT_WIDTH;
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, maxSide, width));
}

const slidePng: ExporterDefinition = {
  name: "slide",
  label: label("slide"),
  description: label("slide.description"),
  quick: true,
  fileType: {
    label: label("file-type"),
    mediaTypes: ["image/png"],
    extensions: ["png"],
  },
  scopes: ["stop"],
  options: [
    {
      key: "width",
      label: label("width"),
      quick: true,
      control: {
        kind: "number",
        min: MIN_WIDTH,
        max: MAX_WIDTH,
        step: 1,
        unit: label("unit.px"),
      },
      default: DEFAULT_WIDTH,
    },
    {
      key: "transparent",
      label: label("transparent"),
      control: { kind: "toggle" },
      default: false,
    },
  ],
  async write(input, output, context) {
    const { snapshot, scope } = input;
    if (scope.kind !== "stop") throw new Error("The PNG export exports one slide");
    const render = context.render;
    const bands = context.renderBands;
    const limits = context.limits;
    if (render === undefined || bands === undefined || limits === undefined)
      throw new Error("The PNG export needs the editor's renderer");
    const resolver = new Resolver(lookupFromRecord(snapshot.elements));
    const region = stopRegion(snapshot, resolver, scope.stop);
    if (region === null) return { notices: [{ message: label("notice.nothing") }] };
    const aspect = screenAspect(snapshot);
    // What a screen of the presentation's format shows of the slide at rest.
    const rect = fitToAspect(region.rect, aspect);
    const hidden = hiddenAt(snapshot, scope.route, scope.position);
    let width = chosenWidth(input.options, limits.maxSide);
    let height = Math.max(1, Math.round(width / aspect));
    if (height > limits.maxSide) {
      height = limits.maxSide;
      width = Math.max(1, Math.round(height * aspect));
    }
    const transparent = input.options["transparent"] === true;
    const request = { space: region.space, rect, hidden };
    throwIfCancelled(context.cancellation);
    context.progress(undefined);
    if (fitsInOnePiece(limits, { width, height })) {
      const bytes = await render(request, {
        width,
        height,
        mediaType: "image/png",
        transparent,
      });
      await output.write(bytes);
      context.progress(1);
      return { notices: [] };
    }
    // Larger than one canvas: drawn in bands, encoded as they come.
    const png = new PngWriter(width, height, output, { alpha: transparent });
    try {
      await bands(request, { width, height, transparent }, async (band) => {
        await png.add(band);
        context.progress((band.y + band.height) / height);
      });
      await png.finish();
    } catch (error) {
      png.abort(error);
      throw error;
    }
    return { notices: [] };
  },
};

export const exportPngViewExtension = defineViewExtension({
  id: EXPORT_PNG_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [exportPngMessages],
});

export const exportPngExtension: EditExtension = defineEditExtension({
  view: exportPngViewExtension,
  contributes: { exporters: [slidePng] },
});
