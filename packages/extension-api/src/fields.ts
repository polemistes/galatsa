// SPDX-License-Identifier: GPL-3.0-or-later

// Fields: a declarative description of one adjustable value, shown by the
// editor as a control in a properties panel or a panel of fields. Changing the
// value runs a command, so every change is one undo step. See
// docs/adr/0005-extension-interface.md, section 3.9.

import type { ElementId, Json } from "@galatsa/core";
import type { CommandEnvironment } from "./command.ts";
import type { ContributionId, Label } from "./ids.ts";
import type { TextEditingState } from "./services.ts";

export interface SelectOption {
  readonly value: Json;
  readonly label: Label;
  /**
   * Since 1.29. Offered in advanced mode only; in quick mode it is shown
   * only while it is the value.
   */
  readonly advanced?: boolean;
  /**
   * Since 1.33. Text the user wrote (the name of a text style they added),
   * shown as it is in place of `label`, which then only stands in where
   * the text cannot be shown.
   */
  readonly text?: string;
  /**
   * Since 1.33. Not offered; shown only while it is the value (a style the
   * user removed, which texts still use).
   */
  readonly hidden?: boolean;
}

/** The control the editor shows for a field. */
export type Control =
  | {
      readonly kind: "number";
      readonly min?: number;
      readonly max?: number;
      readonly step?: number;
      /** Unit shown after the value, as a label ("examples:unit.px"). */
      readonly unit?: Label;
    }
  /**
   * A colour ("#rrggbb"), with the program's colour picker: the
   * presentation's palette first, then any colour, and "None" (null) where
   * `allowNone` says so.
   */
  | { readonly kind: "color"; readonly allowNone?: boolean }
  /**
   * A fill (fill.ts): a colour, or a gradient between two colours,
   * straight or round, with the same picker; "None" (null) where `allowNone`
   * says so.
   */
  | { readonly kind: "fill"; readonly allowNone?: boolean }
  /**
   * Since 1.29. A slider from `min` to `max`. While it is dragged the value
   * is shown as a preview; it is set once, as one undo step, when let go.
   * The arrow keys move it by `step`. `percent` shows the value as a
   * percentage (0.25 as 25 %) beside it.
   */
  | {
      readonly kind: "range";
      readonly min: number;
      readonly max: number;
      readonly step?: number;
      readonly percent?: boolean;
    }
  | { readonly kind: "select"; readonly options: readonly SelectOption[] }
  | { readonly kind: "toggle" }
  | { readonly kind: "text"; readonly multiline?: boolean };

/**
 * Arguments of the command a field runs: the elements the field was shown for
 * (empty for panels that are not about elements), the field's key, and the new
 * value.
 */
export interface FieldChange {
  readonly ids: readonly ElementId[];
  readonly key: string;
  readonly value: Json;
}

/**
 * One adjustable value. `S` is what the value is read from: an element type's
 * model for element properties, the editor context for panels.
 */
export interface FieldDefinition<S> {
  /** Unique within its list; passed to the command. */
  readonly key: string;
  readonly label: Label;
  /** Offered in quick mode too. Every field is offered in advanced mode. */
  readonly quick?: boolean;
  /**
   * The heading the field stands under in the properties panel (since 1.25,
   * docs/adr/0047): fields with the same section stand together, sections in
   * the order of their first field, and in advanced mode each can be folded
   * away. Without it, the field stands at the top, under no heading.
   */
  readonly section?: Label;
  /**
   * Since 1.30. For a property of a text-like element: also shown in the
   * toolbar over the element's text while it is edited in place
   * (docs/adr/0052): the style, the font, the size. Its command is run with
   * the element as its `ids`, as from the properties panel, and may act on
   * the selected characters instead where that is what the user means (a
   * colour).
   */
  readonly textToolbar?: boolean;
  readonly control: Control;
  /**
   * The current value. For several selected elements the editor reads each and
   * shows a mixed state when they differ.
   */
  get(source: S): Json;
  /**
   * Since 1.33. For a property of a text-like element, while its text is
   * edited in place and the field is shown for it alone: the value for the
   * selected text (the style of the paragraphs the caret is in,
   * docs/adr/0057), in place of `get`.
   */
  textValue?(source: S, text: TextEditingState): Json;
  /**
   * Since next. With `textValue`: whether the selected text has several
   * values (characters of several sizes), shown as a mixed state, as for
   * elements whose values differ.
   */
  textMixed?(source: S, text: TextEditingState): boolean;
  /**
   * Since next. Offered only while the element's text is edited in place
   * and the field is for it alone (the size of a text's characters,
   * docs/adr/next-character-sizes.md): not for elements selected as wholes.
   */
  readonly whileEditing?: boolean;
  /**
   * Whether the field applies to this source (since 1.4). An element type with
   * several variants (the shape type's kinds) lists every field once and says
   * here which elements each one is for: corner rounding only for kinds with
   * corners. The editor shows a field for a selection only when it applies to
   * every selected element. Without it, the field always applies.
   */
  applies?(source: S): boolean;
  /**
   * Since 1.33. For a select whose choices are the document's (the
   * presentation's text styles): the options now, in place of the
   * control's, which stand in where this cannot be read.
   */
  options?(ctx: Pick<CommandEnvironment, "doc">): readonly SelectOption[];
  /** Command run with a FieldChange when the user changes the value. */
  readonly command: ContributionId;
}
