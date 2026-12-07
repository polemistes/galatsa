// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// @galatsa/extension-text/view: the viewing part of the text extension, what
// the renderer and the player need to draw text boxes. Nothing reachable from
// here imports editing code, Yjs or the document's operations.

import {
  EXTENSION_API_VERSION,
  defineElementView,
  defineViewExtension,
  messageKey,
  type Label,
  type TextStyle,
} from "@galatsa/extension-api";
import type { BundleKey } from "@galatsa/i18n";
import { textMessages } from "./messages/index.ts";
import {
  LINE_HEIGHT,
  STYLE_SETTING_PREFIX,
  drawnAlign,
  styleSettingsOf,
  readText,
  type TextLook,
  type TextModel,
} from "./model.ts";

export * from "./model.ts";
export { textMessages } from "./messages/index.ts";

export function textLabel(key: BundleKey<typeof textMessages>): Label {
  return messageKey(textMessages, key);
}

/**
 * The style the renderer lays a text box out with: the same in the editor
 * and the player. With the styles its paragraphs name (docs/adr/0057).
 */
export function styleOf(
  look: TextLook & { readonly paragraphStyles?: TextModel["paragraphStyles"] },
): TextStyle {
  const style: TextStyle = {
    fontFamily: look.fontFamily,
    fontSize: look.fontSize,
    color: look.color,
    align: drawnAlign(look),
    lineHeight: LINE_HEIGHT,
    bold: look.bold,
    italic: look.italic,
  };
  const names = Object.keys(look.paragraphStyles ?? {});
  if (names.length === 0) return style;
  const paragraphs: Record<string, TextStyle> = {};
  for (const name of names) paragraphs[name] = styleOf(look.paragraphStyles![name]!);
  return { ...style, paragraphs };
}

export const textView = defineElementView<TextModel>({
  name: "text",
  label: textLabel("name"),
  typeVersion: 1,
  // The styles are the document's (docs/adr/0023): a change of a style
  // draws the texts of that style again: each reads its own style only.
  settings: [STYLE_SETTING_PREFIX],
  // A text whose paragraphs name styles reads all of them.
  settingsOf: (model) =>
    Object.keys(model.paragraphStyles).length > 0
      ? [STYLE_SETTING_PREFIX]
      : styleSettingsOf(model.style),
  read: (data, _typeVersion, report, settings) => readText(data, report, settings),
  draw(model, ctx, box) {
    if (ctx.detail === "box") {
      // A few pixels tall: a faint bar in the text colour stands in for the text.
      const bar = ctx.createPath();
      bar.rect(0, 0, box.w, Math.min(box.h, model.fontSize * LINE_HEIGHT));
      ctx.withOpacity(0.3, () => ctx.fill(bar, model.color));
      return;
    }
    // By the line breaking stored with the text, where it is for it: the
    // same lines in every browser engine (docs/adr/0032-same-text-everywhere.md).
    ctx.drawText(
      ctx.layoutText(model.text, styleOf(model), box.w, { stored: model.layout }),
      0,
      0,
    );
  },
  // For a screen reader: the characters, without what they look like.
  text(model) {
    let out = "";
    for (const run of model.text.delta)
      if (typeof run.insert === "string") out += run.insert;
    return out.replace(/\n$/, "");
  },
});

export const textViewExtension = defineViewExtension({
  id: "galatsa.text",
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [textMessages],
  elementTypes: [textView],
});
