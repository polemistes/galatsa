// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-pptx: the PowerPoint importer (docs/adr/0055-import-powerpoint.md).
// A .pptx file dropped, pasted or picked becomes slides: each slide a frame
// the size of the slide with its background colour, its texts and its
// pictures, and a path through the frames in the slides' order with the
// speaker notes, named after the file. An editing extension only: the player
// draws frames, texts and images as ever.
//
// The reader is loaded the first time a file is imported (read.ts), so it is
// neither in the program's start nor in the player. An older .ppt file is
// taken too, to say that it must be saved as .pptx.

import {
  defineViewExtension,
  EXTENSION_API_VERSION,
  messageKey,
  type Label,
} from "@galatsa/extension-api";
import {
  defineEditExtension,
  type EditExtension,
  type ImporterDefinition,
} from "@galatsa/extension-api/editing";
import type { BundleKey } from "@galatsa/i18n";
import { pptxMessages } from "./messages/index.ts";

export { pptxMessages };

export const PPTX_EXTENSION = "galatsa.pptx";
export const PPTX_IMPORTER = `${PPTX_EXTENSION}/files`;

export function pptxLabel(key: BundleKey<typeof pptxMessages>): Label {
  return messageKey(pptxMessages, key);
}

/** True if the first bytes are a zip archive with PowerPoint's parts named early in it. */
export function isPptx(head: Uint8Array): boolean {
  if (
    head.length < 4 ||
    head[0] !== 0x50 ||
    head[1] !== 0x4b ||
    head[2] !== 3 ||
    head[3] !== 4
  )
    return false;
  let text = "";
  for (let i = 0; i < Math.min(head.length, 4096); i++)
    text += String.fromCharCode(head[i]!);
  return text.includes("ppt/");
}

export const pptxImporter: ImporterDefinition = {
  name: "files",
  label: pptxLabel("importer"),
  quick: true,
  fileTypes: [
    {
      label: pptxLabel("file-type"),
      mediaTypes: [
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ],
      extensions: ["pptx"],
    },
    {
      label: pptxLabel("file-type.old"),
      mediaTypes: ["application/vnd.ms-powerpoint"],
      extensions: ["ppt"],
    },
  ],
  sniff: isPptx,
  async read(source, context) {
    const { readPptx } = await import("./read.ts");
    return readPptx(source, context, pptxLabel);
  },
};

export const pptxViewExtension = defineViewExtension({
  id: PPTX_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [pptxMessages],
});

export const pptxExtension: EditExtension = defineEditExtension({
  view: pptxViewExtension,
  contributes: { importers: [pptxImporter] },
});
