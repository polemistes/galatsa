// SPDX-License-Identifier: GPL-3.0-or-later

// The presentation's colours and the canvas's background, as an extension
// built into the editor (docs/adr/0021):
//
// - the palette, eight colours kept in the document (`core.palette`), shown
//   first in every colour picker; a palette colour is a plain colour, so
//   changing the palette changes nothing that is coloured already;
// - the canvas's background (`core.background`), a fill over the whole
//   screen behind everything, at every zoom, in the editor, the
//   presentation and the thumbnails;
// - background images: elements marked as a background (`core.background`
//   in their `ext`), which the pointer passes over as empty canvas. An image
//   is made one with "Use as background" (the image extension), or from a
//   file chosen in the background dialog, which fills the visible part of
//   the canvas with it; it is detached or deleted from the dialog.
//
// Every change is one undo step. "Change the background …" opens the
// dialog: from the canvas's menu (a right click on empty canvas) and from the
// toolbar.

import {
  BACKGROUND_SETTING,
  BACKGROUND_SLOT,
  EXTENSION_API_VERSION,
  PALETTE_SIZE,
  paletteSetting,
  backgroundOf,
  isFill,
  isFillColor,
  messageKey,
  normalizeFill,
  readPalette,
  sameFill,
  type Fill,
  type FillColor,
  type Label,
} from "@galatsa/extension-api";
import {
  defineCommand,
  defineEditExtension,
  defineViewExtension,
  frameFillers,
  isBackground,
  type CommandContext,
  type EditExtension,
  type ExtensionLookup,
} from "@galatsa/extension-api/editing";
import {
  Resolver,
  isContainer,
  isFrame,
  type Element,
  type ElementId,
  type Fragment,
  type Rect,
} from "@galatsa/core";
import { roots, sendToBack, setExt, setSetting, yLookup } from "@galatsa/core/ydoc";
import { BASICS, canTarget, type PasteOutcome } from "@galatsa/extension-basics";
import type { BundleKey } from "@galatsa/i18n";
import type * as Y from "yjs";
import { editorMessages } from "./messages/index.ts";
import { guideCommands } from "./guide-commands.ts";
import { GUIDES_SETTING } from "./user-settings.ts";

export const CANVAS_EXTENSION = "editor.canvas";
/** Sets the canvas's background: `{ fill }`, a fill or null for none (white). */
export const SET_BACKGROUND = `${CANVAS_EXTENSION}/set-background`;
/** Sets one colour of the palette: `{ index, color }`. */
export const SET_PALETTE_COLOR = `${CANVAS_EXTENSION}/set-palette-color`;
/** Opens the background dialog. */
export const CHANGE_BACKGROUND = `${CANVAS_EXTENSION}/change-background`;
/** Turns guides and snapping on or off (docs/adr/0025). */
export const TOGGLE_GUIDES = `${CANVAS_EXTENSION}/guides`;
/** Shows the rulers and the user's own guides, or hides them (docs/adr/0060). */
export const TOGGLE_RULERS = `${CANVAS_EXTENSION}/rulers`;
/** Shows the grid, or hides it (docs/adr/0060). */
export const TOGGLE_GRID = `${CANVAS_EXTENSION}/grid`;
/** A new horizontal guide: a place of the canvas's menu, `{ space, at }`, or nothing (the middle of the view). */
export const ADD_HORIZONTAL_GUIDE = `${CANVAS_EXTENSION}/horizontal-guide`;
/** A new vertical guide, as `ADD_HORIZONTAL_GUIDE`. */
export const ADD_VERTICAL_GUIDE = `${CANVAS_EXTENSION}/vertical-guide`;
/** Moves a guide: `{ space, id, at }`, `at` in the space's local units. */
export const MOVE_GUIDE = `${CANVAS_EXTENSION}/move-guide`;
/** Removes a guide: `{ space, id }`. */
export const REMOVE_GUIDE = `${CANVAS_EXTENSION}/remove-guide`;
/** Removes the guides of a frame or the canvas: a place of the canvas's menu, `{ space }`, or nothing (the camera's frame). */
export const CLEAR_GUIDES = `${CANVAS_EXTENSION}/clear-guides`;
/** Pastes an imported image as a background filling a rectangle: `{ fragment, rect }`. */
export const ADD_BACKGROUND_IMAGE = `${CANVAS_EXTENSION}/add-background-image`;
/** Makes background elements ordinary elements again: `{ ids }`. */
export const DETACH_BACKGROUND = `${CANVAS_EXTENSION}/detach-background`;
/**
 * The background dialog, opened and closed through the panel service: the
 * editor's interface shows it while this id is open.
 */
export const BACKGROUND_DIALOG = `${CANVAS_EXTENSION}/background`;

function label(key: BundleKey<typeof editorMessages>): Label {
  return messageKey(editorMessages, key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The canvas's background the document sets, or null for none (white). */
export function documentBackground(doc: Y.Doc): Fill | null {
  return backgroundOf({
    [BACKGROUND_SETTING]: roots(doc).settings.get(BACKGROUND_SETTING),
  });
}

/** The document's palette: eight colours, the default's where it sets none. */
export function documentPalette(doc: Y.Doc): FillColor[] {
  const settings = roots(doc).settings;
  return readPalette((key) => settings.get(key));
}

/** A background element, as the dialog lists it. */
export interface BackgroundElement {
  readonly id: ElementId;
  /** Its name, or empty. */
  readonly name: string;
  /** The frame it is the background of, or null on the canvas. */
  readonly frame: { readonly id: ElementId; readonly name: string } | null;
}

/**
 * The elements marked as a background that are seen (not deleted or
 * otherwise gone), back to front within each container, in the order of the
 * document's tree. Not what fills its frame (a map, `fillsFrame`): that is
 * what the frame shows, and is changed and deleted with it
 * (docs/adr/0074-inserting-a-map.md).
 */
export function backgroundElements(
  editor: { readonly doc: Y.Doc; readonly host: ExtensionLookup },
  r: Resolver = new Resolver(yLookup(editor.doc)),
): BackgroundElement[] {
  const ctx = { doc: editor.doc, extensions: editor.host };
  const out: BackgroundElement[] = [];
  const filling = new Set<ElementId>();
  const fillsFrame = (id: ElementId): boolean => {
    const frame = r.parentOf(id);
    if (frame === null) return false;
    for (const filler of frameFillers(ctx, frame, r)) filling.add(filler.id);
    return filling.has(id);
  };
  const nameOf = (id: ElementId): string => {
    const value: unknown = roots(ctx.doc).elements.get(id)?.get("name");
    return typeof value === "string" ? value : "";
  };
  const frameOf = (id: ElementId): ElementId | null => {
    for (let at = r.parentOf(id); at !== null; at = r.parentOf(at)) {
      const e = r.get(at);
      // A frame that is gone (removed, keeping what was in it) is no place.
      if (e !== undefined && isFrame(e as Element) && !r.isGone(at)) return at;
    }
    return null;
  };
  const visit = (parent: ElementId | null): void => {
    for (const id of r.children(parent)) {
      const gone = r.isGone(id);
      const e = r.get(id);
      if (e === undefined) continue;
      if (!gone && isBackground(ctx, id) && !fillsFrame(id)) {
        const frame = frameOf(id);
        out.push({
          id,
          name: nameOf(id),
          frame: frame === null ? null : { id: frame, name: nameOf(frame) },
        });
      }
      // A gone container is transparent: what is in it is seen where it is.
      if (isContainer(e as Element)) visit(id);
    }
  };
  visit(null);
  return out;
}

/**
 * The file name of the image a background element shows (its `asset`, as
 * the document describes it), or empty when it has none.
 */
export function backgroundName(doc: Y.Doc, id: ElementId): string {
  const data: unknown = roots(doc).elements.get(id)?.get("data");
  const asset =
    data !== null && typeof data === "object" && "get" in data
      ? (data as { get(key: string): unknown }).get("asset")
      : undefined;
  if (typeof asset !== "string") return "";
  const info: unknown = roots(doc).assets.get(asset);
  const name =
    info !== null && typeof info === "object"
      ? "get" in info && typeof (info as { get: unknown }).get === "function"
        ? (info as { get(key: string): unknown }).get("name")
        : (info as { name?: unknown }).name
      : undefined;
  return typeof name === "string" ? name : "";
}

/**
 * Why the dialog's action on a background element was refused, as a message
 * key and its values: the frame it is in is locked (unlock it first), or
 * something else.
 */
export function refusalOf(
  ctx: Pick<CommandContext, "doc">,
  id: ElementId,
): { readonly message: string; readonly values?: { readonly name: string } } {
  const r = new Resolver(yLookup(ctx.doc));
  for (let at = r.parentOf(id); at !== null; at = r.parentOf(at)) {
    const e = r.get(at);
    if (e?.locked === true) {
      const value: unknown = roots(ctx.doc).elements.get(at)?.get("name");
      const name = typeof value === "string" && value !== "" ? value : "–";
      return { message: "editor:background.lockedFrame", values: { name } };
    }
  }
  return { message: "editor:background.refused" };
}

export interface BackgroundArgs {
  /** The fill, or null for none (the canvas is white). */
  readonly fill: Fill | null;
}

function readBackgroundArgs(args: unknown): Fill | null | undefined {
  if (!isRecord(args) || !("fill" in args)) return undefined;
  const fill = args["fill"];
  if (fill === null) return null;
  // A pattern belongs to an area, not to the screen (docs/adr/0059).
  return isFill(fill) && !isPattern(fill) ? normalizeFill(fill) : undefined;
}

function isPattern(fill: Fill): boolean {
  return typeof fill !== "string" && fill.kind === "pattern";
}

/** Sets the canvas's background. One undo step; none when it is the same. */
const setBackground = defineCommand<BackgroundArgs, void>({
  name: "set-background",
  label: label("background.set"),
  undoLabel: label("background.set.step"),
  quick: true,
  enabled: (_ctx, args) => readBackgroundArgs(args) !== undefined,
  execute(ctx, args) {
    const fill = readBackgroundArgs(args);
    if (fill === undefined) throw new Error("Not a background");
    if (sameFill(documentBackground(ctx.doc), fill)) return;
    setSetting(ctx.doc, BACKGROUND_SETTING, fill);
  },
});

export interface PaletteColorArgs {
  /** Which colour, 0 to 7. */
  readonly index: number;
  /** "#rrggbb" or "#rrggbbaa". */
  readonly color: FillColor;
}

function readPaletteArgs(args: unknown): PaletteColorArgs | undefined {
  if (!isRecord(args)) return undefined;
  const { index, color } = args;
  if (typeof index !== "number" || !Number.isInteger(index)) return undefined;
  if (index < 0 || index >= PALETTE_SIZE || !isFillColor(color)) return undefined;
  return { index, color: color.toLowerCase() };
}

/**
 * Sets one colour of the palette. One undo step; none when it is the same.
 * What is coloured with the old colour keeps it.
 */
const setPaletteColor = defineCommand<PaletteColorArgs, void>({
  name: "set-palette-color",
  label: label("palette.set"),
  undoLabel: label("palette.set.step"),
  quick: true,
  enabled: (_ctx, args) => readPaletteArgs(args) !== undefined,
  execute(ctx, args) {
    const read = readPaletteArgs(args);
    if (read === undefined) throw new Error("Not a palette colour");
    // One setting per colour, so that changes of two colours at once merge.
    if (documentPalette(ctx.doc)[read.index] === read.color) return;
    setSetting(ctx.doc, paletteSetting(read.index), read.color);
  },
});

/** Opens the background dialog (not an undo step: it changes nothing itself). */
const changeBackground = defineCommand<unknown, void>({
  name: "change-background",
  label: label("background.change"),
  description: label("background.change.description"),
  icon: "background",
  quick: true,
  undoable: false,
  toolbar: "background",
  canvas: { group: "background" },
  execute(ctx) {
    ctx.services.panels.open(BACKGROUND_DIALOG);
  },
});

/**
 * Turns guides and snapping on or off (docs/adr/0025): the program's setting
 * (`GUIDES_SETTING`, under this extension's key), not an undo step. In the
 * menu of empty canvas, with a check mark while they are on.
 */
const toggleGuides = defineCommand<unknown, boolean>({
  name: "guides",
  label: label("guides"),
  description: label("guides.description"),
  quick: true,
  undoable: false,
  canvas: { group: "guides" },
  active: (ctx) => ctx.services.guides.enabled(),
  execute(ctx) {
    const on = !ctx.services.guides.enabled();
    ctx.services.settings.set(GUIDES_SETTING.key, on);
    return on;
  },
});

function readIds(args: unknown): ElementId[] | undefined {
  if (!isRecord(args) || !Array.isArray(args["ids"])) return undefined;
  const ids = args["ids"] as unknown[];
  if (ids.length === 0 || !ids.every((id) => typeof id === "string")) return undefined;
  return [...new Set(ids as string[])];
}

function readDetach(ctx: CommandContext, args: unknown): ElementId[] | undefined {
  const ids = readIds(args);
  if (ids === undefined) return undefined;
  const r = new Resolver(yLookup(ctx.doc));
  return ids.every((id) => isBackground(ctx, id) && canTarget(ctx, r, id))
    ? ids
    : undefined;
}

/**
 * Detaches background elements: they are ordinary elements again, where
 * they are (at the back), and can be selected. One undo step.
 */
const detachBackground = defineCommand<{ readonly ids: readonly ElementId[] }, void>({
  name: "detach-background",
  label: label("background.detach"),
  undoLabel: label("background.detach.step"),
  quick: true,
  enabled: (ctx, args) => readDetach(ctx, args) !== undefined,
  execute(ctx, args) {
    const ids = readDetach(ctx, args);
    if (ids === undefined) throw new Error("Not background elements");
    for (const id of ids) setExt(ctx.doc, id, BACKGROUND_SLOT, null);
  },
});

export interface BackgroundImageArgs {
  /** One element (an imported image), as an importer gives it. */
  readonly fragment: Fragment;
  /** What it fills, in root space: the visible part of the canvas. */
  readonly rect: Rect;
}

function readImageArgs(args: unknown): BackgroundImageArgs | undefined {
  if (!isRecord(args) || !isRecord(args["fragment"]) || !isRecord(args["rect"]))
    return undefined;
  const fragment = args["fragment"] as unknown as Fragment;
  const rect = args["rect"] as unknown as Rect;
  if (!Array.isArray(fragment.roots) || fragment.roots.length !== 1) return undefined;
  const root = fragment.elements?.[fragment.roots[0]!] as Element | undefined;
  const size = (root as { size?: { w: number; h: number } } | undefined)?.size;
  if (size === undefined || !(size.w > 0) || !(size.h > 0)) return undefined;
  if (![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) return undefined;
  if (!(rect.w > 0) || !(rect.h > 0)) return undefined;
  return { fragment, rect };
}

/**
 * Pastes an image as a background of the canvas, filling `rect` (its
 * proportions kept, centred, cut off by nothing: it covers the rectangle), at
 * the back. One undo step; nothing is selected.
 */
const addBackgroundImage = defineCommand<BackgroundImageArgs, ElementId>({
  name: "add-background-image",
  label: label("background.add"),
  undoLabel: label("background.add.step"),
  quick: true,
  enabled: (_ctx, args) => readImageArgs(args) !== undefined,
  execute(ctx, args) {
    const read = readImageArgs(args);
    if (read === undefined) throw new Error("Not an image to use as a background");
    const { fragment, rect } = read;
    const id = fragment.roots[0]!;
    const root = fragment.elements[id] as Element & { size: { w: number; h: number } };
    const scale = Math.max(rect.w / root.size.w, rect.h / root.size.h);
    const w = root.size.w * scale;
    const h = root.size.h * scale;
    const placed: Fragment = {
      ...fragment,
      elements: {
        ...fragment.elements,
        [id]: {
          ...root,
          size: { w, h },
          rot: 0,
          pos: {
            x: rect.x + rect.w / 2 - w / 2,
            y: rect.y + rect.h / 2 - h / 2,
            space: null,
          },
        } as Element,
      },
    };
    const outcome = ctx.run<PasteOutcome>(BASICS.paste, {
      fragment: placed,
      parent: null,
      dx: 0,
      dy: 0,
    });
    const made = outcome.ids[0]!;
    setExt(ctx.doc, made, BACKGROUND_SLOT, true);
    sendToBack(ctx.doc, made);
    ctx.services.selection.set([]);
    return made;
  },
});

export const canvasViewExtension = defineViewExtension({
  id: CANVAS_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [editorMessages],
});

export const canvasExtension: EditExtension = defineEditExtension({
  view: canvasViewExtension,
  contributes: {
    commands: [
      changeBackground,
      setBackground,
      setPaletteColor,
      addBackgroundImage,
      detachBackground,
      toggleGuides,
      ...guideCommands,
    ],
  },
});
