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

import {
  isRemoved,
  linkUrlOf,
  liveRoutes,
  readLink,
  routeSteps,
  sameLink,
  type ElementId,
  type Json,
  type Link,
} from "@galatsa/core";
import {
  addAsset,
  dataMap,
  edit,
  roots,
  setSetting,
  stopsAndRoutesOf,
} from "@galatsa/core/ydoc";
import {
  capabilitiesOf,
  defineCommand,
  defineEditExtension,
  defineElementEditing,
  documentSettings,
  elementFacts,
  FONT_FACES,
  fontFaceKey,
  fontNameKey,
  fontRef,
  readDocumentFont,
  type ImportAdditionArgs,
  elementLink,
  fitElementSize,
  insertElement,
  readData,
  setElementLink,
  typeSettings,
  updateElementData,
  type CommandContext,
  type ContributionId,
  type Control,
  type EditExtension,
  type FieldChange,
  type FieldDefinition,
  type FitCause,
  type TextEditingState,
  type PanelDefinition,
  type SelectOption,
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
  paragraphStylesOf,
  setLists,
  setParagraphStyles,
  wordAt,
  type ListKind,
  type ParagraphRange,
} from "./format.ts";
import {
  chooseStyle,
  chosenStyle,
  documentStyles,
  newStyleId,
  styleOptions,
  styleShownName,
} from "./styles.ts";
import { textTool } from "./tool.ts";
import {
  editedSize,
  factorFor,
  mixedSizes,
  paragraphSizeAt,
  sameSize,
  selectedSizes,
} from "./sizes.ts";
import {
  ADD_FONTS,
  FONT_FILE_ACCEPT,
  fontImporter,
  fontNamed,
  fontOptions,
  newFontId,
  readFontAddition,
} from "./fonts.ts";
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
  linkedStops,
  isBuiltInStyle,
  isChoosableStyle,
  isStyleName,
  isStyleTitle,
  MAX_STYLE_NAME,
  newTextData,
  readStyle,
  sameLookValue,
  scaleAt,
  styleIdOf,
  styleOf,
  styleRemoved,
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
  caretSize,
  editedSize,
  factorFor,
  isSizeFactor,
  MAX_SIZE_FACTOR,
  MIN_SIZE_FACTOR,
  mixedSizes,
  paragraphSizeAt,
  selectedSizes,
  shownSize,
} from "./sizes.ts";
export {
  choosableStyles,
  chosenStyle,
  documentStyles,
  styleOptions,
  styleShownName,
} from "./styles.ts";
export {
  ADD_FONTS,
  FONT_FILE_ACCEPT,
  documentFonts,
  fontImporter,
  fontOptions,
  readFontAddition,
  type FontAddition,
} from "./fonts.ts";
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
  chooseStyle: `${TEXT_EXTENSION}/choose-style`,
  renameStyle: `${TEXT_EXTENSION}/rename-style`,
  newStyle: `${TEXT_EXTENSION}/new-style`,
  duplicateStyle: `${TEXT_EXTENSION}/duplicate-style`,
  removeStyle: `${TEXT_EXTENSION}/remove-style`,
  link: `${TEXT_EXTENSION}/link`,
  setLink: `${TEXT_EXTENSION}/set-link`,
  removeLink: `${TEXT_EXTENSION}/remove-link`,
  addFonts: ADD_FONTS,
  addFontFile: `${TEXT_EXTENSION}/add-font-file`,
  removeFont: `${TEXT_EXTENSION}/remove-font`,
} as const;

/**
 * The panel of the text styles ("Change the style …"): which style it
 * changes, and that style's keys; in advanced mode also its name, and
 * buttons that add, duplicate and remove styles (docs/adr/0057).
 */
export const STYLES_PANEL: ContributionId = `${TEXT_EXTENSION}/styles`;

/** Width of new text, in font sizes. */
export const NEW_TEXT_WIDTH = 12;
/** The character attributes "Reset to the style" takes away. */
const CHAR_STYLE_ATTRIBUTES = ["bold", "italic", "underline", "color", "size"] as const;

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
      if (style !== undefined && !usesStyle(ctx, modelOf(ctx, id), style)) continue;
    } catch {
      continue;
    }
    out.push(id);
  }
  return out;
}

/** Whether a text is drawn with a style: its own, or one of its paragraphs' (docs/adr/0057). */
function usesStyle(ctx: CommandContext, model: TextModel, style: StyleId): boolean {
  if (model.styleId === style) return true;
  const settings = documentSettings(ctx);
  return Object.keys(model.paragraphStyles).some(
    (name) => styleIdOf({ style: name }, settings) === style,
  );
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
  // The stops its characters link to (docs/adr/0057).
  references: (model) => linkedStops(model.text),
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
      // The presentation's styles, those the user added too (docs/adr/0057).
      options: styleOptions,
      get: (m) => m.style,
      // While the text is edited: the style of the caret's paragraph.
      textValue: (m, state) => editedParagraphStyle(m, state),
      command: TEXT_COMMANDS.setStyle,
      textToolbar: true,
    },
    ...FIELD_ORDER.map((key): FieldDefinition<TextModel> => ({
      key,
      label: LOOK_LABELS[key],
      quick: true,
      control: LOOK_CONTROLS[key],
      // The presentation's own fonts first (docs/adr/0058).
      ...(key === "fontFamily" ? { options: fontOptions } : {}),
      get: (m) => m[key],
      command: TEXT_COMMANDS.setStyle,
      // Over the text while it is edited (docs/adr/0052): all but bold and
      // italic, which are buttons there, for the selected characters.
      ...(key === "bold" || key === "italic" ? {} : { textToolbar: true }),
      // The size is the selected characters', or what is typed next at the
      // caret, and only while the text is edited: the users decided that a
      // text's size is not set from outside the box
      // (docs/adr/0070-character-sizes.md).
      ...(key === "fontSize"
        ? {
            whileEditing: true,
            textValue: (m: TextModel, state: TextEditingState) => editedSize(m, state),
            textMixed: (m: TextModel, state: TextEditingState) => mixedSizes(m, state),
          }
        : {}),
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

// ---------------------------------------------------------------------------
// Links (docs/adr/0057)
// ---------------------------------------------------------------------------

/**
 * What a link is made on: while a text box is edited in place, its selected
 * characters (with nothing selected, the link at the caret, or the word
 * there); otherwise the selected elements, each as a whole (a shape or an
 * image as a button).
 */
type LinkTarget =
  | {
      readonly kind: "chars";
      readonly id: ElementId;
      readonly text: Y.Text;
      readonly index: number;
      readonly length: number;
    }
  | { readonly kind: "elements"; readonly ids: readonly ElementId[] };

function linkTarget(ctx: CommandContext, args: unknown): LinkTarget | null {
  const state = ctx.services.text.current();
  if (state !== null) {
    // Text in a part of an element (a table's cell) has no links yet.
    if (state.part !== undefined || state.key !== "text") return null;
    if (!allEditableText(ctx, [state.id])) return null;
    const text = sharedText(ctx, state.id, state.key);
    if (text === null) return null;
    let { index, length } = state;
    if (length === 0) {
      const found = linkedRunAt(text, index) ?? wordAt(text.toString(), index);
      if (found === null) return null;
      ({ index, length } = found);
    }
    if (!/[^\n]/.test(text.toString().slice(index, index + length))) return null;
    return { kind: "chars", id: state.id, text, index, length };
  }
  const given = idsOf(args);
  const ids = given.length > 0 ? given : ctx.services.selection.get();
  if (ids.length === 0) return null;
  for (const id of ids) {
    if (typeof id !== "string") return null;
    try {
      const facts = elementFacts(ctx, id);
      if (ctx.extensions.elementType(facts.type) === undefined) return null;
      if (!capabilitiesOf(ctx, id).editContent) return null;
    } catch {
      return null;
    }
  }
  return { kind: "elements", ids: ids as ElementId[] };
}

/** The characters around `index` that link to one place, or null where none do. */
function linkedRunAt(
  text: Y.Text,
  index: number,
): { index: number; length: number } | null {
  const runs: { from: number; to: number; link: Link | null }[] = [];
  let at = 0;
  for (const op of text.toDelta() as { insert: unknown; attributes?: object }[]) {
    const n = typeof op.insert === "string" ? op.insert.length : 1;
    const link = readLink((op.attributes as { link?: unknown } | undefined)?.link);
    const last = runs.at(-1);
    if (last !== undefined && sameLink(last.link, link)) last.to = at + n;
    else runs.push({ from: at, to: at + n, link });
    at += n;
  }
  // The caret at the end of a link is in it, as where typing would go on.
  const run =
    runs.find((r) => r.link !== null && index > r.from && index < r.to) ??
    runs.find((r) => r.link !== null && index === r.to) ??
    runs.find((r) => r.link !== null && index === r.from);
  return run === undefined ? null : { index: run.from, length: run.to - run.from };
}

/** The link of the target: the one all of it has, or null (none, or several). */
function linkOf(ctx: CommandContext, target: LinkTarget): Link | null {
  if (target.kind === "elements") {
    const links = target.ids.map((id) => elementLink(ctx, id));
    return links.every((l) => sameLink(l, links[0] ?? null)) ? (links[0] ?? null) : null;
  }
  let found: Link | null | undefined;
  let at = 0;
  const end = target.index + target.length;
  for (const op of target.text.toDelta() as { insert: unknown; attributes?: object }[]) {
    const n = typeof op.insert === "string" ? op.insert.length : 1;
    const from = Math.max(at, target.index);
    const to = Math.min(at + n, end);
    if (from < to) {
      const part =
        typeof op.insert === "string" ? op.insert.slice(from - at, to - at) : " ";
      // Line breaks between paragraphs carry no link.
      if (/[^\n]/.test(part)) {
        const link = readLink((op.attributes as { link?: unknown } | undefined)?.link);
        if (found === undefined) found = link;
        else if (!sameLink(found, link)) return null;
      }
    }
    at += n;
  }
  return found ?? null;
}

/** Whether any of the target links anywhere. */
function hasLink(ctx: CommandContext, target: LinkTarget): boolean {
  if (target.kind === "elements")
    return target.ids.some((id) => elementLink(ctx, id) !== null);
  return target.text.toDelta().reduce(
    (
      state: { at: number; any: boolean },
      op: { insert: unknown; attributes?: { link?: unknown } },
    ) => {
      const n = typeof op.insert === "string" ? op.insert.length : 1;
      const overlaps =
        state.at < target.index + target.length && state.at + n > target.index;
      return {
        at: state.at + n,
        any: state.any || (overlaps && readLink(op.attributes?.link) !== null),
      };
    },
    { at: 0, any: false },
  ).any;
}

/**
 * Writes a link on the target, or takes it off with null. Characters that
 * become a link are underlined, as links are shown, and the underline goes
 * with the link; the lines do not change, but are stored anew with the
 * characters' formats (docs/adr/0032).
 */
function writeLink(ctx: CommandContext, target: LinkTarget, link: Link | null): void {
  edit(ctx.doc, () => {
    if (target.kind === "elements") {
      for (const id of target.ids) setElementLink(ctx, id, link);
      return;
    }
    formatChars(target.text, target.index, target.length, {
      link: link === null ? null : { ...link },
      underline: link === null ? null : true,
    });
    // The stops it links to, in `refs` (through the type's `references`),
    // and the lines stored anew.
    updateElementData(ctx, target.id, {});
    fitHeights(ctx, [target.id]);
  });
}

/** The panel where a link is made, changed or taken off: an address, or a stop. */
export const LINK_PANEL: ContributionId = `${TEXT_EXTENSION}/link`;

/**
 * "Link …" (Ctrl+K while a text is edited, in the toolbar over the text,
 * and in the context menu of a selection): opens the link's panel for the
 * selected characters or elements. Not an undo step: it changes nothing.
 */
const linkCommand = defineCommand<unknown, void>({
  name: "link",
  label: textLabel("link"),
  icon: "link",
  quick: true,
  undoable: false,
  textShortcuts: ["Mod+K"],
  textToolbar: {},
  selectionMenu: { group: "link" },
  enabled: (ctx, args) => linkTarget(ctx, args) !== null,
  active(ctx) {
    if (ctx.services.text.current() === null) return false;
    const target = linkTarget(ctx, undefined);
    return target !== null && linkOf(ctx, target) !== null;
  },
  execute(ctx, args) {
    if (linkTarget(ctx, args) === null) throw new Error("Nothing to link");
    // Opened anew, so that a panel already open reads the target again.
    ctx.services.panels.close(LINK_PANEL);
    ctx.services.panels.open(LINK_PANEL);
  },
});

/**
 * The link's fields: `url` makes the target a link to what the user wrote
 * (an address without a scheme gets https, an e-mail address mailto; one
 * that cannot be an http, https or mailto address is refused with a
 * notice), `stop` a link to that stop. An empty value takes the link off.
 */
const setLink = defineCommand<FieldChange, void>({
  name: "set-link",
  label: textLabel("set-link"),
  undoLabel: textLabel("set-link.step"),
  quick: true,
  internal: true,
  enabled(ctx, args) {
    if (linkTarget(ctx, undefined) === null || args === undefined) return false;
    if (args.key === "url") return typeof args.value === "string";
    if (args.key === "stop")
      return (
        args.value === "" ||
        (typeof args.value === "string" && isStopLive(ctx, args.value))
      );
    return false;
  },
  execute(ctx, args) {
    const target = linkTarget(ctx, undefined);
    if (target === null) throw new Error("Nothing to link");
    const value = args.value as string;
    let link: Link | null = null;
    if (value.trim() !== "") {
      if (args.key === "stop") link = { stop: value };
      else {
        const url = linkUrlOf(value);
        if (url === null) {
          ctx.services.notices.show(textLabel("link.bad-url"));
          return;
        }
        link = { url };
      }
    }
    if (sameLink(linkOf(ctx, target), link) && (link !== null || !hasLink(ctx, target)))
      return;
    writeLink(ctx, target, link);
  },
});

/** "Remove the link": takes the link off the selected characters or elements. */
const removeLink = defineCommand<unknown, void>({
  name: "remove-link",
  label: textLabel("remove-link"),
  undoLabel: textLabel("remove-link.step"),
  quick: true,
  enabled(ctx, args) {
    const target = linkTarget(ctx, args);
    return target !== null && hasLink(ctx, target);
  },
  execute(ctx, args) {
    const target = linkTarget(ctx, args);
    if (target === null) throw new Error("Nothing to unlink");
    writeLink(ctx, target, null);
  },
});

/** A stop that exists and is not removed. */
function isStopLive(ctx: Pick<CommandContext, "doc">, id: string): boolean {
  const { stops } = stopsAndRoutesOf(ctx.doc);
  return Object.hasOwn(stops, id) && !isRemoved(id, stops[id]!);
}

/**
 * The stops a link can go to, as the routes visit them: "3 · Name" for the
 * third step, with the route's number first ("2.3 · Name") where there is
 * more than one route. A stop no route visits is offered only while a link
 * goes there.
 */
function stopOptions(ctx: Pick<CommandContext, "doc">): SelectOption[] {
  const sr = stopsAndRoutesOf(ctx.doc);
  const routes = liveRoutes(sr);
  const out: SelectOption[] = [{ value: "", label: textLabel("link.stop.none") }];
  const seen = new Set<string>();
  routes.forEach((route, r) => {
    routeSteps(sr, route).forEach((step, i) => {
      if (seen.has(step.stop)) return;
      seen.add(step.stop);
      const name = sr.stops[step.stop]?.name ?? "";
      const place = routes.length > 1 ? `${r + 1}.${i + 1}` : `${i + 1}`;
      out.push({
        value: step.stop,
        label: textLabel("link.stop"),
        text: name.trim() === "" ? place : `${place} · ${name.trim()}`,
      });
    });
  });
  for (const id of Object.keys(sr.stops).sort())
    if (!seen.has(id) && !isRemoved(id, sr.stops[id]!))
      out.push({ value: id, label: textLabel("link.stop.unvisited"), hidden: true });
  return out;
}

const linkPanel: PanelDefinition = {
  name: "link",
  label: textLabel("link-panel"),
  quick: true,
  location: "side",
  content: {
    kind: "fields",
    fields: [
      {
        key: "url",
        label: textLabel("link.url"),
        quick: true,
        control: { kind: "text" },
        get(ctx) {
          const target = linkTarget(ctx, undefined);
          const link = target === null ? null : linkOf(ctx, target);
          return link !== null && "url" in link ? link.url : "";
        },
        command: TEXT_COMMANDS.setLink,
      },
      {
        key: "stop",
        label: textLabel("link.stop.field"),
        quick: true,
        control: {
          kind: "select",
          options: [{ value: "", label: textLabel("link.stop.none") }],
        },
        options: stopOptions,
        get(ctx) {
          const target = linkTarget(ctx, undefined);
          const link = target === null ? null : linkOf(ctx, target);
          return link !== null && "stop" in link ? link.stop : "";
        },
        command: TEXT_COMMANDS.setLink,
      },
    ],
    actions: [TEXT_COMMANDS.removeLink],
  },
};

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
  // A size is the edited text's characters' (`sizeTarget`), never a whole box's.
  if (key === "fontSize") return undefined;
  if (key === "style") {
    if (!isChoosableStyle(documentSettings(ctx), value)) return undefined;
  } else if (!isLookKey(key) || !isLookValue(key, value)) return undefined;
  if (!allEditableText(ctx, change.ids)) return undefined;
  const out = new Map<ElementId, Record<string, Json>>();
  for (const id of change.ids) {
    if (key === "style") {
      // Also where the box has its style, but paragraphs name others: the
      // whole box takes the style (`setStyle` clears theirs).
      const text = sharedText(ctx, id);
      const named =
        text !== null && [...paragraphStylesOf(text).values()].some((s) => s !== null);
      if (modelOf(ctx, id).style !== value || named) out.set(id, { style: value });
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
 * Where a size chosen for the text being edited goes
 * (docs/adr/0070-character-sizes.md): the selected characters, each of
 * which gets exactly that size (its factor worked out from its own
 * paragraph's size); or, with only a caret, what is typed next there. Only
 * while that text is edited and the field is for it alone; undefined
 * otherwise, and where the size is not one a character can have there.
 */
type SizeTarget =
  | {
      readonly kind: "chars";
      readonly id: ElementId;
      readonly text: Y.Text;
      /** The ranges to format, each with its factor (null: the paragraph's size). */
      readonly ranges: readonly {
        readonly index: number;
        readonly length: number;
        readonly factor: number | null;
      }[];
      /** Whether every selected character has the size already. */
      readonly done: boolean;
    }
  | {
      readonly kind: "caret";
      readonly factor: number | null;
      /** Whether what is typed there would get the size already. */
      readonly done: boolean;
    };

function sizeTarget(ctx: CommandContext, change: FieldChange): SizeTarget | undefined {
  if (change.key !== "fontSize" || change.ids.length !== 1) return undefined;
  if (!isLookValue("fontSize", change.value)) return undefined;
  const size = change.value as number;
  const state = ctx.services.text.current();
  if (state === null || state.id !== change.ids[0]) return undefined;
  if (state.part !== undefined || state.key !== "text") return undefined;
  if (!allEditableText(ctx, change.ids)) return undefined;
  const text = sharedText(ctx, state.id, state.key);
  if (text === null) return undefined;
  const model = modelOf(ctx, state.id);
  if (state.length > 0) {
    const sizes = selectedSizes(model, state.index, state.length);
    if (sizes.length === 0) return undefined;
    const plain = text.toString();
    const ranges: { index: number; length: number; factor: number | null }[] = [];
    for (const p of paragraphsIn(plain, state.index, state.length)) {
      const from = Math.max(p.start, state.index);
      const to = Math.min(p.end, state.index + state.length);
      if (to <= from) continue;
      const factor = factorFor(size, paragraphSizeAt(model, from));
      if (factor === undefined) return undefined;
      ranges.push({ index: from, length: to - from, factor });
    }
    return {
      kind: "chars",
      id: state.id,
      text,
      ranges,
      done: sizes.every((s) => sameSize(s, size)),
    };
  }
  const factor = factorFor(size, paragraphSizeAt(model, state.index));
  if (factor === undefined) return undefined;
  return { kind: "caret", factor, done: sameSize(editedSize(model, state), size) };
}

/**
 * Where a style chosen for the text being edited goes: the paragraphs the
 * selection touches (docs/adr/0057), when the field is for that text alone
 * and they are not all of its paragraphs. Null: the whole box (also for a
 * text of one paragraph, which so keeps one style, as before).
 */
function paragraphTarget(ctx: CommandContext, change: FieldChange): Target | null {
  if (change.key !== "style" || change.ids.length !== 1) return null;
  const state = ctx.services.text.current();
  if (state === null || state.id !== change.ids[0]) return null;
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
  const all = paragraphRanges(text.toString()).filter(
    (p) => p.terminated || p.end > p.start,
  );
  return paragraphsOf(target).length >= all.length ? null : target;
}

/**
 * What the paragraphs of a target name for a style: null for the box's own
 * (a paragraph names no style that is the box's).
 */
function paragraphWant(ctx: CommandContext, t: Target, style: StyleId): string | null {
  return modelOf(ctx, t.id).style === style ? null : style;
}

/** Whether a target's paragraphs already have the style. */
function paragraphsHave(t: Target, want: string | null): boolean {
  const named = paragraphStylesOf(t.text);
  return paragraphsOf(t).every((p) =>
    p.terminated ? (named.get(p.end) ?? null) === want : want === null,
  );
}

/**
 * The style the caret's paragraph is drawn with in the text being edited:
 * the one it names where the document has it, or the box's.
 */
function editedParagraphStyle(model: TextModel, state: TextEditingState): string {
  const plain = plainText(model);
  const [first] = paragraphsIn(plain, state.index, state.length);
  if (first === undefined || !first.terminated) return model.style;
  const named = namedAt(model, first.end);
  return named !== null && Object.hasOwn(model.paragraphStyles, named)
    ? named
    : model.style;
}

/** The characters of a model's text, embeds as one character each. */
function plainText(model: TextModel): string {
  let out = "";
  for (const op of model.text.delta)
    out += typeof op.insert === "string" ? op.insert : "\ufffc";
  return out;
}

/** The style the "\n" at `index` of a model's text names, or null. */
function namedAt(model: TextModel, index: number): string | null {
  let at = 0;
  for (const op of model.text.delta) {
    const n = typeof op.insert === "string" ? op.insert.length : 1;
    if (index < at + n) {
      const style = (op.attributes as { style?: unknown } | undefined)?.style;
      return typeof style === "string" ? style : null;
    }
    at += n;
  }
  return null;
}

/**
 * The fields' command: the style of the given boxes, or a key of their look
 * set over the style (font, size, bold, italic, colour, alignment). A colour
 * chosen while characters of the text being edited are selected is theirs
 * alone; a style chosen while a text is edited is its paragraphs'
 * (docs/adr/0057), and one chosen for whole boxes is all of theirs. A change
 * that changes nothing is not offered.
 */
const setStyle = defineCommand<unknown, void>({
  name: "set-style",
  label: textLabel("set-style"),
  undoLabel: textLabel("set-style.step"),
  quick: true,
  enabled(ctx, args) {
    const change = readFieldChange(args);
    if (change === undefined) return false;
    if (change.key === "fontSize") {
      const target = sizeTarget(ctx, change);
      return target !== undefined && !target.done;
    }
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
    const paragraphs = paragraphTarget(ctx, change);
    if (paragraphs !== null)
      return (
        allEditableText(ctx, change.ids) &&
        isChoosableStyle(documentSettings(ctx), change.value) &&
        !paragraphsHave(paragraphs, paragraphWant(ctx, paragraphs, change.value))
      );
    const writes = fieldWrites(ctx, change);
    return writes !== undefined && writes.size > 0;
  },
  execute(ctx, args) {
    const change = readFieldChange(args)!;
    if (change.key === "fontSize") {
      const target = sizeTarget(ctx, change)!;
      if (target.kind === "caret") {
        // Nothing is written now: the characters typed next carry it, in
        // the typing's undo step (docs/adr/0070-character-sizes.md).
        ctx.services.text.pend({ size: target.factor });
        return;
      }
      edit(ctx.doc, () => {
        for (const r of target.ranges)
          formatChars(target.text, r.index, r.length, { size: r.factor });
        // The lines and the height follow the new sizes, in this step.
        fitHeights(ctx, [target.id]);
      });
      return;
    }
    const paragraphs = paragraphTarget(ctx, change);
    if (paragraphs !== null) {
      const want = paragraphWant(ctx, paragraphs, change.value as StyleId);
      edit(ctx.doc, () => {
        setParagraphStyles(paragraphs.text, paragraphsOf(paragraphs), want);
        fitHeights(ctx, [paragraphs.id]);
      });
      return;
    }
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
      for (const [id, data] of writes) {
        updateElementData(ctx, id, data);
        // The whole box takes the style: its paragraphs name none.
        const text = change.key === "style" ? sharedText(ctx, id) : null;
        if (text !== null)
          setParagraphStyles(text, paragraphRanges(text.toString()), null);
      }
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
            size: null,
          });
      }
      fitHeights(ctx, ids);
    });
  },
});

/** The one style of the given text boxes, or null when they have several or none. */
function oneStyle(ctx: CommandContext, args: unknown, paragraph = false): StyleId | null {
  const ids = idsOf(args);
  if (!allEditableText(ctx, ids)) return null;
  // The text being edited: the style of the caret's paragraph (docs/adr/0057).
  const state = ctx.services.text.current();
  if (
    paragraph &&
    ids.length === 1 &&
    state !== null &&
    state.id === ids[0] &&
    state.key === "text"
  ) {
    const model = modelOf(ctx, state.id);
    return styleIdOf(
      { style: editedParagraphStyle(model, state) },
      documentSettings(ctx),
    );
  }
  const styles = new Set(ids.map((id) => modelOf(ctx, id).styleId));
  return styles.size === 1 ? [...styles][0]! : null;
}

/**
 * "Change the style …": opens the styles' panel on the boxes' style, in
 * which each key of the style is a field. Not an undo step: it changes
 * nothing itself.
 */
const editStyle = defineCommand<{ readonly ids: readonly ElementId[] }, void>({
  name: "edit-style",
  label: textLabel("edit-style"),
  quick: true,
  undoable: false,
  enabled: (ctx, args) => oneStyle(ctx, args, true) !== null,
  execute(ctx, args) {
    const style = oneStyle(ctx, args, true);
    if (style === null) throw new Error("Not text boxes of one style");
    chooseStyle(ctx, style);
    // Opened anew, so that a panel already open shows this style.
    ctx.services.panels.close(STYLES_PANEL);
    ctx.services.panels.open(STYLES_PANEL);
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

/**
 * A change of a key of a style, checked: from the styles' panel, a field's
 * `{ key: "<key>", value }` for the style the panel changes; or `{ key:
 * "<style>.<key>", value }` for a style given by its id.
 */
function readStyleChange(
  ctx: CommandContext,
  args: unknown,
): { style: StyleId; key: LookKey; value: Json } | undefined {
  const change = readFieldChange(args);
  if (change === undefined) return undefined;
  const dot = change.key.lastIndexOf(".");
  const style = dot < 0 ? chosenStyle(ctx) : change.key.slice(0, dot);
  const key = change.key.slice(dot + 1);
  if (!isChoosableStyle(documentSettings(ctx), style) || !isLookKey(key))
    return undefined;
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
    const change = readStyleChange(ctx, args);
    if (change === undefined) return false;
    return !sameLookValue(
      change.key,
      documentStyle(ctx, change.style)[change.key],
      change.value,
    );
  },
  execute(ctx, args) {
    const change = readStyleChange(ctx, args);
    if (change === undefined) throw new Error("Not a change of a style");
    edit(ctx.doc, () => {
      setSetting(ctx.doc, styleSetting(change.style, change.key), change.value);
      if (changesLines(change.key)) fitHeights(ctx, textsOf(ctx, change.style));
    });
  },
});

/**
 * The style the styles' panel changes: its field "Style". Not an undo step,
 * and nothing in the document: the panel shows that style's keys.
 */
const chooseStyleCommand = defineCommand<FieldChange, void>({
  name: "choose-style",
  label: textLabel("choose-style"),
  quick: true,
  undoable: false,
  enabled(ctx, args) {
    const change = readFieldChange(args);
    return change !== undefined && isChoosableStyle(documentSettings(ctx), change.value);
  },
  execute(ctx, args) {
    chooseStyle(ctx, readFieldChange(args)!.value as StyleId);
  },
});

/** A name for a style as it is written: trimmed. Null for one that cannot be a name. */
function styleNameOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return isStyleTitle(name) ? name : null;
}

/**
 * Renames the style the styles' panel changes. A built-in style given no
 * name, or its own, takes the program's name again (in the user's
 * language); a style the user added must have one. One undo step.
 */
const renameStyle = defineCommand<FieldChange, void>({
  name: "rename-style",
  label: textLabel("rename-style"),
  undoLabel: textLabel("rename-style.step"),
  enabled(ctx, args) {
    const change = readFieldChange(args);
    if (change === undefined || typeof change.value !== "string") return false;
    const style = chosenStyle(ctx);
    const name = renamed(ctx, style, change.value);
    if (name === undefined) return false;
    const now = documentSettings(ctx)(styleSetting(style, "name"));
    return (now ?? null) !== name;
  },
  execute(ctx, args) {
    const style = chosenStyle(ctx);
    const name = renamed(ctx, style, readFieldChange(args)!.value as string);
    setSetting(ctx.doc, styleSetting(style, "name"), name!);
  },
});

/** The name a rename writes (null: the program's), or undefined where it is refused. */
function renamed(
  ctx: CommandContext,
  style: StyleId,
  value: string,
): string | null | undefined {
  const name = styleNameOf(value);
  if (isBuiltInStyle(style)) {
    if (value.trim() === "") return null;
    if (name === null) return undefined;
    return name === ctx.services.language.t(textLabel(`style.${style}`)) ? null : name;
  }
  return name ?? undefined;
}

/** The next free place at the end of the list of styles. */
function nextOrder(ctx: CommandContext): number {
  const settings = documentSettings(ctx);
  let order = 0;
  for (const id of documentStyles(ctx)) {
    if (isBuiltInStyle(id)) continue;
    const value = settings(styleSetting(id, "order"));
    if (typeof value === "number" && Number.isFinite(value))
      order = Math.max(order, Math.floor(value) + 1);
  }
  return order;
}

/** A name not taken by another style of the document: `base`, or with a number. */
function freeName(ctx: CommandContext, base: string): string {
  const taken = new Set(documentStyles(ctx).map((id) => styleShownName(ctx, id)));
  const fits = (name: string): string => name.slice(0, MAX_STYLE_NAME);
  if (!taken.has(base)) return fits(base);
  for (let n = 2; ; n++) {
    const name = fits(`${base} ${n}`);
    if (!taken.has(name)) return name;
  }
}

/** Adds a style with a look and a name, at the end of the list, and makes it the chosen one. */
function addStyle(ctx: CommandContext, look: TextLook, name: string): StyleId {
  const id = newStyleId(documentSettings(ctx));
  const order = nextOrder(ctx);
  edit(ctx.doc, () => {
    setSetting(ctx.doc, styleSetting(id, "name"), name);
    setSetting(ctx.doc, styleSetting(id, "order"), order);
    for (const key of LOOK_KEYS)
      setSetting(ctx.doc, styleSetting(id, key), look[key] as Json);
  });
  chooseStyle(ctx, id);
  return id;
}

/**
 * "New style": a style that looks as body text does now, named "New style"
 * (with a number where that is taken). The styles' panel changes it next.
 * One undo step; no text changes.
 */
const newStyle = defineCommand<unknown, StyleId>({
  name: "new-style",
  label: textLabel("new-style"),
  undoLabel: textLabel("new-style.step"),
  execute: (ctx) =>
    addStyle(
      ctx,
      documentStyle(ctx, "body"),
      freeName(ctx, ctx.services.language.t(textLabel("new-style.name"))),
    ),
});

/**
 * "Duplicate": a copy of the style the styles' panel changes, with its look
 * and its name and "(copy)". One undo step; no text changes.
 */
const duplicateStyle = defineCommand<unknown, StyleId>({
  name: "duplicate-style",
  label: textLabel("duplicate-style"),
  undoLabel: textLabel("duplicate-style.step"),
  execute(ctx) {
    const style = chosenStyle(ctx);
    return addStyle(
      ctx,
      documentStyle(ctx, style),
      freeName(
        ctx,
        ctx.services.language.t(textLabel("duplicate-style.name"), {
          name: styleShownName(ctx, style),
        }),
      ),
    );
  },
});

/**
 * "Remove": the style the styles' panel changes, where the user added it,
 * is no longer offered. It keeps its look, so the texts that use it look as
 * before (and can be given another style). One undo step.
 */
const removeStyle = defineCommand<unknown, void>({
  name: "remove-style",
  label: textLabel("remove-style"),
  undoLabel: textLabel("remove-style.step"),
  enabled(ctx) {
    const style = chosenStyle(ctx);
    return !isBuiltInStyle(style) && !styleRemoved(documentSettings(ctx), style);
  },
  execute(ctx) {
    setSetting(ctx.doc, styleSetting(chosenStyle(ctx), "removed"), true);
  },
});

/**
 * The panel of the text styles: the style it changes, its name (advanced
 * mode), and its keys, read from the document; buttons that add, duplicate
 * and remove styles (advanced mode).
 */
const stylesPanel: PanelDefinition = {
  name: "styles",
  label: textLabel("styles-panel"),
  quick: true,
  location: "side",
  content: {
    kind: "fields",
    fields: [
      {
        key: "style",
        label: textLabel("style"),
        quick: true,
        control: {
          kind: "select",
          options: STYLES.map((value) => ({ value, label: textLabel(`style.${value}`) })),
        },
        options: (ctx) => {
          const settings = documentSettings(ctx);
          return styleOptions(ctx).filter(
            (o) => !styleRemoved(settings, o.value as string),
          );
        },
        get: (ctx) => chosenStyle(ctx),
        command: TEXT_COMMANDS.chooseStyle,
      },
      {
        key: "name",
        label: textLabel("style-name"),
        control: { kind: "text" },
        get: (ctx) => styleShownName(ctx, chosenStyle(ctx)),
        command: TEXT_COMMANDS.renameStyle,
      },
      ...FIELD_ORDER.map((key): FieldDefinition<CommandContext> => ({
        key,
        label: LOOK_LABELS[key],
        quick: true,
        control: LOOK_CONTROLS[key],
        ...(key === "fontFamily" ? { options: fontOptions } : {}),
        get: (ctx) => documentStyle(ctx, chosenStyle(ctx))[key],
        command: TEXT_COMMANDS.changeStyle,
      })),
    ],
    actions: [
      TEXT_COMMANDS.newStyle,
      TEXT_COMMANDS.duplicateStyle,
      TEXT_COMMANDS.removeStyle,
      TEXT_COMMANDS.addFontFile,
    ],
  },
};

// ---------------------------------------------------------------------------
// The presentation's own fonts (docs/adr/0058-own-fonts.md)
// ---------------------------------------------------------------------------

/** The texts drawn in a font: their own, their style's, or a paragraph's style's. */
function textsInFont(ctx: CommandContext, id: string): ElementId[] {
  const ref = fontRef(id);
  return textsOf(ctx).filter((text) => {
    try {
      const model = modelOf(ctx, text);
      return (
        model.fontFamily === ref ||
        Object.values(model.paragraphStyles).some((look) => look.fontFamily === ref)
      );
    } catch {
      return false;
    }
  });
}

/**
 * Adds the faces font files gave (`ImportResult.additions` of the font
 * importer): each to the font of its name, a new one where the presentation
 * has none by that name; a face the font had is replaced. The texts in a
 * font that changed are fitted to it. One undo step. Returns the fonts'
 * ids.
 */
const addFonts = defineCommand<ImportAdditionArgs, string[]>({
  name: "add-fonts",
  label: textLabel("add-fonts"),
  // Run by an import of font files, not offered by itself; font files
  // can be dropped in quick mode too.
  internal: true,
  quick: true,
  undoLabel: textLabel("add-fonts.step"),
  enabled: (_ctx, args) =>
    Array.isArray(args?.items) && args.items.some((i) => readFontAddition(i) !== null),
  execute(ctx, args) {
    const items = (args?.items ?? []).map(readFontAddition).filter((i) => i !== null);
    const ids: string[] = [];
    edit(ctx.doc, () => {
      for (const item of items) {
        const id = fontNamed(ctx, item.name)?.id ?? newFontId(documentSettings(ctx));
        addAsset(ctx.doc, item.asset, item.info);
        setSetting(ctx.doc, fontNameKey(id), item.name);
        setSetting(ctx.doc, fontFaceKey(id, item.face), item.asset);
        if (!ids.includes(id)) ids.push(id);
      }
      for (const id of ids) fitHeights(ctx, textsInFont(ctx, id));
    });
    return ids;
  },
});

/** "Add a font …" (advanced mode): the file picker, for font files. */
const addFontFile = defineCommand<unknown, void>({
  name: "add-font-file",
  label: textLabel("add-font-file"),
  undoable: false,
  enabled: (ctx) =>
    ctx.services.imports.chooseFiles !== undefined && !ctx.services.imports.running(),
  execute(ctx) {
    ctx.services.imports.chooseFiles?.({ accept: FONT_FILE_ACCEPT });
  },
});

/** Reads `{ font }`: one of the presentation's fonts. */
function readFontArgs(ctx: CommandContext, args: unknown): string | undefined {
  const id = (args as { font?: unknown } | undefined)?.font;
  return typeof id === "string" && readDocumentFont(documentSettings(ctx), id) !== null
    ? id
    : undefined;
}

/**
 * Removes one of the presentation's fonts (`{ font }`): its settings go, so
 * its files are no longer used and are left out of a copy to share. The
 * texts in it keep naming it, are drawn in sans serif, and the editor says
 * the font is missing. One undo step.
 */
const removeFont = defineCommand<{ readonly font: string }, void>({
  name: "remove-font",
  label: textLabel("remove-font"),
  // Offered for each font in the list of the presentation's files.
  internal: true,
  quick: true,
  undoLabel: textLabel("remove-font.step"),
  enabled: (ctx, args) => readFontArgs(ctx, args) !== undefined,
  execute(ctx, args) {
    const id = readFontArgs(ctx, args);
    if (id === undefined) throw new Error("Not a font of the presentation");
    edit(ctx.doc, () => {
      setSetting(ctx.doc, fontNameKey(id), null);
      for (const face of FONT_FACES) setSetting(ctx.doc, fontFaceKey(id, face), null);
    });
  },
});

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
  if (a["style"] !== undefined && !isStyleName(a["style"])) return null;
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
  enabled(ctx, args) {
    const a = readInsert(args);
    return (
      a !== null &&
      (a.style === undefined || isChoosableStyle(documentSettings(ctx), a.style))
    );
  },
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
      chooseStyleCommand,
      renameStyle,
      newStyle,
      duplicateStyle,
      removeStyle,
      linkCommand,
      setLink,
      removeLink,
      addFonts,
      addFontFile,
      removeFont,
    ],
    importers: [fontImporter],
    tools: [textTool],
    panels: [stylesPanel, linkPanel],
  },
});
