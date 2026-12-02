// SPDX-License-Identifier: GPL-3.0-or-later

// The HTML export (docs/adr/0035-html-export.md): the whole presentation as
// one HTML file that opens in a web browser from disk, without Galatsa and
// without a network, and shows the presentation with the standalone player
// (docs/adr/0030-the-standalone-player.md). The file holds the document for
// sharing, the image files in the chosen quality (the stored reduced
// versions; the originals too with "Full quality"), the parts of the
// program's fonts its text uses, a notice of the player's licence and
// exception and of the fonts' licence, and the player. Its size is shown
// before it is saved.
//
// One file, registered as an extension, which the editor's export menu,
// dialog and command search offer without a change to the editor.

import {
  EXTENSION_API_VERSION,
  defineViewExtension,
  messageKey,
} from "@galatsa/extension-api";
import {
  defineEditExtension,
  throwIfCancelled,
  type EditExtension,
  type ExporterDefinition,
  type ExportOptionValues,
  type Notice,
} from "@galatsa/extension-api/editing";
import type { BundleKey } from "@galatsa/i18n";
import { writePresentation, type ImageQuality } from "./html.ts";
import { exportHtmlMessages } from "./messages/index.ts";

export {
  covers,
  fontFilesFor,
  imagePartsFor,
  unicodeRanges,
  writePresentation,
  type ImageQuality,
  type PresentationInput,
  type PresentationResult,
} from "./html.ts";
export { notice, FONT_COPYRIGHT, FONT_LICENCE, SOURCE_URL } from "./notice.ts";
export { exportHtmlMessages };

export const EXPORT_HTML_EXTENSION = "galatsa.export-html";

/** The exporter's id. */
export const PRESENTATION_HTML = `${EXPORT_HTML_EXTENSION}/presentation`;

function label(key: BundleKey<typeof exportHtmlMessages>) {
  return messageKey(exportHtmlMessages, key);
}

/** The chosen image quality (docs/adr/0037-file-size.md); "optimized" by default. */
export function chosenQuality(options: ExportOptionValues): ImageQuality {
  const value = options["images"];
  return value === "full" || value === "small" ? value : "optimized";
}

/** Where the exporter gets the standalone player's built script. */
export type PlayerScriptLoader = () => Promise<string>;

/** The player as the program's build made it, loaded when it is first needed. */
const builtPlayer: PlayerScriptLoader = async () =>
  (await import("./player-script.ts")).default;

/** The exporter, with the player from `loadPlayer` (for tests; the build's by default). */
export function presentationExporter(
  loadPlayer: PlayerScriptLoader = builtPlayer,
): ExporterDefinition {
  return {
    name: "presentation",
    label: label("presentation"),
    description: label("presentation.description"),
    quick: true,
    fileType: {
      label: label("file-type"),
      mediaTypes: ["text/html"],
      extensions: ["html"],
    },
    scopes: ["canvas"],
    options: [
      {
        key: "images",
        label: label("images"),
        quick: true,
        control: {
          kind: "select",
          options: [
            { value: "full", label: label("images.full") },
            { value: "optimized", label: label("images.optimized") },
            { value: "small", label: label("images.small") },
          ],
        },
        default: "optimized",
      },
    ],
    sizeBeforeSave: true,
    async write(input, output, context) {
      context.progress(undefined);
      const script = await loadPlayer();
      throwIfCancelled(context.cancellation);
      const result = await writePresentation({
        snapshot: input.snapshot,
        quality: chosenQuality(input.options),
        assets: input.assets,
        fonts: context.fonts,
        script,
        write: (chunk) => output.write(chunk),
        cancellation: context.cancellation,
        progress: (fraction) => context.progress(fraction),
      });
      const notices: Notice[] = [];
      if (result.missing > 0)
        notices.push({
          message: label("notice.missing"),
          values: { count: result.missing },
        });
      if (!result.fonts) notices.push({ message: label("notice.no-fonts") });
      return { notices };
    },
  };
}

export const exportHtmlViewExtension = defineViewExtension({
  id: EXPORT_HTML_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [exportHtmlMessages],
});

/** The extension, with the player from `loadPlayer` (for tests; the build's by default). */
export function createExportHtmlExtension(
  loadPlayer?: PlayerScriptLoader,
): EditExtension {
  return defineEditExtension({
    view: exportHtmlViewExtension,
    contributes: { exporters: [presentationExporter(loadPlayer)] },
  });
}

export const exportHtmlExtension: EditExtension = createExportHtmlExtension();
