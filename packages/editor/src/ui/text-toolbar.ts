// SPDX-License-Identifier: GPL-3.0-or-later

// The toolbar over a text while it is edited in place
// (docs/adr/0052-text-toolbar-and-drawn-boxes.md): the fields of the
// element's type that ask for it (`FieldDefinition.textToolbar`: a text
// box's style, font, size, colour and alignment), and the buttons of the
// commands of the type's extension that ask for it
// (`CommandDefinition.textToolbar`: bold, italic, the two lists). A field
// runs its command with the element, as the properties panel does; a button
// runs its command the way a shortcut does, and the command finds the text
// and its selection itself.
//
// It is shown while a text is edited and the element type gives it
// something to hold. It stands above the element, inside the canvas; where
// there is no room above, below it; where there is room in neither place, at
// the top of the canvas. It never takes the keyboard from the text for
// longer than a choice takes: after one, the text has it again, with its
// selection.
//
// What it holds follows the text's selection and the document; where it
// stands follows the camera too (as selection-toolbar.ts).
//
// Plain TypeScript over the editor, tested in Node; TextToolbar.svelte
// draws it.

import type { ElementId, Point, Rect } from "@galatsa/core";
import type { ContributionId, Shortcut } from "@galatsa/extension-api";
import { selectionBox } from "@galatsa/extension-select";
import type { Editor } from "../editor.ts";
import { platformShortcut } from "../keymap.ts";
import { iconPath } from "./icons.ts";
import { propertiesOf, type PropertyField } from "./properties.ts";
import {
  placeSelectionToolbar,
  type SelectionButton,
  type SelectionToolbarGeometry,
} from "./selection-toolbar.ts";

/** What the toolbar holds. */
export interface TextToolbarContent {
  /** The element whose text is edited. */
  readonly id: ElementId;
  readonly fields: readonly PropertyField[];
  readonly buttons: readonly SelectionButton[];
  /**
   * Characters are selected: what a field does may be theirs alone (a
   * colour), so a value being dragged is not previewed on the whole element.
   */
  readonly selected: boolean;
}

/** Space kept between the toolbar and the element's outline, besides the usual gap, in CSS pixels. */
export const TEXT_TOOLBAR_CLEARANCE = 4;

/** Whether the toolbar may be shown now (it is, where it has something to hold). */
export function textToolbarShown(editor: Editor): boolean {
  return (
    editor.textEdit.id !== null &&
    editor.inputEnabled &&
    !editor.services.presentation.active()
  );
}

/** What the toolbar holds now, or null when it is not shown. */
export function textToolbarContent(editor: Editor): TextToolbarContent | null {
  if (!textToolbarShown(editor)) return null;
  const state = editor.services.text.current();
  if (state === null) return null;
  const type = editor.live.get(state.id)?.type;
  const extension =
    type === undefined ? undefined : editor.host.elementType(type)?.extension;
  if (extension === undefined) return null;
  const fields = propertiesOf(editor, [state.id], state).flatMap((section) =>
    section.fields.filter((field) => field.textToolbar === true),
  );
  const found = buttons(editor, extension);
  if (fields.length === 0 && found.length === 0) return null;
  return { id: state.id, fields, buttons: found, selected: state.length > 0 };
}

/** The shortcut of each command in the current keyboard map: the first one it kept. */
function shortcutsOf(editor: Editor): Map<ContributionId, Shortcut> {
  const out = new Map<ContributionId, Shortcut>();
  for (const [shortcut, target] of editor.keymap())
    if (!out.has(target.id)) out.set(target.id, shortcut);
  return out;
}

/** The first of a command's `textShortcuts` that is a shortcut on this platform. */
function textShortcut(
  list: readonly string[] | undefined,
  editor: Editor,
): Shortcut | null {
  for (const raw of list ?? []) {
    const shortcut = platformShortcut(raw, editor.platform);
    if (shortcut !== undefined) return shortcut;
  }
  return null;
}

function buttons(editor: Editor, extension: string): SelectionButton[] {
  const env = editor.environment();
  const commands = editor.host.commands;
  const shortcuts = shortcutsOf(editor);
  const out: SelectionButton[] = [];
  for (const entry of commands.list(editor.mode)) {
    const button = entry.definition.textToolbar;
    if (button === undefined || entry.extension !== extension) continue;
    if (!commands.isVisible(entry.id, env)) continue;
    out.push({
      id: entry.id,
      label: button.label ?? entry.definition.description ?? entry.definition.label,
      icon: iconPath(entry.definition.icon, entry.id),
      // A shortcut that holds while the text is edited comes first (docs/adr/0057).
      shortcut:
        textShortcut(entry.definition.textShortcuts, editor) ??
        shortcuts.get(entry.id) ??
        null,
      enabled: editor.isEnabled(entry.id),
      pressed:
        entry.definition.active === undefined ? null : commands.isActive(entry.id, env),
    });
  }
  return out;
}

/**
 * The edited element's box on screen (CSS pixels of the canvas), with the
 * room its outline takes, or null when it has none (it went away, no zoom).
 * It has no handles while its text is edited.
 */
export function textToolbarGeometry(editor: Editor): SelectionToolbarGeometry | null {
  const id = editor.textEdit.id;
  const zoom = editor.camera.zoom;
  if (id === null || !(zoom > 0)) return null;
  const found = selectionBox(editor.services.scene, [id]);
  if (found === null) return null;
  const box = found.box;
  const cos = Math.cos(box.rot);
  const sin = Math.sin(box.rot);
  const corners = [-1, 1].flatMap((u) =>
    [-1, 1].map((v): Point => {
      const dx = (u * box.w) / 2;
      const dy = (v * box.h) / 2;
      return editor.worldToScreen({
        x: box.cx + dx * cos - dy * sin,
        y: box.cy + dx * sin + dy * cos,
      });
    }),
  );
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const pad = TEXT_TOOLBAR_CLEARANCE;
  const around: Rect = {
    x: Math.min(...xs) - pad,
    y: Math.min(...ys) - pad,
    w: Math.max(...xs) - Math.min(...xs) + 2 * pad,
    h: Math.max(...ys) - Math.min(...ys) + 2 * pad,
  };
  return { around, handles: [] };
}

/**
 * Where the toolbar stands (its upper left corner, CSS pixels of the
 * canvas), or null where the text is out of sight or the canvas is smaller
 * than the toolbar: above the element, else below it, else at the top of
 * the canvas.
 */
export function placeTextToolbar(
  geometry: SelectionToolbarGeometry,
  size: { readonly width: number; readonly height: number },
  canvas: { readonly width: number; readonly height: number },
): Point | null {
  return placeSelectionToolbar(geometry, size, canvas);
}

/** What a press on one of the toolbar's buttons does: runs its command, as its shortcut would. */
export function pressTextButton(editor: Editor, button: SelectionButton): void {
  editor.runFromShortcut(button.id);
}
