// SPDX-License-Identifier: GPL-3.0-or-later

// The presentation's text styles as the editor lists them (docs/adr/0057):
// the three every presentation has, and those the user added, each with the
// name it is shown by, in their order. Tables and charts offer the same
// styles. Also the style the styles' panel is changing, which the editor
// keeps per editor and the document never holds.

import { defaultRandomBytes } from "@galatsa/core";
import { roots } from "@galatsa/core/ydoc";
import {
  documentSettings,
  type CommandContext,
  type CommandEnvironment,
  type DocumentSettings,
  type SelectOption,
} from "@galatsa/extension-api/editing";
import {
  STYLES,
  STYLE_SETTING_PREFIX,
  isBuiltInStyle,
  isChoosableStyle,
  isStyleName,
  styleExists,
  styleOrder,
  styleRemoved,
  styleTitle,
  type StyleId,
} from "./model.ts";
import { textLabel } from "./view.ts";

/**
 * The styles of the document: the built-in ones, and every style a user
 * added (removed ones too), in the order they are listed.
 */
export function documentStyles(ctx: Pick<CommandEnvironment, "doc">): StyleId[] {
  const settings = documentSettings(ctx);
  const ids = new Set<StyleId>(STYLES);
  for (const key of roots(ctx.doc).settings.keys()) {
    if (!key.startsWith(STYLE_SETTING_PREFIX)) continue;
    const rest = key.slice(STYLE_SETTING_PREFIX.length);
    const dot = rest.indexOf(".");
    const id = dot < 0 ? "" : rest.slice(0, dot);
    if (isStyleName(id) && !ids.has(id) && styleExists(settings, id)) ids.add(id);
  }
  return [...ids].sort(
    (a, b) =>
      styleOrder(settings, a) - styleOrder(settings, b) || (a < b ? -1 : a > b ? 1 : 0),
  );
}

/** The styles a text can be given now: not the removed ones. */
export function choosableStyles(ctx: Pick<CommandEnvironment, "doc">): StyleId[] {
  const settings = documentSettings(ctx);
  return documentStyles(ctx).filter((id) => !styleRemoved(settings, id));
}

/**
 * The options of a field that chooses a style: every style of the document
 * by the name it is shown by; a removed one only while it is the value.
 */
export function styleOptions(ctx: Pick<CommandEnvironment, "doc">): SelectOption[] {
  const settings = documentSettings(ctx);
  return documentStyles(ctx).map((id) => {
    const title = styleTitle(settings, id);
    return {
      value: id,
      label: isBuiltInStyle(id) ? textLabel(`style.${id}`) : textLabel("style.custom"),
      ...(title !== null ? { text: title } : {}),
      ...(styleRemoved(settings, id) ? { hidden: true } : {}),
    };
  });
}

/** The name a style is shown by: the user's, or the program's for a built-in one. */
export function styleShownName(
  ctx: Pick<CommandContext, "doc" | "services">,
  style: StyleId,
): string {
  const title = styleTitle(documentSettings(ctx), style);
  if (title !== null) return title;
  return ctx.services.language.t(
    isBuiltInStyle(style) ? textLabel(`style.${style}`) : textLabel("style.custom"),
  );
}

/**
 * The style the styles' panel changes, per editor: by its panel service,
 * which every command context of the editor shares (the services object
 * itself is made anew for each extension's commands).
 */
const chosen = new WeakMap<object, StyleId>();

/** The style the styles' panel changes now: body text where none is chosen, or it went. */
export function chosenStyle(ctx: Pick<CommandContext, "doc" | "services">): StyleId {
  const id = chosen.get(ctx.services.panels);
  return id !== undefined && isChoosableStyle(documentSettings(ctx), id) ? id : "body";
}

/** Makes a style the one the styles' panel changes. */
export function chooseStyle(ctx: Pick<CommandContext, "services">, style: StyleId): void {
  chosen.set(ctx.services.panels, style);
}

const ID_LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

/** A new id for a style a user adds: "s" and ten letters or digits, at random. */
export function newStyleId(settings: DocumentSettings): StyleId {
  for (;;) {
    const bytes = new Uint8Array(10);
    defaultRandomBytes(bytes);
    let id = "s";
    for (const b of bytes) id += ID_LETTERS[b % ID_LETTERS.length];
    if (!styleExists(settings, id)) return id;
  }
}
