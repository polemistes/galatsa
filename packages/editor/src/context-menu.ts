// SPDX-License-Identifier: GPL-3.0-or-later

// The canvas's context menu (a right click): the selection's actions with the
// mouse until the editor shell has toolbars (docs/adr/0008-selection.md).
// On empty canvas (outside the box of the selection), the canvas's own menu
// instead (docs/adr/0019): insert a text or an image there, paste, a new
// frame there, and what extensions offer on empty canvas (`canvas` on their
// commands), with select all.
// Cut, copy and paste, duplicate and delete, the stacking order, group and
// ungroup, frames (docs/adr/0014-stacking-and-frames.md), lock and unlock,
// select all: the basics' commands, shown when the mode offers them
// and greyed out when they would be refused. A right click on an element that
// is not selected selects it first, a locked one too, so that it can be
// unlocked: clicks with the selection tool pass over locked elements.
//
// The menu's state is a store here; the interface draws it, and the page
// supplies the clipboard actions, which need the browser (dom.ts).

import { FRAME_TYPE, type ElementId, type Point, type Rect } from "@galatsa/core";
import type { ContributionId, Label } from "@galatsa/extension-api";
import { isBackground, type CanvasPlace } from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import {
  CLICK_FRAME,
  insideBox,
  labelAt,
  selectionBox,
  shownFrames,
} from "@galatsa/extension-select";
import type { Editor } from "./editor.ts";
import { RENAME_FRAME } from "./rename-target.ts";
import { changeField } from "./ui/properties.ts";
import { pressTextButton, textToolbarContent } from "./ui/text-toolbar.ts";
import { selectableFor } from "./services.ts";

/** How far from an element a right click still hits it, in CSS pixels. */
const PICK = 4;

export interface MenuEntry {
  /** Stable key: the command id, or the editor's own action. */
  readonly key: string;
  readonly label: Label;
  readonly enabled: boolean;
  /** Entries of one group stand together; groups are separated. */
  readonly group: number;
  /**
   * For a command that switches something on and off (`active`): whether it
   * is on now, shown with a check mark, as the toolbar over the selection
   * shows it pressed. Absent for the others.
   */
  readonly checked?: boolean;
  /**
   * Text that is shown as it is in place of `label`: what the user wrote (a text
   * style's name), or what names something in the document.
   */
  readonly text?: string;
  run(): void;
}

export interface MenuState {
  /** Where the menu opens, in CSS pixels of the canvas. */
  readonly x: number;
  readonly y: number;
  readonly entries: readonly MenuEntry[];
  /** The menu of a text being edited: the text takes the keys back when it closes. */
  readonly text?: boolean;
}

/** The menu: open or closed, and what it offers. Listeners hear every change. */
export class ContextMenu {
  #state: MenuState | null = null;
  readonly #listeners = new Set<() => void>();

  get state(): MenuState | null {
    return this.#state;
  }

  open(x: number, y: number, entries: readonly MenuEntry[], text = false): void {
    this.#state = text ? { x, y, entries, text } : { x, y, entries };
    this.#emit();
  }

  close(): void {
    if (this.#state === null) return;
    this.#state = null;
    this.#emit();
  }

  /** Closes the menu and runs the entry, if it is enabled. */
  choose(entry: MenuEntry): void {
    if (!entry.enabled) return;
    this.close();
    entry.run();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (error) {
        console.error(error);
      }
    }
  }
}

/** The clipboard actions, as the page performs them (through the browser's clipboard). */
export interface MenuClipboard {
  copy(): void;
  cut(): void;
  /** Pastes; at a point on screen when one is given (the menu of empty canvas). */
  paste(at?: Point): void;
  /**
   * Picks files to import ("Insert a file"), placed at a point on screen
   * when one is given; absent where files cannot be imported.
   */
  chooseFiles?(at?: Point): void;
}

/**
 * The commands the context menu of a selection offers itself, besides what
 * extensions add (`selectionMenu`): run with the selection, as a shortcut
 * runs them. The command search offers them too (docs/adr/0026).
 */
export const MENU_COMMANDS: readonly ContributionId[] = [
  BASICS.copy,
  BASICS.paste,
  BASICS.duplicate,
  BASICS.delete,
  BASICS.bringToFront,
  BASICS.bringForward,
  BASICS.sendBackward,
  BASICS.sendToBack,
  BASICS.group,
  BASICS.ungroup,
  BASICS.frame,
  BASICS.removeFrame,
  BASICS.moveIntoFrame,
  BASICS.moveOutOfFrame,
  RENAME_FRAME,
  BASICS.lock,
  BASICS.unlock,
  BASICS.selectAll,
];

/** The entries for the current selection. */
export function menuEntries(editor: Editor, clipboard: MenuClipboard): MenuEntry[] {
  const selection = editor.selection;
  const args = selection.length > 0 ? { ids: [...selection] } : undefined;
  const env = editor.environment();
  const offered = (id: ContributionId): boolean =>
    editor.host.commands.get(id) !== undefined && editor.host.commands.isVisible(id, env);
  const label = (id: ContributionId): Label =>
    editor.host.commands.get(id)!.definition.label;
  const out: MenuEntry[] = [];
  const command = (id: ContributionId, group: number): void => {
    if (!offered(id)) return;
    out.push({
      key: id,
      label: label(id),
      enabled: editor.isEnabled(id, id === BASICS.selectAll ? undefined : args),
      group,
      run: () => {
        editor.runFromShortcut(id);
      },
    });
  };
  const canCopy = offered(BASICS.copy) && editor.isEnabled(BASICS.copy, args);
  if (offered(BASICS.copy)) {
    out.push({
      key: "cut",
      label: "editor:menu.cut",
      enabled: canCopy && offered(BASICS.delete) && editor.isEnabled(BASICS.delete, args),
      group: 0,
      run: () => clipboard.cut(),
    });
    out.push({
      key: BASICS.copy,
      label: label(BASICS.copy),
      enabled: canCopy,
      group: 0,
      run: () => clipboard.copy(),
    });
  }
  if (offered(BASICS.paste)) {
    // Whether the clipboard holds something to paste is not known without
    // reading it, which the browser may ask the user about.
    out.push({
      key: BASICS.paste,
      label: label(BASICS.paste),
      enabled: !editor.host.commands.gestureActive(env),
      group: 0,
      run: () => clipboard.paste(),
    });
  }
  if (clipboard.chooseFiles !== undefined) {
    const choose = clipboard.chooseFiles;
    out.push({
      key: "import",
      label: "editor:import.choose",
      enabled: !editor.host.commands.gestureActive(env) && !editor.importing,
      group: 0,
      run: () => choose(),
    });
  }
  command(BASICS.duplicate, 1);
  command(BASICS.delete, 1);
  command(BASICS.bringToFront, 2);
  command(BASICS.bringForward, 2);
  command(BASICS.sendBackward, 2);
  command(BASICS.sendToBack, 2);
  command(BASICS.group, 3);
  command(BASICS.ungroup, 3);
  // Frames (docs/adr/0014): around the selection, removed keeping their
  // contents, into and out of frames, and the name.
  command(BASICS.frame, 4);
  command(BASICS.removeFrame, 4);
  command(BASICS.moveIntoFrame, 4);
  command(BASICS.moveOutOfFrame, 4);
  command(RENAME_FRAME, 4);
  command(BASICS.lock, 5);
  command(BASICS.unlock, 5);
  // What extensions offer for the selection (`selectionMenu`): use an image as
  // a background, add to the path, zoom here; by group,
  // shown when it would be accepted for the selection.
  const groups: string[] = [];
  const entries = editor.host.commands
    .list(editor.mode)
    .filter((entry) => entry.definition.selectionMenu !== undefined);
  for (const entry of entries) {
    const group = entry.definition.selectionMenu!.group ?? entry.id;
    if (!groups.includes(group)) groups.push(group);
  }
  for (const entry of entries) {
    const menu = entry.definition.selectionMenu!;
    if (args === undefined || !editor.host.commands.isVisible(entry.id, env)) continue;
    if (!editor.isEnabled(entry.id, args)) continue;
    const text = menu.text?.(editor.host.commands.context(env, entry.extension));
    out.push({
      key: entry.id,
      label: menu.label ?? entry.definition.label,
      ...(text === undefined ? {} : { text }),
      enabled: true,
      group: 6 + groups.indexOf(menu.group ?? entry.id),
      ...(entry.definition.active !== undefined
        ? { checked: editor.host.commands.isActive(entry.id, env) }
        : {}),
      run: () => {
        editor.runFromShortcut(entry.id);
      },
    });
  }
  command(BASICS.selectAll, 6 + groups.length);
  return out;
}

/** The canvas's group of entries that insert something: it stands first. */
export const INSERT_GROUP = "insert";

/**
 * The entries of the menu on empty canvas, at a place (`at` on screen): what
 * inserts something (a text, an image), paste and a new frame, then what
 * extensions offer there by their groups, then select all.
 */
export function canvasMenuEntries(
  editor: Editor,
  clipboard: MenuClipboard,
  place: CanvasPlace,
  at: Point,
): MenuEntry[] {
  const env = editor.environment();
  const busy = editor.host.commands.gestureActive(env);
  const out: MenuEntry[] = [];
  const groups: string[] = [INSERT_GROUP];
  const actions = editor.canvasActions();
  for (const action of actions) {
    const group = action.definition.canvas?.group ?? action.id;
    if (!groups.includes(group)) groups.push(group);
  }
  const extension = (group: string, number: number): void => {
    for (const action of actions) {
      const canvas = action.definition.canvas!;
      if ((canvas.group ?? action.id) !== group) continue;
      out.push({
        key: action.id,
        label: canvas.label ?? action.definition.label,
        enabled: editor.isEnabled(action.id, editor.canvasArgs(action.id, place)),
        group: number,
        ...(action.definition.active !== undefined
          ? { checked: editor.host.commands.isActive(action.id, env) }
          : {}),
        run: () => {
          editor.runCanvasAction(action.id, place);
        },
      });
    }
  };
  // Inserting: the extensions' (a text), then an image from a file.
  extension(INSERT_GROUP, 0);
  if (clipboard.chooseFiles !== undefined) {
    const choose = clipboard.chooseFiles;
    out.push({
      key: "import",
      label: "editor:toolbar.insertFile",
      enabled: !busy && !editor.importing,
      group: 0,
      run: () => choose(at),
    });
  }
  const offered = (id: ContributionId): boolean =>
    editor.host.commands.get(id) !== undefined && editor.host.commands.isVisible(id, env);
  if (offered(BASICS.paste)) {
    out.push({
      key: BASICS.paste,
      label: editor.host.commands.get(BASICS.paste)!.definition.label,
      enabled: !busy,
      group: 1,
      run: () => clipboard.paste(at),
    });
  }
  if (offered(BASICS.frame)) {
    // A frame of the frame tool's size for a click, with its corner here.
    const rect: Rect = {
      x: place.local.x,
      y: place.local.y,
      w: CLICK_FRAME.w / place.zoom,
      h: CLICK_FRAME.h / place.zoom,
    };
    const args = { rect, parent: place.frame };
    out.push({
      key: "new-frame",
      label: "editor:canvasMenu.newFrame",
      enabled: editor.isEnabled(BASICS.frame, args),
      group: 1,
      run: () => {
        editor.run(BASICS.frame, args);
      },
    });
  }
  groups.slice(1).forEach((group, i) => extension(group, 2 + i));
  if (offered(BASICS.selectAll)) {
    out.push({
      key: BASICS.selectAll,
      label: editor.host.commands.get(BASICS.selectAll)!.definition.label,
      enabled: editor.isEnabled(BASICS.selectAll),
      group: groups.length + 1,
      run: () => {
        editor.runFromShortcut(BASICS.selectAll);
      },
    });
  }
  return out;
}

/**
 * Whether a point on screen is between the selection's elements, inside its
 * box, where a drag moves the selection: the same box as the selection tool's
 * (an element's own turned box when one is selected), and only where the
 * selection can be moved.
 */
function insideSelection(editor: Editor, point: Point): boolean {
  const ids = editor.selection;
  if (ids.length === 0) return false;
  const found = selectionBox(editor.services.scene, ids);
  if (found === null) return false;
  if (!editor.isEnabled(BASICS.move, { ids: [...ids], dx: 1, dy: 0 })) return false;
  return insideBox(found.box, editor.screenToWorld(point));
}

/**
 * The element a right click at a point on screen is on, locked ones
 * included; a frame's name above it counts as the frame, as it does for the
 * selection tool (docs/adr/0014), where no element is hit there.
 */
export function elementForMenu(editor: Editor, point: Point): ElementId | null {
  return menuTarget(editor, point).id;
}

/** What a right click is on, and whether it is a frame's background (not its name). */
function menuTarget(
  editor: Editor,
  point: Point,
): { readonly id: ElementId | null; readonly background: boolean } {
  // A background image counts as empty canvas (docs/adr/0021).
  const found = editor.renderer.hitTest(point.x, point.y, {
    tolerance: PICK,
    accept: (id) => !isBackground(editor, id),
  });
  const hit = found === null ? null : selectableFor(editor.live, found);
  if (hit !== null && editor.live.get(hit)?.type !== FRAME_TYPE)
    return { id: hit, background: false };
  const name = labelAt(
    editor.doc,
    shownFrames(editor.services, editor.doc),
    editor.screenToWorld(point),
    editor.services.camera.get().zoom,
  );
  if (name !== null) return { id: name, background: false };
  return { id: hit, background: hit !== null };
}

/**
 * Opens the menu at a point on screen (CSS pixels of the canvas). An element
 * there that is not selected is selected first, and so is a frame by its
 * name. Inside the box of the selection (between its elements), the menu
 * acts on the selection. Elsewhere on empty canvas, and on the background of
 * a frame that is not selected (where a drag moves the canvas), the
 * selection is cleared, as a click on empty canvas clears it, and the
 * canvas's menu opens, for the place in the frame. A locked frame's
 * background is selected, so that it can be unlocked.
 */
export function openContextMenu(
  editor: Editor,
  point: Point,
  clipboard: MenuClipboard,
): void {
  if (!editor.inputEnabled) return;
  // A padlock or the like of the tool goes, as with a press elsewhere.
  editor.tools.dismiss();
  const target = menuTarget(editor, point);
  const hit = target.id;
  const empty =
    hit === null ||
    (target.background && !editor.selection.includes(hit) && !editor.live.isLocked(hit));
  const inside = insideSelection(editor, point);
  if (empty && !inside) {
    if (editor.selection.length > 0) editor.services.selection.set([]);
    const place = editor.canvasPlace(point);
    editor.contextMenu.open(
      point.x,
      point.y,
      canvasMenuEntries(editor, clipboard, place, point),
    );
    return;
  }
  // Between the selection's elements, on a frame's background, the menu is
  // the selection's.
  if (hit !== null && !(empty && inside) && !editor.selection.includes(hit))
    editor.services.selection.set([hit]);
  editor.pickForMenu(point);
  editor.contextMenu.open(point.x, point.y, menuEntries(editor, clipboard));
}

/** What the menu of a text being edited does with the clipboard: the page's (dom.ts). */
export interface TextMenuClipboard {
  cut(): void;
  copy(): void;
  /** Pastes plain text; absent where the page cannot read the clipboard. */
  paste?(): void;
}

/**
 * The menu of a text being edited (a right click in it, docs/adr/0057):
 * cut, copy and paste; the styles the style field over the text offers,
 * the paragraphs' one checked; and the buttons over the text (bold,
 * italic, underline, lists, link), each checked where it is on. They act
 * on the text's selection, as the toolbar over the text does.
 */
export function textMenuEntries(
  editor: Editor,
  clipboard: TextMenuClipboard,
): MenuEntry[] {
  const content = textToolbarContent(editor);
  if (content === null) return [];
  const out: MenuEntry[] = [
    {
      key: "cut",
      label: "editor:menu.cut",
      enabled: content.selected,
      group: 0,
      run: () => clipboard.cut(),
    },
    {
      key: "copy",
      label: "editor:menu.copy",
      enabled: content.selected,
      group: 0,
      run: () => clipboard.copy(),
    },
  ];
  const paste = clipboard.paste;
  if (paste !== undefined)
    out.push({
      key: "paste",
      label: "editor:menu.paste",
      enabled: true,
      group: 0,
      run: () => paste(),
    });
  const style = content.fields.find((f) => f.key === "style");
  if (style !== undefined && style.control.kind === "select" && style.disabled !== true)
    for (const option of style.control.options) {
      const chosen =
        !style.mixed && JSON.stringify(style.value) === JSON.stringify(option.value);
      if (option.hidden === true && !chosen) continue;
      if (option.advanced === true && editor.mode !== "advanced" && !chosen) continue;
      out.push({
        key: `style:${JSON.stringify(option.value)}`,
        label: option.label,
        ...(option.text !== undefined ? { text: option.text } : {}),
        enabled: true,
        group: 1,
        checked: chosen,
        run: () => {
          if (!chosen) changeField(editor, style, option.value);
        },
      });
    }
  for (const button of content.buttons)
    out.push({
      key: button.id,
      label: editor.host.commands.get(button.id)?.definition.label ?? button.label,
      enabled: button.enabled,
      group: 2,
      ...(button.pressed !== null ? { checked: button.pressed } : {}),
      run: () => pressTextButton(editor, button),
    });
  return out;
}

/** Opens the menu of the text being edited at a point of the canvas (CSS pixels). */
export function openTextMenu(
  editor: Editor,
  point: Point,
  clipboard: TextMenuClipboard,
): boolean {
  if (!editor.inputEnabled || editor.textEdit.id === null) return false;
  const entries = textMenuEntries(editor, clipboard);
  if (entries.length === 0) return false;
  editor.contextMenu.open(point.x, point.y, entries, true);
  return true;
}

/**
 * Whether a key press opens the context menu from the keyboard: Shift+F10,
 * or the menu key (docs/adr/0026).
 */
export function isMenuKey(input: {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
}): boolean {
  if (input.ctrlKey || input.altKey || input.metaKey) return false;
  return input.key === "ContextMenu" || (input.key === "F10" && input.shiftKey);
}

/**
 * Opens the context menu from the keyboard (docs/adr/0026): the selection's
 * menu at the middle of the selection (kept on the canvas), or, with nothing
 * selected, the menu of empty canvas for the middle of the visible area, so
 * that what it inserts or pastes lands there. Nothing under that point is
 * selected, as a right click would.
 */
export function openKeyboardMenu(editor: Editor, clipboard: MenuClipboard): void {
  if (!editor.inputEnabled) return;
  editor.tools.dismiss();
  const { width, height } = editor.screen;
  const middle = { x: width / 2, y: height / 2 };
  const ids = editor.selection;
  const found = ids.length === 0 ? null : selectionBox(editor.services.scene, ids);
  if (found === null) {
    const place = editor.canvasPlace(middle);
    editor.contextMenu.open(
      middle.x,
      middle.y,
      canvasMenuEntries(editor, clipboard, place, middle),
    );
    return;
  }
  const at = editor.worldToScreen({ x: found.box.cx, y: found.box.cy });
  const x = Math.min(Math.max(at.x, 0), width);
  const y = Math.min(Math.max(at.y, 0), height);
  editor.contextMenu.open(x, y, menuEntries(editor, clipboard));
}
