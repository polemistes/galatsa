// SPDX-License-Identifier: GPL-3.0-or-later

// The small toolbar over the selection (docs/adr/0019): a colour (a shape's
// fill, a text's colour: the first colour field of the selected elements'
// type), to the front, to the back, lock or unlock, the buttons extensions
// ask for (`selectionToolbar` on a command: add to the path), and delete.
// Each button runs its command with the selection, as one undo step.
//
// It is shown with the selection tool while something is selected, not while
// a pointer is down on the canvas (a drag) nor while a text is edited. It
// stands above the selection, inside the canvas, and never covers a handle:
// where there is no room above, it goes below; where there is room neither
// above nor below, it takes the top or the bottom of the canvas if no handle
// is there, and is hidden otherwise.
//
// What it holds (`selectionToolbarContent`: the colour and the buttons, which
// ask the commands) follows the selection and the document; where it stands
// (`selectionToolbarGeometry`: the selection's box and handles on screen)
// follows the camera too. They are worked out apart, so that a pan or a zoom
// does not ask every command again for every frame.
//
// Plain TypeScript over the editor, tested in Node; SelectionToolbar.svelte
// draws it.

import type { Point, Rect } from "@galatsa/core";
import type { ContributionId, Label, Shortcut } from "@galatsa/extension-api";
import type { FieldChange } from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import {
  HANDLE_REACH,
  SELECT_TOOL,
  handlePoints,
  selectionBox,
} from "@galatsa/extension-select";
import type { Editor, EditorChange } from "../editor.ts";
import { iconPath } from "./icons.ts";
import type { Store } from "./reactive.ts";
import { propertiesModel, type PropertyField } from "./properties.ts";

export interface SelectionButton {
  readonly id: ContributionId;
  readonly label: Label;
  /** The icon's SVG path. */
  readonly icon: string;
  /** The shortcut that reaches the command in the current mode, if any. */
  readonly shortcut: Shortcut | null;
  readonly enabled: boolean;
  /**
   * For a command that switches something on and off for the selection
   * (`active`): whether it is on now, shown as pressed. Null for the others.
   */
  readonly pressed: boolean | null;
}

/** The toolbar's colour: a field of the selected elements' type. */
export interface SelectionColor {
  /** The field: its value (null for none), whether the elements' values differ. */
  readonly field: PropertyField;
  /** Whether its command would be accepted (not for a locked element). */
  readonly enabled: boolean;
}

/** What the toolbar holds. */
export interface SelectionToolbarContent {
  /** The colour, when every selected element is of one type that has a colour field. */
  readonly color: SelectionColor | null;
  readonly buttons: readonly SelectionButton[];
}

/** Where the toolbar must not stand. */
export interface SelectionToolbarGeometry {
  /**
   * What the toolbar must keep clear of, on screen (CSS pixels of the
   * canvas): the selection's box with its handles, and each handle with
   * its reach.
   */
  readonly around: Rect;
  readonly handles: readonly Rect[];
}

export type SelectionToolbarModel = SelectionToolbarContent & SelectionToolbarGeometry;

/** Distance between the toolbar and what it keeps clear of, and the canvas's edge, in CSS pixels. */
export const SELECTION_TOOLBAR_GAP = 8;

function rectAround(points: readonly Point[], pad: number): Rect {
  let x = Infinity;
  let y = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const p of points) {
    x = Math.min(x, p.x);
    y = Math.min(y, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  return { x: x - pad, y: y - pad, w: right - x + 2 * pad, h: bottom - y + 2 * pad };
}

function meets(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Whether the toolbar is shown now (not where: that is the geometry's). */
export function selectionToolbarShown(editor: Editor): boolean {
  return !(
    editor.selection.length === 0 ||
    editor.tools.current !== SELECT_TOOL ||
    editor.pointerActive ||
    !editor.inputEnabled ||
    editor.services.text.current() !== null ||
    editor.services.presentation.active()
  );
}

/** The toolbar of the editor now, or null when it is not shown. */
export function selectionToolbarModel(editor: Editor): SelectionToolbarModel | null {
  const content = selectionToolbarContent(editor);
  const geometry = content === null ? null : selectionToolbarGeometry(editor);
  return content === null || geometry === null ? null : { ...content, ...geometry };
}

/** What the toolbar holds now, or null when it is not shown. */
export function selectionToolbarContent(editor: Editor): SelectionToolbarContent | null {
  if (!selectionToolbarShown(editor)) return null;
  return { color: colorField(editor), buttons: buttons(editor) };
}

/**
 * The selection's box and handles on screen, or null when there is no box
 * (nothing selected, or no zoom).
 */
export function selectionToolbarGeometry(
  editor: Editor,
): SelectionToolbarGeometry | null {
  const selection = editor.selection;
  if (selection.length === 0) return null;
  const zoom = editor.camera.zoom;
  const found = selectionBox(editor.services.scene, selection);
  if (found === null || !(zoom > 0)) return null;
  const box = found.box;
  const corners = [-1, 1].flatMap((u) =>
    [-1, 1].map((v) => {
      const dx = (u * box.w) / 2;
      const dy = (v * box.h) / 2;
      const cos = Math.cos(box.rot);
      const sin = Math.sin(box.rot);
      return { x: box.cx + dx * cos - dy * sin, y: box.cy + dx * sin + dy * cos };
    }),
  );
  const toScreen = (p: Point): Point => editor.worldToScreen(p);
  const handleCentres = handlePoints(box, zoom).map(toScreen);
  const handles = handleCentres.map((p) => rectAround([p], HANDLE_REACH));
  const around = rectAround([...corners.map(toScreen), ...handleCentres], HANDLE_REACH);
  return { around, handles };
}

/**
 * The changes that can change what the toolbar holds: the editor's own except
 * the camera, the pointer's cursor and the canvas's size (they move it, and
 * come with every frame of a pan or a zoom), and every update of the document
 * and of the undo stacks.
 */
export function selectionContentChanges(editor: Editor): Store {
  const ignored: ReadonlySet<EditorChange> = new Set(["camera", "cursor", "screen"]);
  return {
    subscribe(listener) {
      const changed = (): void => listener();
      const stop = editor.subscribe((change) => {
        if (!ignored.has(change)) listener();
      });
      editor.doc.on("update", changed);
      for (const event of UNDO_EVENTS) editor.undo.on(event, changed);
      return () => {
        stop();
        editor.doc.off("update", changed);
        for (const event of UNDO_EVENTS) editor.undo.off(event, changed);
      };
    },
  };
}

const UNDO_EVENTS = ["stack-item-added", "stack-item-popped", "stack-cleared"] as const;

/**
 * The first colour field of the selection that applies to every selected
 * element, when they are all of one type: a shape's fill, a text's colour;
 * for shapes where some have no fill (a rectangle and a line), the line
 * colour, which they all have. Greyed out where its command would be refused.
 */
function colorField(editor: Editor): SelectionColor | null {
  const sections = propertiesModel(editor);
  if (sections.length !== 1) return null;
  const section = sections[0]!;
  if (section.ids.length !== editor.selection.length) return null;
  const field = section.fields.find(
    (f) => f.control.kind === "color" || f.control.kind === "fill",
  );
  if (field === undefined) return null;
  // A value other than the first element's: a command refuses a change that
  // changes nothing.
  const probe = field.value === "#000000" ? "#ffffff" : "#000000";
  const enabled = editor.isEnabled(field.command, {
    ids: [...field.ids],
    key: field.key,
    value: probe,
  } satisfies FieldChange);
  return { field, enabled };
}

/** The shortcut of each command in the current keyboard map: the first one it kept. */
function shortcutsOf(editor: Editor): Map<ContributionId, Shortcut> {
  const out = new Map<ContributionId, Shortcut>();
  for (const [shortcut, target] of editor.keymap())
    if (!out.has(target.id)) out.set(target.id, shortcut);
  return out;
}

function buttons(editor: Editor): SelectionButton[] {
  const env = editor.environment();
  const commands = editor.host.commands;
  const args = { ids: [...editor.selection] };
  const shortcuts = shortcutsOf(editor);
  const out: SelectionButton[] = [];
  const add = (id: ContributionId, icon: string | undefined, label?: Label): void => {
    const entry = commands.get(id);
    if (entry === undefined || !commands.isVisible(id, env)) return;
    out.push({
      id,
      label: label ?? entry.definition.label,
      icon: iconPath(icon, id),
      shortcut: shortcuts.get(id) ?? null,
      enabled: editor.isEnabled(id, args),
      pressed: entry.definition.active === undefined ? null : commands.isActive(id, env),
    });
  };
  add(BASICS.bringToFront, "front");
  add(BASICS.sendToBack, "back");
  // Lock, or unlock when that is what the selection allows (a locked
  // element selected with a right click).
  if (!editor.isEnabled(BASICS.lock, args) && editor.isEnabled(BASICS.unlock, args))
    add(BASICS.unlock, "unlock");
  else add(BASICS.lock, "lock");
  for (const entry of commands.list(editor.mode)) {
    const button = entry.definition.selectionToolbar;
    if (button === undefined) continue;
    add(
      entry.id,
      entry.definition.icon,
      button.label ?? entry.definition.description ?? entry.definition.label,
    );
  }
  add(BASICS.delete, "delete");
  return out;
}

/** What a press on one of the toolbar's buttons does: runs its command on the selection. */
export function pressSelectionButton(editor: Editor, button: SelectionButton): void {
  editor.runFromShortcut(button.id);
}

/**
 * Where the toolbar stands (its upper left corner, CSS pixels of the canvas),
 * for its size and the canvas's, or null where it cannot stand without
 * covering a handle or where the selection is out of sight.
 */
export function placeSelectionToolbar(
  model: Pick<SelectionToolbarModel, "around" | "handles">,
  size: { readonly width: number; readonly height: number },
  canvas: { readonly width: number; readonly height: number },
): Point | null {
  const gap = SELECTION_TOOLBAR_GAP;
  const { around } = model;
  const screen = { x: 0, y: 0, w: canvas.width, h: canvas.height };
  if (!meets(around, screen)) return null;
  if (size.width + 2 * gap > canvas.width || size.height + 2 * gap > canvas.height)
    return null;
  const x = Math.min(
    canvas.width - gap - size.width,
    Math.max(gap, around.x + around.w / 2 - size.width / 2),
  );
  const above = around.y - gap - size.height;
  if (above >= gap) return { x, y: above };
  const below = around.y + around.h + gap;
  if (below + size.height <= canvas.height - gap) return { x, y: below };
  // No room beside the selection: the top or the bottom of the canvas, where
  // no handle is.
  for (const y of [gap, canvas.height - gap - size.height]) {
    const bar = { x, y, w: size.width, h: size.height };
    if (!model.handles.some((h) => meets(h, bar))) return { x, y };
  }
  return null;
}
