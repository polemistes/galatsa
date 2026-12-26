// SPDX-License-Identifier: GPL-3.0-or-later

// The Svelte binding for custom panels (docs/adr/0005, section 8): a panel may
// bring its own view as a Svelte component. Panels of fields are drawn by the
// editor's field renderer, which comes with the editor shell; until then they
// are not shown.
//
// Where panels stand (docs/adr/0018): side panels with `side: "start"` in the
// column at the start of the line, which the user can fold away to a narrow
// edge; every other panel in the properties column at the end of the line,
// under the properties: one with `side: "end"` whenever it is visible, the
// others while they are open; one that says `first` over the properties
// (docs/adr/0078-layers-colours-and-disputed-areas.md). A floating panel stands
// over the canvas, at the middle of its top, whenever it is visible
// (docs/adr/0074-inserting-a-map.md).

import type { Json } from "@galatsa/core";
import type {
  CommandContext,
  ContributionId,
  Control,
  PanelDefinition,
  Registered,
} from "@galatsa/extension-api/editing";
import type { I18n } from "@galatsa/i18n";
import type { Component } from "svelte";
import type { Editor, EditorChange } from "../editor.ts";
import type { Store } from "./reactive.ts";

/** What a custom panel's Svelte component gets. */
export interface PanelProps {
  /** The command context of the editor's document now (services, history, run). */
  readonly context: CommandContext;
  /**
   * The program's translations, for the panel's text in the language the
   * user chose (docs/adr/0013: a custom panel had no way to its text).
   */
  readonly i18n: I18n;
  /**
   * Gives the canvas the keyboard focus. A panel calls it after the user
   * acted with a button or a list, so that undo and the canvas's other keys
   * work at once, without a click on the canvas (docs/adr/0013).
   */
  focusCanvas(): void;
  /**
   * The program's controls for a value, as the properties panel has them (a
   * colour with the presentation's palette, a slider, a choice). Since 2.6.
   */
  readonly Control: Component<PanelControlProps>;
}

/** What `PanelProps.Control` takes: a value, and what is done with it. */
export interface PanelControlProps {
  /** The id of the control on the page, for its label. */
  readonly id: string;
  readonly control: Control;
  readonly value: Json;
  /** The values differ between what is selected. */
  readonly mixed?: boolean;
  readonly disabled?: boolean;
  /** The accessible name of a colour's button. */
  readonly label: string;
  /** False when the change was refused. */
  onchange(value: Json): boolean | void;
  /** A colour or a slider being dragged: shown, not written; `onchange` comes last. */
  onpreview?(value: Json): void;
  /** The drag was given up. */
  oncancel?(): void;
}

declare module "@galatsa/extension-api/editing" {
  interface CustomPanelViews {
    /** A Svelte component, for panels that need an interface of their own. */
    readonly svelte?: Component<PanelProps>;
  }
}

/** The Svelte component of a panel, or null for panels of another kind. */
export function svelteView(
  panel: Registered<PanelDefinition>,
): Component<PanelProps> | null {
  const content = panel.definition.content;
  return content.kind === "custom" && content.binding === "svelte" ? content.view : null;
}

/** Where a panel stands: in a column (`first`: over the properties in the end one), or over the canvas. */
export type PanelColumn = "start" | "first" | "end" | "over";

/** The column of a panel: "start" only for a side panel that asks for it. */
export function columnOf(panel: Registered<PanelDefinition>): PanelColumn {
  const definition = panel.definition;
  if (definition.location === "floating") return "over";
  if (definition.location !== "side") return "end";
  if (definition.side === "end" && definition.first === true) return "first";
  return definition.side === "start" ? "start" : "end";
}

function isVisible(panel: Registered<PanelDefinition>, context: CommandContext): boolean {
  try {
    return panel.definition.visible?.(context) ?? true;
  } catch {
    return false;
  }
}

/** The panels of a column now. */
export interface ColumnPanels {
  /** Shown: visible, and open unless the panel is shown without being opened. */
  readonly shown: readonly Registered<PanelDefinition>[];
  /** Panels of the start column the user folded away (closed) that would be visible. */
  readonly folded: readonly Registered<PanelDefinition>[];
}

/** The panels of a column in the current mode, in registration order. */
export function columnPanels(editor: Editor, column: PanelColumn): ColumnPanels {
  const context = editor.host.commands.context(editor.environment());
  const shown: Registered<PanelDefinition>[] = [];
  const folded: Registered<PanelDefinition>[] = [];
  for (const panel of editor.host.panels(editor.mode)) {
    if (columnOf(panel) !== column || !isVisible(panel, context)) continue;
    // A panel of the end column that says so is shown like the properties,
    // without being opened; and one over the canvas belongs to a tool.
    const always = panel.definition.side === "end" || column === "over";
    if (always || editor.services.panels.isOpen(panel.id)) shown.push(panel);
    else if (column === "start") folded.push(panel);
  }
  return { shown, folded };
}

/** How far from the top and the bottom of the canvas the panels over it stand, in CSS pixels. */
export const OVER_TOP = 28;
export const OVER_BOTTOM = 56;

/**
 * Where the panels over the canvas stand, `height` pixels high: at its top, or
 * at its bottom where they would lie over what is selected at the top, and
 * over less of it there.
 */
export function overSide(editor: Editor, height: number): "top" | "bottom" {
  let [top, bottom] = [Infinity, -Infinity];
  for (const id of editor.selection)
    for (const { y } of editor.renderer.screenBounds(id)?.corners ?? []) {
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  const covered = {
    top: Math.max(0, OVER_TOP + height - top),
    bottom: Math.max(0, bottom - (editor.screen.height - OVER_BOTTOM - height)),
  };
  return covered.bottom < covered.top ? "bottom" : "top";
}

/** The start column's panels in every mode: those whose folding the user's setting keeps. */
export function startPanelIds(editor: Editor): ContributionId[] {
  const ids = new Set<ContributionId>();
  for (const mode of ["quick", "advanced"] as const)
    for (const panel of editor.host.panels(mode))
      if (columnOf(panel) === "start") ids.add(panel.id);
  return [...ids];
}

/**
 * Opens the start column's panels the user has not folded away, and closes
 * those they have. Done when an editor is shown.
 */
export function applyFolded(editor: Editor, folded: readonly string[]): void {
  const panels = editor.services.panels;
  for (const id of startPanelIds(editor)) {
    if (folded.includes(id)) panels.close(id);
    else panels.open(id);
  }
}

/**
 * The folded panels to remember after a change: the ids of panels this
 * editor does not have as they were (another set of extensions may have
 * them), and this editor's start panels that are closed now.
 */
export function foldedAfter(editor: Editor, before: readonly string[]): string[] {
  const own = startPanelIds(editor);
  const kept = before.filter((id) => !own.includes(id));
  return [...kept, ...own.filter((id) => !editor.services.panels.isOpen(id))];
}

/**
 * A store that tells of the changes that can change which panels are shown
 * and what they show: the editor's own except the camera and the pointer's
 * cursor, which change with every frame of a pan or a zoom, a press of the
 * pointer and the size of the canvas; and every update of the document.
 */
export function panelChanges(editor: Editor): Store {
  const ignored: ReadonlySet<EditorChange> = new Set([
    "camera",
    "cursor",
    "pointer",
    "screen",
  ]);
  return {
    subscribe(listener) {
      const stop = editor.subscribe((change) => {
        if (!ignored.has(change)) listener();
      });
      const update = (): void => listener();
      editor.doc.on("update", update);
      return () => {
        stop();
        editor.doc.off("update", update);
      };
    },
  };
}
