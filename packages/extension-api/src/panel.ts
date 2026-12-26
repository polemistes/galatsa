// SPDX-License-Identifier: GPL-3.0-or-later

// Panels: user interface an extension adds to the editor, described without a
// user interface library. See docs/adr/0005-extension-interface.md, section 8.

import type { CommandContext } from "./command.ts";
import type { FieldDefinition } from "./fields.ts";
import type { ContributionId, IconRef, Label } from "./ids.ts";

/**
 * Custom panel views, by user interface binding. Empty here; a binding adds
 * its kind by declaration merging, for example the React binding:
 *
 *   declare module "@galatsa/extension-api" {
 *     interface CustomPanelViews { react: ComponentType<PanelProps> }
 *   }
 *
 * Until a binding is loaded, only panels of fields can be written.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by declaration merging
export interface CustomPanelViews {}

/** A custom view for one binding. */
export type CustomPanelContent = {
  readonly [B in keyof CustomPanelViews]-?: {
    readonly kind: "custom";
    readonly binding: B;
    readonly view: NonNullable<CustomPanelViews[B]>;
  };
}[keyof CustomPanelViews];

export type PanelContent =
  /** Controls for values, read from the editor context; changes run commands. */
  | {
      readonly kind: "fields";
      readonly fields: readonly FieldDefinition<CommandContext>[];
      /**
       * Since 1.33. Commands shown as buttons under the fields, in the
       * mode they are offered in, run without arguments; greyed out where
       * they would be refused. The panel reads its fields again after a
       * button or a field ran, also where the command changed nothing in
       * the document (a choice the extension keeps itself).
       */
      readonly actions?: readonly ContributionId[];
    }
  | CustomPanelContent;

export interface PanelDefinition {
  /** Panel name; the panel id is "<extension id>/<name>". */
  readonly name: string;
  readonly label: Label;
  readonly icon?: IconRef;
  /** Offered in quick mode too. Every panel is offered in advanced mode. */
  readonly quick?: boolean;
  /**
   * Where the editor puts it. A floating panel (drawn since 2.5) lies over
   * the canvas, at the middle of its top, for as long as `visible` holds: for
   * what belongs to a tool (docs/adr/0074-inserting-a-map.md).
   */
  readonly location: "side" | "bottom" | "floating";
  /**
   * For a side panel, the column it stands in and when it is shown. "start"
   * is the column at the start of the line (the left in a left-to-right
   * language): the user can fold its panels away to a narrow edge and back
   * (`PanelService` close and open). "end" is the properties column: the
   * panel is shown under the properties of the selection whenever `visible`
   * holds, as the properties are, without being opened. Without `side`, a
   * panel is shown in the properties column while it is open.
   */
  readonly side?: "start" | "end";
  /**
   * Since 2.6. With `side: "end"`: over the properties of the selection, not
   * under them, for what is selected first of all as what the panel is about
   * (a map, before the frame it fills).
   */
  readonly first?: boolean;
  /** Whether it is shown now (for example only when something is selected). Default: always. */
  visible?(ctx: CommandContext): boolean;
  readonly content: PanelContent;
  /**
   * The commands a custom panel's controls run, so that the check that every
   * command can be reached with the mouse and the keyboard knows where they
   * are reached (docs/adr/0026). A panel of fields need not list its fields'
   * commands. Since 1.17.
   */
  readonly commands?: readonly ContributionId[];
}
