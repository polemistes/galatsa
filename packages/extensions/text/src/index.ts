// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-text: text boxes, with their editing part. A text box is
// shared rich text in a box whose width breaks the lines and whose height
// follows the text. The renderer lays it out and edits it in place; this
// extension says where (textEditing), and formats it: a style for the box
// (title, subtitle or body text, defined once for the presentation), what
// the user sets over the style (font, size, bold, italic, colour and
// alignment), bold and italic for characters, lists for paragraphs. A viewer
// imports "@galatsa/extension-text/view". See docs/adr/0011-text.md and
// docs/adr/0023-text-styles.md.

import type { ElementId, Json } from "@galatsa/core";
import { dataMap, edit, roots, setSetting } from "@galatsa/core/ydoc";
import {
  capabilitiesOf,
  defineCommand,
  defineEditExtension,
  defineElementEditing,
  documentSettings,
  elementFacts,
  fitElementSize,
  insertElement,
  readData,
  typeSettings,
  updateElementData,
  type CommandContext,
  type ContributionId,
  type Control,
  type EditExtension,
  type FieldChange,
  type FieldDefinition,
  type FitCause,
  type PanelDefinition,
} from "@galatsa/extension-api/editing";
import * as Y from "yjs";
import {
  allColored,
  allHave,
  allLists,
  formatChars,
  hasCharAttributes,
  paragraphRanges,
  paragraphsIn,
  setLists,
  wordAt,
  type ListKind,
  type ParagraphRange,
} from "./format.ts";
import { textTool } from "./tool.ts";
import {
  ALIGNS,
  FAMILIES,
  LINE_HEIGHT,
  MAX_SIZE,
  LOOK_KEYS,
  STYLES,
  TEXT_EXTENSION,
  TEXT_TYPE,
  isLookKey,
  isLookValue,
  isMinHeight,
  isStyleId,
  newTextData,
  readStyle,
  sameLookValue,
  scaleAt,
  styleIdOf,
  styleOf,
  styleSetting,
  textLabel,
  textView,
  textViewExtension,
  type Align,
  type Family,
  type LookKey,
  type StyleId,
  type TextLook,
  type TextModel,
} from "./view.ts";

export * from "./view.ts";
export {
  allColored,
  allHave,
  allLists,
  formatChars,
  hasCharAttributes,
  paragraphRanges,
  paragraphsIn,
  setLists,
  wordAt,
  type ListKind,
  type ParagraphRange,
} from "./format.ts";

export const TEXT_COMMANDS = {
  insert: `${TEXT_EXTENSION}/insert`,
  setStyle: `${TEXT_EXTENSION}/set-style`,
  bold: `${TEXT_EXTENSION}/bold`,
  italic: `${TEXT_EXTENSION}/italic`,
  underline: `${TEXT_EXTENSION}/underline`,
  bullets: `${TEXT_EXTENSION}/bullets`,
  numbers: `${TEXT_EXTENSION}/numbers`,
  resetToStyle: `${TEXT_EXTENSION}/reset-to-style`,
  editStyle: `${TEXT_EXTENSION}/edit-style`,
  updateStyle: `${TEXT_EXTENSION}/update-style`,
  changeStyle: `${TEXT_EXTENSION}/change-style`,
} as const;

/** The panel that changes a style ("Change the style …"), one per style. */
export const STYLE_PANELS: { readonly [S in StyleId]: ContributionId } = {
  // i18n-ignore: a panel id, not text
  title: `${TEXT_EXTENSION}/style-title`,
  subtitle: `${TEXT_EXTENSION}/style-subtitle`,
  body: `${TEXT_EXTENSION}/style-body`,
};

/** Width of new text, in font sizes. */
export const NEW_TEXT_WIDTH = 12;
/** The character attributes "Reset to the style" takes away. */
const CHAR_STYLE_ATTRIBUTES = ["bold", "italic", "underline", "color"] as const;

// ---------------------------------------------------------------------------
// Reading texts and styles
// ---------------------------------------------------------------------------

/** A text box's model as it is drawn now: with the document's styles. */
function modelOf(ctx: Pick<CommandContext, "doc">, id: ElementId): TextModel {
  return textView.read(
    readData(ctx, id),
    textView.typeVersion,
    () => {},
    typeSettings(textView, documentSettings(ctx)),
  );
}

/** A style of the document now. */
export function documentStyle(
  ctx: Pick<CommandContext, "doc">,
  style: StyleId,
): TextLook {
  return readStyle(documentSettings(ctx), style);
}

/** True if every id is a text box whose content may be edited. */
function allEditableText(
  ctx: CommandContext,
  ids: readonly unknown[],
): ids is ElementId[] {
  return (
    ids.length > 0 &&
    ids.every((id) => {
      if (typeof id !== "string") return false;
      try {
        return (
          elementFacts(ctx, id).type === TEXT_TYPE && capabilitiesOf(ctx, id).editContent
        );
      } catch {
        return false;
      }
    })
  );
}

function sharedText(ctx: CommandContext, id: ElementId, key = "text"): Y.Text | null {
  try {
    const text = dataMap(ctx.doc, id).get(key);
    return text instanceof Y.Text ? text : null;
  } catch {
    return null;
  }
}

/** Ids from `{ ids }` arguments, or none. */
function idsOf(args: unknown): readonly unknown[] {
  if (args === null || typeof args !== "object") return [];
  const ids = (args as { ids?: unknown }).ids;
  return Array.isArray(ids) ? ids : [];
}

/**
 * The text boxes of the document, with a style if given: those that are
 * seen, and the deleted ones (not purged), which an undo, also another
 * user's, may bring back.
 */
function textsOf(ctx: CommandContext, style?: StyleId): ElementId[] {
  const out: ElementId[] = [];
  for (const [id, record] of roots(ctx.doc).elements.entries()) {
    if (!(record instanceof Y.Map) || record.get("type") !== TEXT_TYPE) continue;
    if (record.get("purged") === true) continue;
    try {
      if (elementFacts(ctx, id).typeVersion > textView.typeVersion) continue;
      if (style !== undefined && styleIdOf(modelOf(ctx, id)) !== style) continue;
    } catch {
      continue;
    }
    out.push(id);
  }
  return out;
}

/**
 * Whether a key of a look changes how the text is laid out: everything but
 * the colour. The alignment does not break the lines anew, but moves them,
 * and where they stand is stored with the text
 * (docs/adr/0032-same-text-everywhere.md).
 */
function changesLines(key: string): boolean {
  return key !== "color";
}

/**
 * Fits the height of text boxes to their text as it is laid out now (a
 * style, a size or a font changed without editing): in the command's undo
 * step, as typing does (docs/adr/0011).
 */
function fitHeights(ctx: CommandContext, ids: Iterable<ElementId>): void {
  for (const id of ids) fitElementSize(ctx, id);
}

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

const LOOK_LABELS = {
  fontFamily: textLabel("font-family"),
  fontSize: textLabel("font-size"),
  bold: textLabel("bold"),
  italic: textLabel("italic"),
  color: textLabel("color"),
  align: textLabel("align"),
} as const;

/** The control of a key of a look, in the properties and in a style's panel. */
const LOOK_CONTROLS: { readonly [K in LookKey]: Control } = {
  fontFamily: {
    kind: "select",
    options: FAMILIES.map((value) => ({ value, label: textLabel(`font.${value}`) })),
  },
  // Text made far from zoom 1 is small or large in world units (its scale).
  fontSize: { kind: "number", min: 0.001, max: 1_000_000 },
  bold: { kind: "toggle" },
  italic: { kind: "toggle" },
  color: { kind: "color" },
  align: {
    kind: "select",
    options: ALIGNS.map((value) => ({ value, label: textLabel(`align.${value}`) })),
  },
};

/** The order of the fields: as they read, from the font to where the lines stand. */
const FIELD_ORDER: readonly LookKey[] = [
  "fontFamily",
  "fontSize",
  "bold",
  "italic",
  "color",
  "align",
];

/**
 * The least height of a text box after a fit: as it was, except where the
 * user changed the size. A resize that changed the height sets it to that
 * height, or takes it away where the text is as tall (the box follows its
 * text again); a resize of the width alone keeps it. Scaled, it is scaled
 * with the box.
 */
export function leastHeight(
  now: number | null,
  boxHeight: number,
  textHeight: number,
  cause: FitCause | undefined,
): number | null {
  if (cause === undefined) return now;
  if (cause.kind === "scale") {
    const scaled = now === null ? null : now * cause.factor;
    return isMinHeight(scaled) ? scaled : null;
  }
  const tolerance = Math.max(boxHeight, cause.from.h) * 1e-9;
  if (Math.abs(boxHeight - cause.from.h) <= tolerance) return now;
  return boxHeight > textHeight * (1 + 1e-9) && isMinHeight(boxHeight) ? boxHeight : null;
}

export const textEditing = defineElementEditing(textView, {
  textEditing(model, box) {
    return {
      key: "text",
      style: styleOf(model),
      box: { x: 0, y: 0, w: box.w, h: box.h },
      autoHeight: true,
      // A box drawn taller than its text is the text's all over.
      fill: true,
    };
  },
  properties: [
    // The style first: what the rest is laid over.
    {
      key: "style",
      label: textLabel("style"),
      quick: true,
      control: {
        kind: "select",
        options: STYLES.map((value) => ({ value, label: textLabel(`style.${value}`) })),
      },
      get: (m) => m.style,
      command: TEXT_COMMANDS.setStyle,
      textToolbar: true,
    },
    ...FIELD_ORDER.map((key): FieldDefinition<TextModel> => ({
      key,
      label: LOOK_LABELS[key],
      quick: true,
      control: LOOK_CONTROLS[key],
      get: (m) => m[key],
      command: TEXT_COMMANDS.setStyle,
      // Over the text while it is edited (docs/adr/0052): all but bold and
      // italic, which are buttons there, for the selected characters.
      ...(key === "bold" || key === "italic" ? {} : { textToolbar: true }),
    })),
  ],
  // The height follows the lines, as they are laid out now (docs/adr/0023),
  // and the lines are stored with the text, so that every browser engine
  // draws them where this one broke them (docs/adr/0032-same-text-everywhere.md).
  // The box is at least as tall as the user drew or dragged it
  // (docs/adr/0052-text-toolbar-and-drawn-boxes.md).
  fitSize(model, box, services, cause) {
    const { height, stored } = services.text.layout(
      model.text,
      styleOf(model),
      box.w,
      box.id,
    );
    if (!(height > 0) || !Number.isFinite(height)) return undefined;
    const minHeight = leastHeight(model.minHeight, box.h, height, cause);
    return {
      w: box.w,
      h: Math.max(height, minHeight ?? 0),
      data: { layout: stored, minHeight },
    };
  },
  actions: [
    TEXT_COMMANDS.resetToStyle,
    TEXT_COMMANDS.editStyle,
    TEXT_COMMANDS.updateStyle,
  ],
});

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** Where a formatting command acts: a range of one shared text each. */
interface Target {
  readonly id: ElementId;
  readonly text: Y.Text;
  readonly index: number;
  readonly length: number;
  /** The whole text of a box that is not being edited. */
  readonly whole: boolean;
}

/**
 * The text a formatting command acts on: while a text box is edited in place,
 * its selection (for characters, the word at the caret when nothing is
 * selected); otherwise the whole text of each text box in `{ ids }`.
 */
function targets(ctx: CommandContext, args: unknown, chars: boolean): Target[] {
  const state = ctx.services.text.current();
  if (state !== null) {
    if (!allEditableText(ctx, [state.id])) return [];
    const text = sharedText(ctx, state.id, state.key);
    if (text === null) return [];
    let { index, length } = state;
    if (chars && length === 0) {
      const plain = text.toString();
      // A text box with no characters yet: the whole box, so that what is
      // typed next is bold. (Not a part of an element: a table's cell.)
      if (!/[^\n]/.test(plain) && state.part === undefined && state.key === "text")
        return [{ id: state.id, text, index: 0, length: text.length, whole: true }];
      const word = wordAt(plain, index);
      if (word === null) return [];
      ({ index, length } = word);
    }
    return [{ id: state.id, text, index, length, whole: false }];
  }
  const ids = idsOf(args);
  if (!allEditableText(ctx, ids)) return [];
  const out: Target[] = [];
  for (const id of ids) {
    const text = sharedText(ctx, id);
    if (text === null) return [];
    out.push({ id, text, index: 0, length: text.length, whole: true });
  }
  return out;
}

/**
 * Bold and italic. While a text is edited, on the selected characters: a
 * character is bold where it says so, or where the whole text is and it does
 * not say otherwise. On whole boxes, the box's own value (and characters
 * follow it again), so that "Update the style from this text" takes it;
 * also for the box being edited while it has no characters yet, so that
 * what is typed next is bold.
 */
function charToggle(name: "bold" | "italic", shortcut: string) {
  /** Whether every character the command acts on is bold (a box without characters: the box). */
  const isOn = (ctx: CommandContext, list: readonly Target[]): boolean =>
    list.length > 0 &&
    list.every((t) => {
      const model = modelOf(ctx, t.id);
      return hasChars(t)
        ? allHave(t.text, t.index, t.length, name, model[name])
        : model[name];
    });
  return defineCommand<unknown, void>({
    name,
    label: textLabel(name),
    undoLabel: textLabel(`${name}.step`),
    icon: name,
    shortcuts: [shortcut],
    quick: true,
    textToolbar: {},
    enabled: (ctx, args) => targets(ctx, args, true).some((t) => t.whole || hasChars(t)),
    // Pressed in the toolbar over the text while the selected characters are.
    active: (ctx) =>
      ctx.services.text.current() !== null && isOn(ctx, targets(ctx, undefined, true)),
    execute(ctx, args) {
      const list = targets(ctx, args, true);
      const on = !isOn(ctx, list);
      edit(ctx.doc, () => {
        for (const t of list) {
          const model = modelOf(ctx, t.id);
          if (t.whole) {
            const own = sameLookValue(name, on, model.base[name]) ? null : on;
            if ((model.own[name] ?? null) !== own)
              updateElementData(ctx, t.id, { [name]: own });
            formatChars(t.text, 0, t.text.length, { [name]: null });
          } else {
            const box = model[name];
            const value = on ? (box ? null : true) : box ? false : null;
            formatChars(t.text, t.index, t.length, { [name]: value });
          }
        }
        fitHeights(
          ctx,
          list.map((t) => t.id),
        );
      });
    },
  });
}

/**
 * Underline: a format of characters only, which no style sets. While a text
 * is edited, on the selected characters (the word at the caret); on whole
 * boxes, on all their characters. Underlined where every character is, and
 * taken off then. It does not change the lines.
 */
const underline = defineCommand<unknown, void>({
  name: "underline",
  label: textLabel("underline"),
  undoLabel: textLabel("underline.step"),
  icon: "underline",
  shortcuts: ["Mod+U"],
  quick: true,
  textToolbar: {},
  enabled: (ctx, args) => targets(ctx, args, true).some(hasChars),
  active(ctx) {
    if (ctx.services.text.current() === null) return false;
    const list = targets(ctx, undefined, true).filter(hasChars);
    return list.length > 0 && list.every(underlined);
  },
  execute(ctx, args) {
    const list = targets(ctx, args, true).filter(hasChars);
    const on = !list.every(underlined);
    edit(ctx.doc, () => {
      for (const t of list)
        formatChars(t.text, t.index, t.length, { underline: on ? true : null });
      // The lines stored with the text are for its characters as they are
      // formatted (docs/adr/0032): stored anew in this step.
      fitHeights(
        ctx,
        list.map((t) => t.id),
      );
    });
  },
});

function underlined(t: Target): boolean {
  return allHave(t.text, t.index, t.length, "underline");
}

/** Whether a target holds any character (not only line breaks). */
function hasChars(t: Target): boolean {
  return /[^\n]/.test(t.text.toString().slice(t.index, t.index + t.length));
}

function paragraphsOf(t: Target): ParagraphRange[] {
  const text = t.text.toString();
  return t.whole ? paragraphRanges(text) : paragraphsIn(text, t.index, t.length);
}

function listToggle(name: "bullets" | "numbers", kind: ListKind, shortcut: string) {
  return defineCommand<unknown, void>({
    name,
    label: textLabel(name),
    undoLabel: textLabel(`${name}.step`),
    icon: name,
    shortcuts: [shortcut],
    quick: true,
    textToolbar: {},
    enabled: (ctx, args) => targets(ctx, args, false).length > 0,
    // Pressed in the toolbar over the text while the caret's paragraphs are such a list.
    active(ctx) {
      if (ctx.services.text.current() === null) return false;
      const list = targets(ctx, undefined, false);
      return (
        list.length > 0 && list.every((t) => allLists(t.text, paragraphsOf(t), kind))
      );
    },
    execute(ctx, args) {
      const list = targets(ctx, args, false).map((t) => ({
        t,
        paragraphs: paragraphsOf(t),
      }));
      const off = list.every(({ t, paragraphs }) => allLists(t.text, paragraphs, kind));
      edit(ctx.doc, () => {
        for (const { t, paragraphs } of list)
          setLists(t.text, paragraphs, off ? null : kind);
        // The indent can make lines wrap: the height and the stored lines
        // follow, in this step, also for the text being edited in place.
        fitHeights(
          ctx,
          list.map(({ t }) => t.id),
        );
      });
    },
  });
}

// ---------------------------------------------------------------------------
// A text's style and what it sets over it
// ---------------------------------------------------------------------------

/** Arguments of a field's command, checked. */
function readFieldChange(args: unknown): FieldChange | undefined {
  if (args === null || typeof args !== "object") return undefined;
  const { ids, key, value } = args as Partial<FieldChange>;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return undefined;
  if (typeof key !== "string" || value === undefined) return undefined;
  return { ids, key, value: value as Json };
}

/**
 * What a field of a text writes, per text: the style; or a key of the look,
 * set on the text, or taken off it (null) where the value is the style's,
 * so that the text follows its style again. Empty where nothing changes;
 * undefined where the change is not one this version writes.
 */
function fieldWrites(
  ctx: CommandContext,
  change: FieldChange,
): Map<ElementId, Record<string, Json>> | undefined {
  const { key, value } = change;
  if (key === "style") {
    if (!isStyleId(value)) return undefined;
  } else if (!isLookKey(key) || !isLookValue(key, value)) return undefined;
  if (!allEditableText(ctx, change.ids)) return undefined;
  const out = new Map<ElementId, Record<string, Json>>();
  for (const id of change.ids) {
    if (key === "style") {
      if (modelOf(ctx, id).style !== value) out.set(id, { style: value });
      continue;
    }
    const model = modelOf(ctx, id);
    const own = sameLookValue(key, value, model.base[key])
      ? null
      : key === "color"
        ? String(value).toLowerCase()
        : value;
    const now = model.own[key] ?? null;
    if (own === null ? now !== null : !sameLookValue(key, own, now))
      out.set(id, { [key]: own });
  }
  return out;
}

/**
 * Where a colour chosen for the text being edited goes on characters: its
 * selection, when the field is for that text alone and characters are
 * selected (docs/adr/0052). Null: the whole box, as for every other key.
 */
function colorTarget(ctx: CommandContext, change: FieldChange): Target | null {
  if (change.key !== "color" || change.ids.length !== 1) return null;
  const state = ctx.services.text.current();
  if (state === null || state.id !== change.ids[0] || state.length === 0) return null;
  if (state.part !== undefined || state.key !== "text") return null;
  const text = sharedText(ctx, state.id, state.key);
  if (text === null) return null;
  const target = {
    id: state.id,
    text,
    index: state.index,
    length: state.length,
    whole: false,
  };
  return hasChars(target) ? target : null;
}

/**
 * The fields' command: the style of the given boxes, or a key of their look
 * set over the style (font, size, bold, italic, colour, alignment). A colour
 * chosen while characters of the text being edited are selected is theirs
 * alone. A change that changes nothing is not offered.
 */
const setStyle = defineCommand<unknown, void>({
  name: "set-style",
  label: textLabel("set-style"),
  undoLabel: textLabel("set-style.step"),
  quick: true,
  enabled(ctx, args) {
    const change = readFieldChange(args);
    if (change === undefined) return false;
    const chars = colorTarget(ctx, change);
    if (chars !== null)
      return (
        isLookValue("color", change.value) &&
        allEditableText(ctx, change.ids) &&
        !allColored(
          chars.text,
          chars.index,
          chars.length,
          String(change.value),
          modelOf(ctx, chars.id).color,
        )
      );
    const writes = fieldWrites(ctx, change);
    return writes !== undefined && writes.size > 0;
  },
  execute(ctx, args) {
    const change = readFieldChange(args)!;
    const chars = colorTarget(ctx, change);
    if (chars !== null) {
      // The box's own colour is not set on characters: they follow the box.
      const color = String(change.value).toLowerCase();
      const value = sameLookValue("color", color, modelOf(ctx, chars.id).color)
        ? null
        : color;
      edit(ctx.doc, () => {
        formatChars(chars.text, chars.index, chars.length, { color: value });
        // The lines stored with the text are for its characters as they
        // are formatted (docs/adr/0032): stored anew in this step.
        fitHeights(ctx, [chars.id]);
      });
      return;
    }
    const writes = fieldWrites(ctx, change)!;
    edit(ctx.doc, () => {
      for (const [id, data] of writes) updateElementData(ctx, id, data);
      if (change.key === "style" || changesLines(change.key))
        fitHeights(ctx, writes.keys());
    });
  },
});

/** Whether a text sets anything over its style: keys of its own, or formatted characters. */
function hasOwn(ctx: CommandContext, id: ElementId): boolean {
  const model = modelOf(ctx, id);
  if (Object.keys(model.own).length > 0) return true;
  const text = sharedText(ctx, id);
  return text !== null && hasCharAttributes(text, CHAR_STYLE_ATTRIBUTES);
}

/**
 * "Reset to the style": the boxes look as their style says again. What the
 * user set on them goes, on the box and on characters (bold, italic,
 * colour); lists stay, as they are the text's structure. One undo step.
 */
const resetToStyle = defineCommand<{ readonly ids: readonly ElementId[] }, void>({
  name: "reset-to-style",
  label: textLabel("reset-to-style"),
  undoLabel: textLabel("reset-to-style.step"),
  quick: true,
  enabled(ctx, args) {
    const ids = idsOf(args);
    return allEditableText(ctx, ids) && ids.some((id) => hasOwn(ctx, id));
  },
  execute(ctx, args) {
    const ids = idsOf(args) as ElementId[];
    edit(ctx.doc, () => {
      for (const id of ids) {
        const model = modelOf(ctx, id);
        const clear: Record<string, null> = {};
        for (const key of Object.keys(model.own)) clear[key] = null;
        if (Object.keys(clear).length > 0) updateElementData(ctx, id, clear);
        const text = sharedText(ctx, id);
        if (text !== null && hasCharAttributes(text, CHAR_STYLE_ATTRIBUTES))
          formatChars(text, 0, text.length, {
            bold: null,
            italic: null,
            underline: null,
            color: null,
          });
      }
      fitHeights(ctx, ids);
    });
  },
});

/** The one style of the given text boxes, or null when they have several or none. */
function oneStyle(ctx: CommandContext, args: unknown): StyleId | null {
  const ids = idsOf(args);
  if (!allEditableText(ctx, ids)) return null;
  const styles = new Set(ids.map((id) => styleIdOf(modelOf(ctx, id))));
  return styles.size === 1 ? [...styles][0]! : null;
}

/**
 * "Change the style …": opens the panel of the boxes' style, in which each
 * key of the style is a field. Not an undo step: it changes nothing itself.
 */
const editStyle = defineCommand<{ readonly ids: readonly ElementId[] }, void>({
  name: "edit-style",
  label: textLabel("edit-style"),
  quick: true,
  undoable: false,
  enabled: (ctx, args) => oneStyle(ctx, args) !== null,
  execute(ctx, args) {
    const style = oneStyle(ctx, args);
    if (style === null) throw new Error("Not text boxes of one style");
    for (const other of STYLES)
      if (other !== style) ctx.services.panels.close(STYLE_PANELS[other]);
    ctx.services.panels.open(STYLE_PANELS[style]);
  },
});

/**
 * What "Update the style from this text" writes to the style: each key the
 * text sets over it, the size as it would be at scale 1. Undefined when the
 * boxes are not of one style and one look, or set nothing.
 */
function styleUpdate(
  ctx: CommandContext,
  args: unknown,
): { style: StyleId; keys: Partial<TextLook>; ids: ElementId[] } | undefined {
  const style = oneStyle(ctx, args);
  if (style === null) return undefined;
  const ids = idsOf(args) as ElementId[];
  const models = ids.map((id) => modelOf(ctx, id));
  const first = models[0]!;
  // Several boxes only when they look the same.
  for (const m of models)
    for (const key of LOOK_KEYS)
      if (!sameLookValue(key, m[key], first[key]) || m.scale !== first.scale)
        return undefined;
  const keys: Record<string, unknown> = {};
  for (const key of LOOK_KEYS) {
    if (!models.some((m) => m.own[key] !== undefined)) continue;
    keys[key] =
      key === "fontSize" ? Math.min(MAX_SIZE, first.fontSize / first.scale) : first[key];
  }
  if (Object.keys(keys).length === 0) return undefined;
  return { style, keys: keys as Partial<TextLook>, ids };
}

/**
 * "Update the style from this text": the style takes what the text sets over
 * it, and the text follows its style again. Every text of the style changes
 * with it; what the others set themselves stays theirs. One undo step.
 */
const updateStyle = defineCommand<{ readonly ids: readonly ElementId[] }, void>({
  name: "update-style",
  label: textLabel("update-style"),
  undoLabel: textLabel("update-style.step"),
  quick: true,
  enabled: (ctx, args) => styleUpdate(ctx, args) !== undefined,
  execute(ctx, args) {
    const update = styleUpdate(ctx, args);
    if (update === undefined) throw new Error("Nothing to update the style with");
    const clear: Record<string, null> = {};
    for (const key of Object.keys(update.keys)) clear[key] = null;
    edit(ctx.doc, () => {
      for (const [key, value] of Object.entries(update.keys))
        setSetting(ctx.doc, styleSetting(update.style, key as LookKey), value as Json);
      for (const id of update.ids) updateElementData(ctx, id, clear);
      fitHeights(ctx, textsOf(ctx, update.style));
    });
  },
});

// ---------------------------------------------------------------------------
// The styles themselves
// ---------------------------------------------------------------------------

/** A style panel's field change, `{ key: "<style>.<key>", value }`, checked. */
function readStyleChange(
  args: unknown,
): { style: StyleId; key: LookKey; value: Json } | undefined {
  const change = readFieldChange(args);
  if (change === undefined) return undefined;
  const dot = change.key.indexOf(".");
  const style = change.key.slice(0, dot);
  const key = change.key.slice(dot + 1);
  if (dot < 0 || !isStyleId(style) || !isLookKey(key)) return undefined;
  if (!isLookValue(key, change.value)) return undefined;
  const value = key === "color" ? String(change.value).toLowerCase() : change.value;
  return { style, key, value };
}

/**
 * Changes one key of a style: every text with the style changes with it
 * (with new line breaks and heights), except where a text sets the key
 * itself. One undo step; a change that changes nothing is not offered.
 */
const changeStyle = defineCommand<FieldChange, void>({
  name: "change-style",
  label: textLabel("change-style"),
  undoLabel: textLabel("change-style.step"),
  quick: true,
  enabled(ctx, args) {
    const change = readStyleChange(args);
    if (change === undefined) return false;
    return !sameLookValue(
      change.key,
      documentStyle(ctx, change.style)[change.key],
      change.value,
    );
  },
  execute(ctx, args) {
    const change = readStyleChange(args);
    if (change === undefined) throw new Error("Not a change of a style");
    edit(ctx.doc, () => {
      setSetting(ctx.doc, styleSetting(change.style, change.key), change.value);
      if (changesLines(change.key)) fitHeights(ctx, textsOf(ctx, change.style));
    });
  },
});

/** The panel of one style: a field per key, read from the document. */
function stylePanel(style: StyleId): PanelDefinition {
  return {
    name: `style-${style}`,
    label: textLabel(`style-panel.${style}`),
    quick: true,
    location: "side",
    content: {
      kind: "fields",
      fields: FIELD_ORDER.map((key): FieldDefinition<CommandContext> => ({
        key: `${style}.${key}`,
        label: LOOK_LABELS[key],
        quick: true,
        control: LOOK_CONTROLS[key],
        get: (ctx) => documentStyle(ctx, style)[key],
        command: TEXT_COMMANDS.changeStyle,
      })),
    },
  };
}

// ---------------------------------------------------------------------------
// New text
// ---------------------------------------------------------------------------

export interface InsertTextArgs {
  /** Top-left corner of the box, in the parent's space (default: the middle of the view). */
  readonly x?: number;
  readonly y?: number;
  /** Instead of `y`: where the middle of the first line is, in the parent's space. */
  readonly firstLineY?: number;
  /** Width of the box; default NEW_TEXT_WIDTH font sizes. */
  readonly w?: number;
  /**
   * The height the box was drawn with: its least height, where that is more
   * than a line (docs/adr/0052). Default: as tall as its text.
   */
  readonly h?: number;
  readonly text?: string;
  /** Default body text. */
  readonly style?: StyleId;
  /** Default from the zoom (`scaleAt`). */
  readonly scale?: number;
  /** Set on the text over its style. */
  readonly fontSize?: number;
  readonly fontFamily?: Family;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly color?: string;
  readonly align?: Align;
  readonly parent?: ElementId | null;
}

function readInsert(args: unknown): InsertTextArgs | null {
  if (args === undefined) return {};
  if (args === null || typeof args !== "object") return null;
  const a = args as Record<string, unknown>;
  const finite = (v: unknown): boolean =>
    v === undefined || (typeof v === "number" && Number.isFinite(v));
  if (!finite(a["x"]) || !finite(a["y"]) || !finite(a["firstLineY"])) return null;
  const positive = (v: unknown): boolean =>
    v === undefined || (typeof v === "number" && Number.isFinite(v) && v > 0);
  if (!positive(a["w"]) || !positive(a["h"]) || !positive(a["scale"])) return null;
  if (a["text"] !== undefined && typeof a["text"] !== "string") return null;
  if (a["style"] !== undefined && !isStyleId(a["style"])) return null;
  for (const key of LOOK_KEYS)
    if (a[key] !== undefined && !isLookValue(key, a[key])) return null;
  if (
    a["parent"] !== undefined &&
    a["parent"] !== null &&
    typeof a["parent"] !== "string"
  )
    return null;
  return a as InsertTextArgs;
}

/** The font size a new text of a style and scale gets, with what it sets itself. */
function newSize(ctx: CommandContext, a: InsertTextArgs, scale: number): number {
  return a.fontSize ?? documentStyle(ctx, a.style ?? "body").fontSize * scale;
}

const insertText = defineCommand<unknown, ElementId>({
  name: "insert",
  label: textLabel("insert"),
  undoLabel: textLabel("insert.step"),
  quick: true,
  // On empty canvas (docs/adr/0019): the context menu's "Insert text", and
  // a double click; the first line is centred on the point, as with the tool.
  canvas: {
    group: "insert",
    args(place): InsertTextArgs {
      return {
        x: place.local.x,
        firstLineY: place.local.y,
        scale: scaleAt(place.zoom),
        parent: place.frame,
      };
    },
    editsText: true,
    doubleClick: true,
  },
  enabled: (_ctx, args) => readInsert(args) !== null,
  execute(ctx, args) {
    const a = readInsert(args)!;
    const scale = a.scale ?? scaleAt(ctx.services.camera.get().zoom);
    const fontSize = newSize(ctx, a, scale);
    const text = a.text ?? "";
    const w = a.w ?? fontSize * NEW_TEXT_WIDTH;
    const lines = text.replace(/\n$/, "").split("\n").length;
    // A box drawn taller than a line keeps that height as its least.
    const minHeight =
      a.h !== undefined && a.h > fontSize * LINE_HEIGHT && isMinHeight(a.h)
        ? a.h
        : undefined;
    const h = Math.max(lines * fontSize * LINE_HEIGHT, minHeight ?? 0);
    const view = ctx.services.camera.viewport();
    const own: Partial<Record<LookKey, unknown>> = {};
    for (const key of LOOK_KEYS) if (a[key] !== undefined) own[key] = a[key];
    const id = insertElement(ctx, {
      type: TEXT_TYPE,
      parent: a.parent ?? null,
      x: a.x ?? view.x + view.w / 2 - w / 2,
      y:
        a.firstLineY !== undefined
          ? a.firstLineY - (fontSize * LINE_HEIGHT) / 2
          : (a.y ?? view.y + view.h / 2 - h / 2),
      size: { w, h },
      data: newTextData({
        text,
        style: a.style ?? "body",
        scale,
        ...(minHeight !== undefined ? { minHeight } : {}),
        ...(own as Parameters<typeof newTextData>[0]),
      }),
    });
    // Lines that wrap at the box's width make it taller (in the same step).
    if (text !== "") fitHeights(ctx, [id]);
    return id;
  },
});

export const textExtension: EditExtension = defineEditExtension({
  view: textViewExtension,
  contributes: {
    elementTypes: [textEditing],
    commands: [
      insertText,
      setStyle,
      charToggle("bold", "Mod+B"),
      charToggle("italic", "Mod+I"),
      underline,
      listToggle("bullets", "bullet", "Mod+Shift+8"),
      listToggle("numbers", "ordered", "Mod+Shift+7"),
      resetToStyle,
      editStyle,
      updateStyle,
      changeStyle,
    ],
    tools: [textTool],
    panels: STYLES.map(stylePanel),
  },
});
