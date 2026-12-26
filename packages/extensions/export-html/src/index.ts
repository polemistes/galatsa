// SPDX-License-Identifier: GPL-3.0-or-later

// The HTML export (docs/adr/0035-html-export.md): the whole presentation as
// one HTML file that opens in a web browser from disk, without Galatsa and
// without a network, and shows the presentation with the standalone player
// (docs/adr/0030-the-standalone-player.md). The file holds the document for
// sharing, the image files in the chosen quality (the stored reduced
// versions; the originals too with "Full quality"), the parts of the
// program's fonts its text uses, a notice of the player's licence and
// exception and of the fonts' licence, and the player. Its size is shown
// before it is saved. Videos and sounds go into the file up to a limit, and
// beyond it into files beside it, the whole saved as a folder (or a ZIP
// file where the browser cannot make a folder).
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
import {
  mediaAssetsOf,
  writePresentation,
  type ImageQuality,
  type MediaPlace,
} from "./html.ts";
import { exportHtmlMessages } from "./messages/index.ts";

export {
  MEDIA_PART_BYTES,
  covers,
  fontFilesFor,
  imagePartsFor,
  mediaAssetsOf,
  unicodeRanges,
  writePresentation,
  type ImageQuality,
  type MediaAsset,
  type MediaPlace,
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

/**
 * Up to how many bytes of video and sound "In the file, or beside it when
 * large" puts into the HTML file (docs/adr/0035, "Video and sound"): 100 MB,
 * the largest measured size at which, opened from disk, the video played
 * within 2 s of reaching its slide (1.0 s in Chromium, 1.6 s in Firefox) and
 * the browser took under 0.6 GB more at its highest. At 200 MB Firefox took
 * 2.9 s and 1.1 GB. A phone or a small laptop receiving the file has less
 * of both than the machine measured.
 */
export const MEDIA_IN_FILE_BYTES = 100_000_000;

/** The chosen place for videos and sounds: "auto" by default. */
export function chosenMedia(options: ExportOptionValues): "auto" | "page" | "beside" {
  const value = options["media"];
  return value === "page" || value === "beside" ? value : "auto";
}

/** Where the videos and sounds of a presentation go, by the choice and their size. */
export function mediaPlace(
  choice: "auto" | "page" | "beside",
  media: readonly { readonly byteLength: number }[],
): MediaPlace {
  if (media.length === 0) return "none";
  if (choice !== "auto") return choice;
  const total = media.reduce((sum, item) => sum + item.byteLength, 0);
  return total <= MEDIA_IN_FILE_BYTES ? "page" : "beside";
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
    // One HTML file, or a folder with it and the media files beside it.
    output: "files",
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
      {
        key: "media",
        label: label("media"),
        control: {
          kind: "select",
          options: [
            { value: "auto", label: label("media.auto") },
            { value: "page", label: label("media.page") },
            { value: "beside", label: label("media.beside") },
          ],
        },
        default: "auto",
      },
    ],
    sizeBeforeSave: true,
    async write(input, output, context) {
      context.progress(undefined);
      const script = await loadPlayer();
      throwIfCancelled(context.cancellation);
      const place = mediaPlace(chosenMedia(input.options), mediaAssetsOf(input.snapshot));
      // The page, and the media files beside it as files of their own.
      const name = `${input.name ?? "presentation"}.html`;
      const page = output.file?.(name) ?? output;
      const result = await writePresentation({
        snapshot: input.snapshot,
        quality: chosenQuality(input.options),
        assets: input.assets,
        fonts: context.fonts,
        script,
        media: place,
        ...(output.file !== undefined
          ? {
              writeFile: async (file: string, blob: Blob) => {
                const beside = output.file!(file);
                if (beside.writeBlob !== undefined) await beside.writeBlob(blob);
                else
                  for (let at = 0; at < blob.size; at += 4 * 1024 * 1024)
                    await beside.write(
                      new Uint8Array(
                        await blob
                          .slice(at, Math.min(blob.size, at + 4 * 1024 * 1024))
                          .arrayBuffer(),
                      ),
                    );
              },
            }
          : {}),
        write: (chunk) => page.write(chunk),
        cancellation: context.cancellation,
        progress: (fraction) => context.progress(fraction),
      });
      const notices: Notice[] = [];
      if (result.dataMissing > 0)
        notices.push({
          message: label("notice.data-missing"),
          values: { count: result.dataMissing },
        });
      if (result.missing > 0)
        notices.push({
          message: label("notice.missing"),
          values: { count: result.missing },
        });
      if (!result.fonts) notices.push({ message: label("notice.no-fonts") });
      if (result.mediaMissing > 0)
        notices.push({
          message: label("notice.media-missing"),
          values: { count: result.mediaMissing },
        });
      // Said where the choice was "auto": the media were too large for the file.
      if (result.besideFiles > 0 && chosenMedia(input.options) === "auto")
        notices.push({
          message: label("notice.media-beside"),
          values: { count: result.besideFiles },
        });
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
