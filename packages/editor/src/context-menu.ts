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
import type { CanvasPlace } from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import { CLICK_FRAME, labelAt, shownFrames } from "@galatsa/extension-select";
import type { Editor } from "./editor.ts";
import { RENAME_FRAME } from "./rename-target.ts";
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
  run(): void;
}

export interface MenuState {
  /** Where the menu opens, in CSS pixels of the canvas. */
  readonly x: number;
  readonly y: number;
  readonly entries: readonly MenuEntry[];
}

/** The menu: open or closed, and what it offers. Listeners hear every change. */
export class ContextMenu {
  #state: MenuState | null = null;
  readonly #listeners = new Set<() => void>();

  get state(): MenuState | null {
    return this.#state;
  }

  open(x: number, y: number, entries: readonly MenuEntry[]): void {
    this.#state = { x, y, entries };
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
  paste(): void;
  /**
   * Picks files to import ("Insert a file"), placed at a point on screen
   * when one is given; absent where files cannot be imported.
   */
  chooseFiles?(at?: Point): void;
}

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
  command(BASICS.selectAll, 6);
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
      run: () => clipboard.paste(),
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

/** Whether a point on screen is inside the box around the selection (its bounds). */
function insideSelection(editor: Editor, point: Point): boolean {
  if (editor.selection.length === 0) return false;
  const p = editor.screenToWorld(point);
  let box: Rect | null = null;
  for (const id of editor.selection) {
    const b = editor.services.scene.bounds(id);
    if (b === null) continue;
    if (box === null) box = b;
    else {
      const x = Math.min(box.x, b.x);
      const y = Math.min(box.y, b.y);
      box = {
        x,
        y,
        w: Math.max(box.x + box.w, b.x + b.w) - x,
        h: Math.max(box.y + box.h, b.y + b.h) - y,
      };
    }
  }
  return (
    box !== null &&
    p.x >= box.x &&
    p.x <= box.x + box.w &&
    p.y >= box.y &&
    p.y <= box.y + box.h
  );
}

/**
 * The element a right click at a point on screen is on, locked ones
 * included; a frame's name above it counts as the frame, as it does for the
 * selection tool (docs/adr/0014), where no element is hit there.
 */
export function elementForMenu(editor: Editor, point: Point): ElementId | null {
  const found = editor.renderer.hitTest(point.x, point.y, { tolerance: PICK });
  const hit = found === null ? null : selectableFor(editor.live, found);
  if (hit !== null && editor.live.get(hit)?.type !== FRAME_TYPE) return hit;
  const name = labelAt(
    editor.doc,
    shownFrames(editor.services, editor.doc),
    editor.screenToWorld(point),
    editor.services.camera.get().zoom,
  );
  return name ?? hit;
}

/**
 * Opens the menu at a point on screen (CSS pixels of the canvas). An element
 * there that is not selected is selected first. Inside the box around the
 * selection (between its elements), the menu acts on the selection. Elsewhere
 * on empty canvas the selection is cleared, as a click there clears it, and
 * the canvas's menu opens.
 */
export function openContextMenu(
  editor: Editor,
  point: Point,
  clipboard: MenuClipboard,
): void {
  if (!editor.inputEnabled) return;
  const hit = elementForMenu(editor, point);
  if (hit === null && !insideSelection(editor, point)) {
    if (editor.selection.length > 0) editor.services.selection.set([]);
    const place = editor.canvasPlace(point);
    editor.contextMenu.open(
      point.x,
      point.y,
      canvasMenuEntries(editor, clipboard, place, point),
    );
    return;
  }
  if (hit !== null && !editor.selection.includes(hit))
    editor.services.selection.set([hit]);
  editor.contextMenu.open(point.x, point.y, menuEntries(editor, clipboard));
}
