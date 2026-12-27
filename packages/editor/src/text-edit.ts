// SPDX-License-Identifier: GPL-3.0-or-later

// In-place text editing in the editor (docs/adr/0011-text.md): binds the
// renderer's editing element (CanvasRenderer.beginTextEdit) to the shared text
// of the element being edited.
//
// - Every edit the element reports is written to the Y.Text in a transaction
//   of the binding's origin, which the document's undo manager tracks, so
//   typing joins the one undo history and a burst of typing is one step
//   (docs/adr/0005, section 3.5). A command run while typing (bold) closes the
//   step, as every command does.
// - Every change of the Y.Text, from typing, undo, a command or another user,
//   is shown in the element again; the caret follows the change.
// - With `autoHeight`, the box's height follows the text in the same undo
//   step as the typing that changed it.
// - Keys with Ctrl, Cmd or Alt run undo and redo, and the shortcuts of the
//   edited type's own extension (bold, lists); everything else is the
//   element's (Ctrl+A selects the text, Ctrl+C copies it). Escape ends the
//   editing.
// - A text box left empty is removed: taken back as if never made when it
//   was made by the press that started editing and nothing was typed, else
//   deleted. Text reached through a path (a table's cell) is never removed, nor
//   an element that is something without its text (`optional`).
// - Since 1.26, an element may have more than one text (`part`): Tab and the
//   arrow keys at the edge of the text go to another, as the type says
//   (`textMove`), after a command where it asks for one (a new row).

import type { ElementId, Json, LiveResolver } from "@galatsa/core";
import {
  dataMap,
  edit,
  resizeElement,
  type DocumentUndoManager,
} from "@galatsa/core/ydoc";
import {
  documentSettings,
  type CommandOutcome,
  type EditorHost,
  type EditorServices,
  type TextEditTarget,
  type TextMove,
  type PastedContent,
  type TextMoveResult,
} from "@galatsa/extension-api/editing";
import type { ContributionId, Shortcut } from "@galatsa/extension-api";
import { BASICS } from "@galatsa/extension-basics";
import {
  PARAGRAPH_ATTRIBUTES,
  type TextEdit,
  type TextEditKey,
  type TextEditOptions,
  type TextEditSession,
  type TextSelection,
} from "@galatsa/renderer";
import * as Y from "yjs";
import {
  matchShortcut,
  platformShortcut,
  type KeyInput,
  type Platform,
} from "./keymap.ts";
import type { EditorScene } from "./scene-source.ts";

/**
 * Zooming by key stays the canvas's while text is edited: otherwise the
 * browser would zoom the whole page on Ctrl and plus, minus or 0.
 */
const ZOOM_COMMANDS: ReadonlySet<string> = new Set([
  "editor.navigation/zoom-in",
  "editor.navigation/zoom-out",
  "editor.navigation/actual-size",
]);

/** The shell's commands that run while a text is edited: the search and saving. */
const TEXT_SHELL_COMMANDS: ReadonlySet<string> = new Set([
  "editor.shell/search",
  "editor.shell/save",
]);

/**
 * Whether a command runs while a text of an element type of `extension` is
 * edited, without ending the editing (docs/adr/0026).
 */
export function allowedWhileEditing(command: string, extension: string): boolean {
  return (
    command === BASICS.undo ||
    command === BASICS.redo ||
    ZOOM_COMMANDS.has(command) ||
    TEXT_SHELL_COMMANDS.has(command) ||
    command.startsWith(`${extension}/`)
  );
}

/** Origin of the binding's transactions; the editor's undo manager tracks it. */
export const TEXT_ORIGIN = "galatsa:text-binding";

/**
 * Origin of making the empty text of a part that has none (a table's cell
 * whose row and column two users added at once): not an undo step.
 */
export const TEXT_MAKE_ORIGIN = "galatsa:text-make";

/** Starts an editing element (the renderer's beginTextEdit, or a test's stand-in). */
export type TextSessionFactory = (
  id: ElementId,
  options: TextEditOptions,
) => TextEditSession;

type Attributes = Record<string, unknown>;

interface Op {
  readonly insert: unknown;
  readonly attributes?: Attributes;
}

/** The attributes of each character of a Y.Text. */
function attributesAt(ytext: Y.Text): {
  text: string;
  attrs: (Attributes | undefined)[];
} {
  let text = "";
  const attrs: (Attributes | undefined)[] = [];
  for (const op of ytext.toDelta() as Op[]) {
    const s = typeof op.insert === "string" ? op.insert : "￼";
    text += s;
    for (let i = 0; i < s.length; i++) attrs.push(op.attributes);
  }
  return { text, attrs };
}

function charAttributes(attrs: Attributes | undefined): Attributes {
  const out: Attributes = {};
  for (const [key, value] of Object.entries(attrs ?? {}))
    if (!PARAGRAPH_ATTRIBUTES.includes(key)) out[key] = value;
  return out;
}

function paragraphAttributes(attrs: Attributes | undefined): Attributes {
  const out: Attributes = {};
  for (const key of PARAGRAPH_ATTRIBUTES)
    if (attrs?.[key] !== undefined) out[key] = attrs[key];
  return out;
}

/**
 * Writes one edit of the editing element to the shared text and returns
 * where the caret goes. Inserted characters take the formatting of the
 * character before them in their paragraph (of the one after them at its
 * start); an inserted "\n" splits a paragraph and gives both halves its list.
 * Two edits read as list editing: Enter in an empty list item ends the list,
 * and deleting the "\n" before a list item takes the item out of the list
 * instead of joining it to the paragraph before. Runs inside a transaction
 * of the caller's.
 */
export function applyTextEdit(
  ytext: Y.Text,
  change: TextEdit,
  /**
   * Character attributes the inserted characters get over those they take
   * (`TextEditingService.pend`); null in it takes one off.
   */
  pending?: Attributes,
): number {
  const { text, attrs } = attributesAt(ytext);
  const index = Math.max(0, Math.min(text.length, change.index));
  const length = Math.max(0, Math.min(text.length - index, change.length));
  const nextNl = (from: number): number => {
    const nl = text.indexOf("\n", from);
    return nl < 0 ? -1 : nl;
  };
  // Backspace at the start of a list item: out of the list instead of
  // joining it to the paragraph before. (Delete at the end of the paragraph
  // before joins them, as everywhere else.)
  if (length === 1 && change.text === "" && change.backward && text[index] === "\n") {
    const end = nextNl(index + 1);
    if (end >= 0 && attrs[end]?.["list"] != null) {
      ytext.format(end, 1, { list: null });
      return index + 1;
    }
  }
  // Enter in an empty list item: out of the list.
  if (length === 0 && change.text === "\n" && text[index] === "\n") {
    const start = text.lastIndexOf("\n", index - 1) + 1;
    if (start === index && attrs[index]?.["list"] != null) {
      ytext.format(index, 1, { list: null });
      return index;
    }
  }
  if (length > 0) ytext.delete(index, length);
  if (change.text === "") return index;
  // Formatting after the deletion: the character before, in the paragraph.
  const after = attributesAt(ytext);
  const before =
    index > 0 && after.text[index - 1] !== "\n" ? after.attrs[index - 1] : undefined;
  const next =
    after.text[index] !== undefined && after.text[index] !== "\n"
      ? after.attrs[index]
      : undefined;
  const taken = charAttributes(before ?? next);
  const chars: Attributes = { ...taken };
  for (const [key, value] of Object.entries(charAttributes(pending))) {
    if (value === null) delete chars[key];
    else chars[key] = value;
  }
  // A pending attribute taken off: written as null, so the insert does not
  // take it from the characters around it.
  const unset: Attributes = {};
  for (const [key, value] of Object.entries(pending ?? {}))
    if (value === null && !PARAGRAPH_ATTRIBUTES.includes(key)) unset[key] = null;
  const end = after.text.indexOf("\n", index);
  const paragraph = paragraphAttributes(end < 0 ? undefined : after.attrs[end]);
  let at = index;
  const parts = change.text.split("\n");
  parts.forEach((part, i) => {
    if (i > 0) {
      ytext.insert(at, "\n", { ...nullOf(chars), ...nullParagraph(), ...paragraph });
      at += 1;
    }
    if (part !== "") {
      ytext.insert(at, part, { ...nullParagraph(), ...unset, ...chars });
      at += part.length;
    }
  });
  // Enter at the very end of text without a final "\n" (made by an importer
  // or a test): that "\n" would only end the last paragraph, so add the new one.
  if (parts.length > 1 && at === ytext.length && !after.text.endsWith("\n"))
    ytext.insert(at, "\n", { ...nullOf(chars), ...nullParagraph(), ...paragraph });
  return at;
}

function nullOf(attrs: Attributes): Attributes {
  const out: Attributes = {};
  for (const key of Object.keys(attrs)) out[key] = null;
  return out;
}

function nullParagraph(): Attributes {
  const out: Attributes = {};
  for (const key of PARAGRAPH_ATTRIBUTES) out[key] = null;
  return out;
}

/** Moves a selection through a Y.Text change (a delta of retain, insert, delete). */
export function mapSelection(
  selection: TextSelection,
  delta: ReadonlyArray<{ retain?: number; insert?: unknown; delete?: number }>,
): TextSelection {
  // Positions are walked in the old text's coordinates; an insertion at a
  // position moves it, as typing at the caret moves the caret.
  const map = (pos: number): number => {
    let at = 0;
    let out = pos;
    for (const op of delta) {
      if (at > pos) break;
      if (op.retain !== undefined) at += op.retain;
      else if (op.insert !== undefined)
        out += typeof op.insert === "string" ? op.insert.length : 1;
      else if (op.delete !== undefined) {
        if (at < pos) out -= Math.min(op.delete, pos - at);
        at += op.delete;
      }
    }
    return out;
  };
  const start = map(selection.index);
  const end = map(selection.index + selection.length);
  return { index: start, length: Math.max(0, end - start) };
}

/**
 * Where a change of the characters ends: the caret after an undo or redo.
 * Null when the change only formatted (no insertion or deletion): the
 * selection then stays where it was.
 */
export function changeEnd(
  delta: ReadonlyArray<{ retain?: number; insert?: unknown; delete?: number }>,
): number | null {
  let at = 0;
  let end: number | null = null;
  for (const op of delta) {
    if (op.retain !== undefined) at += op.retain;
    else if (op.insert !== undefined) {
      at += typeof op.insert === "string" ? op.insert.length : 1;
      end = at;
    } else if (op.delete !== undefined) end = at;
  }
  return end;
}

/** The plain text without a final "\n": empty means nothing to keep. */
function isEmptyText(ytext: Y.Text): boolean {
  return ytext.toString().replace(/\n$/, "") === "";
}

/** What the controller needs from the editor. */
export interface TextEditHost {
  readonly doc: Y.Doc;
  readonly host: EditorHost;
  readonly undo: DocumentUndoManager;
  readonly scene: EditorScene;
  readonly live: LiveResolver;
  readonly platform: Platform;
  /** The keyboard map: shortcut to command or tool. */
  keymap(): ReadonlyMap<Shortcut, { readonly kind: string; readonly id: ContributionId }>;
  runFromShortcut(command: ContributionId): CommandOutcome;
  run(command: ContributionId, args?: unknown): CommandOutcome;
  /** The editor's services (a type's textPartAt measures text with them). */
  services(): EditorServices;
  /** Editing started, ended or its selection moved. */
  changed(): void;
  /** Editing of an element ended and the element is still there. */
  ended?(id: ElementId): void;
  /**
   * A right click in the text, at a point of the page (client pixels): true
   * where a menu of the program's opened (docs/adr/0057).
   */
  contextMenu?(at: { readonly x: number; readonly y: number }): boolean;
  invalidate(): void;
  /**
   * Fits the element to its text with its type's `fitSize`
   * (`fitElementSize`): the height, and the line breaking stored with the
   * text (docs/adr/0032-same-text-everywhere.md). False where the type has
   * none or nothing changed. Without it, the height follows the editing
   * element.
   */
  fit?(id: ElementId, origin: unknown): boolean;
}

/** Where a fresh text box's creation can be taken back: the undo steps around it. */
export interface FreshMark {
  /** The undo steps before the press that made it, and the last of them. */
  readonly steps: number;
  readonly top: unknown;
}

/** Where a text is: the element's text, or one of its parts. */
interface Found {
  readonly target: TextEditTarget;
  readonly extension: string;
  /** Null where a part has no text yet: `make` makes it. */
  readonly ytext: Y.Text | null;
  readonly make: (() => Y.Text | null) | null;
}

interface Active {
  readonly id: ElementId;
  /** Which of the element's texts (TextEditTarget.part), if it has several. */
  readonly part: string | undefined;
  readonly key: string;
  readonly ytext: Y.Text;
  readonly session: TextEditSession;
  readonly extension: string;
  target: TextEditTarget;
  readonly observer: (event: Y.YTextEvent, tr: Y.Transaction) => void;
  /** Undo steps when editing began, and the last of them. */
  readonly began: { readonly steps: number; readonly top: unknown };
  readonly fresh: FreshMark | null;
  /** The caret to show after the binding's own edit. */
  caret: number | null;
  /**
   * The selection, kept here and not only in the browser, which forgets it
   * when the focus goes elsewhere (a panel that formats the text).
   */
  selection: TextSelection | null;
  /**
   * Character attributes for the next characters typed at `at`
   * (`TextEditingService.pend`), while the caret stays there.
   */
  pending: { readonly at: number; readonly attributes: Attributes } | null;
}

export class TextEditController {
  readonly #host: TextEditHost;
  readonly #factory: TextSessionFactory;
  #active: Active | null = null;

  constructor(host: TextEditHost, factory: TextSessionFactory) {
    this.#host = host;
    this.#factory = factory;
    host.undo.trackedOrigins.add(TEXT_ORIGIN);
  }

  get id(): ElementId | null {
    return this.#active?.id ?? null;
  }

  get session(): TextEditSession | null {
    return this.#active?.session ?? null;
  }

  /** The text being edited and its selection (the editor's text service). */
  current(): {
    id: ElementId;
    key: string;
    part?: string;
    index: number;
    length: number;
    pending?: { readonly [attribute: string]: Json };
  } | null {
    const a = this.#active;
    if (a === null) return null;
    const sel = this.#selection(a);
    const pending = this.#pending(a);
    return {
      id: a.id,
      key: a.key,
      ...(a.part !== undefined ? { part: a.part } : {}),
      index: sel.index,
      length: sel.length,
      ...(pending !== null ? { pending: pending as { [key: string]: Json } } : {}),
    };
  }

  #selection(a: Active): TextSelection {
    return a.session.selection() ?? a.selection ?? { index: a.ytext.length, length: 0 };
  }

  /** The pending attributes, where the caret is still where they were given. */
  #pending(a: Active): Attributes | null {
    const p = a.pending;
    if (p === null) return null;
    const sel = this.#selection(a);
    if (sel.length === 0 && sel.index === p.at) return p.attributes;
    a.pending = null;
    return null;
  }

  /**
   * Gives the next characters typed at the caret these attributes, writing
   * nothing now (docs/adr/0070-character-sizes.md); null drops them.
   */
  pend(attributes: { readonly [attribute: string]: Json } | null): void {
    const a = this.#active;
    if (a === null) return;
    const sel = this.#selection(a);
    a.pending =
      attributes === null || sel.length > 0 ? null : { at: sel.index, attributes };
    this.#host.changed();
  }

  select(index: number, length: number): void {
    const a = this.#active;
    if (a === null) return;
    a.selection = { index, length };
    a.session.select(a.selection);
    this.#host.changed();
  }

  /**
   * Where editing would happen for an element (with `part`, that text of
   * it), or null if it cannot be edited in place.
   */
  targetOf(id: ElementId, part?: string): Found | null {
    const host = this.#host.host;
    const record = this.#host.scene.element(id);
    const live = this.#host.live;
    if (record === undefined || live.isGone(id) || live.isLocked(id)) return null;
    if (!host.capabilities(record).editContent) return null;
    const type = host.elementType(record.type);
    const editing = type?.editing;
    if (!type || !editing?.textEditing) return null;
    const read = host.read(record, documentSettings({ doc: this.#host.doc }));
    if (read === undefined) return null;
    const size = record.size ?? { w: 0, h: 0 };
    let target: TextEditTarget | null;
    try {
      const services = this.#host.services();
      target = editing.textEditing(
        read.model,
        { id, w: size.w, h: size.h, viewHeight: services.camera.viewport().h },
        part,
        services,
      );
    } catch {
      return null;
    }
    if (target === null) return null;
    let value: unknown;
    try {
      value = dataMap(this.#host.doc, id).get(target.key);
    } catch {
      return null;
    }
    const path = target.path ?? [];
    for (let i = 0; i < path.length; i++) {
      if (!(value instanceof Y.Map)) return null;
      const map: Y.Map<unknown> = value;
      const entry = path[i]!;
      value = map.get(entry);
      // The last map has no text there yet: it is made when editing begins.
      if (value === undefined && i === path.length - 1) {
        const doc = this.#host.doc;
        const make = (): Y.Text | null => {
          edit(
            doc,
            () => {
              if (map.get(entry) === undefined) {
                const text = new Y.Text();
                map.set(entry, text);
                text.insert(0, "\n");
              }
            },
            { origin: TEXT_MAKE_ORIGIN },
          );
          const made = map.get(entry);
          return made instanceof Y.Text ? made : null;
        };
        return { target, extension: type.extension, ytext: null, make };
      }
    }
    if (!(value instanceof Y.Text)) return null;
    return { target, extension: type.extension, ytext: value, make: null };
  }

  /** Which of an element's texts is at a point of its local box (the type's textPartAt), if it has parts. */
  partAt(id: ElementId, point: { x: number; y: number }): string | undefined {
    const host = this.#host.host;
    const record = this.#host.scene.element(id);
    if (record === undefined) return undefined;
    const editing = host.elementType(record.type)?.editing;
    if (!editing?.textPartAt) return undefined;
    const read = host.read(record, documentSettings({ doc: this.#host.doc }));
    if (read === undefined) return undefined;
    const size = record.size ?? { w: 0, h: 0 };
    try {
      return (
        editing.textPartAt(
          read.model,
          { id, w: size.w, h: size.h },
          point,
          this.#host.services(),
        ) ?? undefined
      );
    } catch {
      return undefined;
    }
  }

  /** Whether an element's text can be edited in place. */
  canEdit(id: ElementId): boolean {
    return this.targetOf(id) !== null;
  }

  /**
   * Starts editing an element's text. `caretAt` puts the caret at a point of
   * the drawing area; `fresh`, the undo steps before the press that made the
   * element, lets an empty box be taken back as if never made.
   */
  begin(
    id: ElementId,
    options: {
      caretAt?: { x: number; y: number };
      fresh?: FreshMark | null;
      /** Which of the element's texts (TextEditTarget.part). */
      part?: string;
      /** The caret at the start or the end of the text (where caretAt is not given). */
      caret?: "start" | "end";
      /** Going on from another part of the same element (Tab): it stays outlined, not selected. */
      continuing?: boolean;
    } = {},
  ): boolean {
    const found = this.targetOf(id, options.part);
    if (found === null) return false;
    if (options.continuing === true && this.#active !== null) this.#stop(this.#active);
    else this.end();
    const { target, extension } = found;
    const ytext = found.ytext ?? found.make?.() ?? null;
    if (ytext === null) return false;
    const undo = this.#host.undo;
    let active: Active | null = null;
    const session = this.#factory(id, {
      style: target.style,
      box: target.box,
      ...(target.fill === true ? { fill: true } : {}),
      ...(target.part !== undefined ? { part: target.part } : {}),
      content: { $y: "text", delta: ytext.toDelta() as Op[] as never },
      ...(options.caretAt !== undefined ? { caretAt: options.caretAt } : {}),
      ...(options.caretAt === undefined && options.caret === "start"
        ? { selection: { index: 0, length: 0 } }
        : {}),
      onMove: (move) => (active !== null ? this.#move(active, move) : false),
      onPaste: (paste) => (active !== null ? this.#paste(active, paste) : false),
      onEdit: (change) => {
        if (active !== null) this.#edit(active, change);
      },
      onKey: (key) => this.#key(key),
      onContextMenu: (at) => this.#host.contextMenu?.(at) ?? false,
      onSelection: (selection) => {
        if (active !== null && selection !== null) active.selection = selection;
        this.#host.changed();
      },
      onHistory: (kind) => {
        this.#host.runFromShortcut(kind === "undo" ? BASICS.undo : BASICS.redo);
      },
      onFormat: (kind) => {
        const command = `${extension}/${kind}`;
        if (this.#host.host.commands.get(command) !== undefined)
          this.#host.runFromShortcut(command);
      },
    });
    const observer = (event: Y.YTextEvent, tr: Y.Transaction): void => {
      if (active === null || this.#active !== active) return;
      const content = { $y: "text" as const, delta: ytext.toDelta() as never };
      let selection: TextSelection | undefined;
      const before = session.selection() ?? active.selection;
      const end = tr.origin === undo ? changeEnd(event.delta as never) : null;
      if (tr.origin === TEXT_ORIGIN && active.caret !== null) {
        selection = { index: active.caret, length: 0 };
        active.caret = null;
      } else if (end !== null) {
        selection = { index: end, length: 0 };
      } else if (before !== null) {
        selection = mapSelection(before, event.delta as never);
      }
      if (selection !== undefined) active.selection = selection;
      session.setContent(content, selection);
      this.#host.changed();
    };
    active = {
      id,
      part: target.part,
      key: target.key,
      ytext,
      session,
      extension,
      target,
      observer,
      began: {
        steps: undo.undoStack.length,
        top: undo.undoStack[undo.undoStack.length - 1],
      },
      fresh: options.fresh ?? null,
      caret: null,
      selection: null,
      pending: null,
    };
    ytext.observe(observer);
    this.#active = active;
    this.#host.changed();
    this.#host.invalidate();
    return true;
  }

  #edit(active: Active, change: TextEdit): void {
    const doc = this.#host.doc;
    if (this.#active !== active) {
      // Editing has ended (the element went away, was locked, input was
      // turned off) while the user composed: keep what was composed.
      try {
        edit(doc, () => applyTextEdit(active.ytext, change), { origin: TEXT_ORIGIN });
      } catch {
        // The text is gone from the document.
      }
      return;
    }
    // A paste or composed text is an undo step of its own (with the height
    // that follows it).
    if (change.step) this.#host.undo.stopCapturing();
    // Typed where attributes were given for it: the characters get them.
    // The edit's own place is compared, not the caret, which the browser
    // may already have moved past what was typed.
    const p = active.pending;
    const typed =
      p !== null && change.length === 0 && change.index === p.at
        ? p.attributes
        : undefined;
    active.pending = null;
    edit(
      doc,
      () => {
        active.caret = applyTextEdit(active.ytext, change, typed);
      },
      { origin: TEXT_ORIGIN },
    );
    active.caret = null;
    this.#fitHeight(active);
    if (change.step) this.#host.undo.stopCapturing();
  }

  /**
   * With autoHeight, the box's height follows the text, in the typing's undo
   * step; where the type fits itself, with the line breaking it stores.
   */
  #fitHeight(active: Active): void {
    if (!active.target.autoHeight || this.#active !== active) return;
    const fits =
      this.#host.fit !== undefined &&
      this.#host.host.elementType(this.#host.live.get(active.id)?.type ?? "")?.editing
        ?.fitSize !== undefined;
    if (fits) {
      this.#host.fit!(active.id, TEXT_ORIGIN);
      return;
    }
    const record = this.#host.scene.element(active.id);
    const size = record?.size;
    if (!size) return;
    const h = Math.max(active.session.contentHeight(), 0) + active.target.box.y;
    const extra = size.h - (active.target.box.y + active.target.box.h);
    const want = h + Math.max(0, extra);
    if (!(want > 0) || Math.abs(want - size.h) <= size.h * 1e-9) return;
    resizeElement(this.#host.doc, active.id, size.w, want, { origin: TEXT_ORIGIN });
  }

  /**
   * Tab, or an arrow key at the edge of the text: on to the part the type
   * says, after its command where it gives one (one undo step, whose value
   * is the part). False where it stays.
   */
  #move(active: Active, move: TextMove): boolean {
    if (this.#active !== active || active.part === undefined) return false;
    const host = this.#host.host;
    const record = this.#host.scene.element(active.id);
    if (record === undefined) return false;
    const editing = host.elementType(record.type)?.editing;
    if (!editing?.textMove) return false;
    const read = host.read(record, documentSettings({ doc: this.#host.doc }));
    if (read === undefined) return false;
    let result: TextMoveResult | null;
    try {
      const size = record.size ?? { w: 0, h: 0 };
      result = editing.textMove(
        read.model,
        { id: active.id, w: size.w, h: size.h },
        active.part,
        move,
      );
    } catch {
      return false;
    }
    if (result === null) return false;
    let part: string;
    if ("command" in result) {
      const outcome = this.#host.run(result.command, result.args);
      if (!outcome.ok || typeof outcome.value !== "string") return false;
      part = outcome.value;
    } else part = result.part;
    return this.begin(active.id, { part, caret: result.caret, continuing: true });
  }

  /**
   * A paste from another program into the part being edited: the command
   * the type gives (one undo step; a table's cells pasted from the cell),
   * or false for the usual paste of the plain text.
   */
  #paste(active: Active, paste: PastedContent): boolean {
    if (this.#active !== active || active.part === undefined) return false;
    const host = this.#host.host;
    const record = this.#host.scene.element(active.id);
    if (record === undefined) return false;
    const editing = host.elementType(record.type)?.editing;
    if (!editing?.partPaste) return false;
    const read = host.read(record, documentSettings({ doc: this.#host.doc }));
    if (read === undefined) return false;
    let found: { readonly command: string; readonly args: unknown } | null;
    try {
      const size = record.size ?? { w: 0, h: 0 };
      found = editing.partPaste(
        read.model,
        { id: active.id, w: size.w, h: size.h },
        active.part,
        paste,
        false,
      );
    } catch {
      return false;
    }
    if (found === null) return false;
    // The cell's text changes under the editing: it follows, as from another user.
    return this.#host.run(found.command, found.args).ok;
  }

  /**
   * The command a key runs while a text is edited, by the `textShortcuts`
   * of the commands of the edited type's extension (docs/adr/0057): these
   * come before every other binding of the key. Null when no text is
   * edited or none has the key.
   */
  textCommand(key: KeyInput): ContributionId | null {
    const active = this.#active;
    if (active === null) return null;
    const mode = this.#host.services().mode.get();
    const map = new Map<Shortcut, ContributionId>();
    for (const command of this.#host.host.commands.list(mode)) {
      if (!command.id.startsWith(`${active.extension}/`)) continue;
      for (const raw of command.definition.textShortcuts ?? []) {
        const shortcut = platformShortcut(raw, this.#host.platform);
        if (shortcut !== undefined && !map.has(shortcut)) map.set(shortcut, command.id);
      }
    }
    return map.size === 0
      ? null
      : (matchShortcut(key, this.#host.platform, map)?.value ?? null);
  }

  /** A key with a modifier, or Escape, from the editing element. */
  #key(key: TextEditKey): boolean {
    const active = this.#active;
    if (active === null) return false;
    if (key.key === "Escape" && !key.ctrlKey && !key.metaKey && !key.altKey) {
      this.end();
      return true;
    }
    const own = this.textCommand(key);
    if (own !== null) {
      this.#host.runFromShortcut(own);
      return true;
    }
    const match = matchShortcut(key, this.#host.platform, this.#host.keymap());
    if (match === undefined || match.value.kind !== "command") return false;
    const command = match.value.id;
    if (!this.allows(command)) {
      // Bold, italic and underline of another extension's text (the text
      // boxes' shortcuts, in a table's cell): the edited type's own, as when the
      // browser asks for them (onFormat). Not every browser asks.
      const name = command.slice(command.indexOf("/") + 1);
      const own = `${active.extension}/${name}`;
      if (
        (name === "bold" || name === "italic" || name === "underline") &&
        this.#host.host.commands.get(own) !== undefined
      ) {
        this.#host.runFromShortcut(own);
        return true;
      }
      return false;
    }
    this.#host.runFromShortcut(command);
    return true;
  }

  /**
   * Whether a command runs while a text is edited, without ending the
   * editing: undo and redo, zoom, the text's own commands (bold, lists),
   * and the shell's command search and saving (docs/adr/0026). The command
   * search offers only these then. False when no text is edited.
   */
  allows(command: string): boolean {
    const active = this.#active;
    return active !== null && allowedWhileEditing(command, active.extension);
  }

  /** Gives the text being edited the keyboard back, with its selection. */
  focus(): void {
    const active = this.#active;
    if (active === null) return;
    active.session.element.focus({ preventScroll: true });
    if (active.selection !== null) active.session.select(active.selection);
  }

  /** How much the camera showed when the text's style and place were last asked for. */
  #viewHeight = 0;

  /**
   * Before a frame is drawn: where the camera shows more or less than it did, a
   * text that keeps its size on the screen (`ElementBox.viewHeight`) has another
   * size on the canvas.
   */
  follow(): void {
    const active = this.#active;
    if (active === null) return;
    const { h } = this.#host.services().camera.viewport();
    if (h === this.#viewHeight) return;
    this.#viewHeight = h;
    this.documentChanged([active.id]);
  }

  /** The document changed: follow the element's style and box; end if it went away. */
  documentChanged(ids: ReadonlySet<ElementId> | readonly ElementId[]): void {
    const active = this.#active;
    if (active === null) return;
    const has = Array.isArray(ids)
      ? ids.includes(active.id)
      : (ids as ReadonlySet<ElementId>).has(active.id);
    if (!has) return;
    const found = this.targetOf(active.id, active.part);
    if (found === null || found.ytext !== active.ytext) {
      this.#stop(active);
      return;
    }
    const { target } = found;
    const same =
      JSON.stringify(target.style) === JSON.stringify(active.target.style) &&
      JSON.stringify(target.box) === JSON.stringify(active.target.box);
    active.target = target;
    if (!same) active.session.setTarget(target.style, target.box);
  }

  /** Ends editing. A text box left empty is removed (see the top of this file). */
  end(): void {
    const active = this.#active;
    if (active === null) return;
    this.#stop(active);
    if (this.#host.scene.element(active.id) === undefined) return;
    if (this.#host.live.isGone(active.id)) return;
    // Text in a part (a table's cell) is never removed: the element is more than
    // it, as one is that says so (a place on a map).
    const { path, optional } = active.target;
    if (path !== undefined || optional === true || !isEmptyText(active.ytext)) {
      this.#host.ended?.(active.id);
      return;
    }
    const undo = this.#host.undo;
    const fresh = active.fresh;
    const untouched =
      undo.undoStack.length === active.began.steps &&
      undo.undoStack[undo.undoStack.length - 1] === active.began.top;
    if (fresh !== null && untouched && undo.undoStack[fresh.steps - 1] === fresh.top) {
      let taken = 0;
      while (undo.undoStack.length > fresh.steps) {
        const length = undo.undoStack.length;
        undo.undo();
        if (undo.undoStack.length >= length) break;
        taken++;
      }
      undo.redoStack.splice(Math.max(0, undo.redoStack.length - taken), taken);
      return;
    }
    this.#host.run(BASICS.delete, { ids: [active.id] });
  }

  #stop(active: Active): void {
    if (this.#active !== active) return;
    this.#active = null;
    active.ytext.unobserve(active.observer);
    active.session.end();
    this.#host.changed();
    this.#host.invalidate();
  }
}
