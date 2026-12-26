// SPDX-License-Identifier: GPL-3.0-or-later

// What the properties panel shows (docs/adr/0005, section 3.9; docs/adr/0016):
// for the selected elements, one section per element type with the fields
// that type offers in the current mode and that apply to every selected
// element of it (`applies`), each with its value or a mixed state when the
// elements differ. A change runs the field's command with a FieldChange, so
// it is one undo step; a colour being dragged is previewed through a gesture
// and committed once.
//
// Plain TypeScript over the editor, tested in Node; Properties.svelte draws it.

import { FRAME_TYPE, type ElementId, type Json } from "@galatsa/core";
import { typeSettings, type Label } from "@galatsa/extension-api";
import {
  documentSettings,
  elementFacts,
  frameFillers,
  readData,
  readFrameLook,
  type CommandOutcome,
  type ContributionId,
  type Control,
  type FieldChange,
  type FieldDefinition,
  type Gesture,
  type TextEditingState,
} from "@galatsa/extension-api/editing";
import type { Editor } from "../editor.ts";

export interface PropertyField {
  readonly key: string;
  readonly label: Label;
  readonly control: Control;
  readonly command: string;
  /** The elements the field is shown for. */
  readonly ids: readonly ElementId[];
  /** The value of the first element (the one shown when the values differ). */
  readonly value: Json;
  /** The elements' values differ. */
  readonly mixed: boolean;
  /** Shown, but its command would be refused (a locked element's position). */
  readonly disabled?: boolean;
  /** The heading it stands under (`FieldDefinition.section`), or none. */
  readonly section?: Label;
  /** Also shown over the element's text while it is edited (`FieldDefinition.textToolbar`). */
  readonly textToolbar?: boolean;
  /** Only for the text being edited (`FieldDefinition.whileEditing`): a text's size. */
  readonly whileEditing?: boolean;
}

export interface PropertySection {
  /** The element type id. */
  readonly type: string;
  readonly label: Label;
  readonly ids: readonly ElementId[];
  readonly fields: readonly PropertyField[];
  /** The type's commands as buttons under the fields (docs/adr/0023). */
  readonly actions: readonly PropertyAction[];
}

/** A button under a type's fields: a command run with `{ ids }`. */
export interface PropertyAction {
  readonly command: ContributionId;
  readonly label: Label;
  /** Whether the command would be accepted for the elements now. */
  readonly enabled: boolean;
}

/** The heading of the frames' section: a frame's type is core's, not an extension's. */
export const FRAME_SECTION_LABEL: Label = "editor:properties.frame";

/** More selected elements than this are not read for the panel (select all on a large canvas). */
export const PROPERTIES_LIMIT = 500;

/**
 * What the panel says when it shows no fields: nothing is selected (how to
 * get properties), more is selected than it reads, or what is selected has
 * no fields here (a frame, a group, an element of a missing extension).
 * Null when it shows fields.
 */
export function propertiesHint(
  editor: Editor,
  sections: readonly PropertySection[],
): "select" | "tooMany" | "noFields" | null {
  if (sections.length > 0) return null;
  const count = editor.selection.length;
  if (count === 0) return "select";
  return count > PROPERTIES_LIMIT ? "tooMany" : "noFields";
}

function same(a: Json, b: Json): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null)
    return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The panel's sections for the selection now; empty when nothing selected has fields. */
export function propertiesModel(editor: Editor): PropertySection[] {
  // While a text is edited in place it is outlined, not selected; its
  // properties are shown all the same.
  const editing = editor.services.text.current();
  const selection =
    editor.selection.length === 0 && editing !== null ? [editing.id] : editor.selection;
  return propertiesOf(editor, selection, editing);
}

/** The sections for these elements: one per element type that has fields or actions. */
export function propertiesOf(
  editor: Editor,
  selection: readonly ElementId[],
  editing: TextEditingState | null = null,
): PropertySection[] {
  if (selection.length === 0 || selection.length > PROPERTIES_LIMIT) return [];
  const ctx = { doc: editor.doc };
  const byType = new Map<string, { ids: ElementId[]; models: unknown[] }>();
  /** What fills the selected frames (a map): under the frames' own section. */
  const fillers = new Map<string, { ids: ElementId[]; models: unknown[] }>();
  const env = { doc: editor.doc, extensions: editor.host };
  for (const id of selection) {
    let type: string;
    let model: unknown;
    try {
      const facts = elementFacts(ctx, id);
      if (facts.type === FRAME_TYPE) {
        // A frame's type is core's; its fields are read from its look (docs/adr/0022).
        type = FRAME_TYPE;
        model = readFrameLook(readData(ctx, id));
        for (const filler of frameFillers(env, id)) {
          const list = fillers.get(filler.type.id) ?? { ids: [], models: [] };
          list.ids.push(filler.id);
          list.models.push(filler.model);
          fillers.set(filler.type.id, list);
        }
      } else {
        const registered = editor.host.elementType(facts.type);
        if (registered?.editing === undefined) continue;
        type = registered.id;
        model = registered.view.read(
          readData(ctx, id),
          facts.typeVersion,
          () => {},
          typeSettings(registered.view, documentSettings(ctx)),
        );
      }
    } catch {
      continue;
    }
    const entry = byType.get(type);
    if (entry === undefined) byType.set(type, { ids: [id], models: [model] });
    else {
      entry.ids.push(id);
      entry.models.push(model);
    }
  }
  // Together with maps selected by themselves.
  for (const [type, { ids, models }] of fillers) {
    const entry = byType.get(type);
    byType.delete(type);
    byType.set(type, {
      ids: [...(entry?.ids ?? []), ...ids],
      models: [...(entry?.models ?? []), ...models],
    });
  }
  const sections: PropertySection[] = [];
  for (const [type, { ids, models }] of byType) {
    const label =
      type === FRAME_TYPE
        ? FRAME_SECTION_LABEL
        : editor.host.elementType(type)!.view.label;
    const fields: PropertyField[] = [];
    // The text being edited, where the section is for it alone.
    const text =
      editing !== null && ids.length === 1 && ids[0] === editing.id ? editing : null;
    for (const field of editor.host.properties(type, editor.mode)) {
      const shown = readField(field, models, text);
      if (shown !== null) fields.push({ ...describe(field, ctx), ids, ...shown });
    }
    const actions =
      type === FRAME_TYPE
        ? []
        : actionsOf(editor, editor.host.elementType(type)!.editing?.actions ?? [], ids);
    if (fields.length > 0 || actions.length > 0)
      sections.push({ type, label, ids, fields, actions });
  }
  return sections;
}

/** The type's commands offered in the mode, as buttons for these elements. */
function actionsOf(
  editor: Editor,
  commands: readonly ContributionId[],
  ids: readonly ElementId[],
): PropertyAction[] {
  const env = editor.environment();
  const args = { ids: [...ids] };
  const out: PropertyAction[] = [];
  for (const command of commands) {
    const entry = editor.host.commands.get(command);
    if (entry === undefined || !editor.host.commands.isVisible(command, env)) continue;
    out.push({
      command,
      label: entry.definition.label,
      enabled: editor.isEnabled(command, args),
    });
  }
  return out;
}

/** Runs a type's command for the elements of its section. */
export function runAction(
  editor: Editor,
  section: PropertySection,
  action: PropertyAction,
): CommandOutcome {
  return editor.run(action.command, { ids: [...section.ids] });
}

function describe(field: FieldDefinition<unknown>, ctx: { readonly doc: Editor["doc"] }) {
  return {
    key: field.key,
    label: field.label,
    control: controlOf(field, ctx),
    command: field.command,
    ...(field.section !== undefined ? { section: field.section } : {}),
    ...(field.textToolbar === true ? { textToolbar: true } : {}),
    ...(field.whileEditing === true ? { whileEditing: true } : {}),
  };
}

/**
 * A field's control as it is shown now: a select whose choices are the
 * document's (`FieldDefinition.options`) with those, and with the control's
 * own where they cannot be read.
 */
export function controlOf(
  field: Pick<FieldDefinition<unknown>, "control" | "options">,
  ctx: { readonly doc: Editor["doc"] },
): Control {
  if (field.control.kind !== "select" || field.options === undefined)
    return field.control;
  try {
    return { kind: "select", options: field.options(ctx) };
  } catch {
    return field.control;
  }
}

/** Fields under one heading of a section (or none, for those at the top). */
export interface FieldGroup {
  readonly section: Label | null;
  readonly fields: readonly PropertyField[];
}

/**
 * A section's fields by heading (docs/adr/0047): those without one first,
 * then each heading in the order of its first field.
 */
export function fieldGroups(fields: readonly PropertyField[]): FieldGroup[] {
  const top: PropertyField[] = [];
  const by = new Map<Label, PropertyField[]>();
  for (const field of fields) {
    if (field.section === undefined) top.push(field);
    else {
      const list = by.get(field.section);
      if (list === undefined) by.set(field.section, [field]);
      else list.push(field);
    }
  }
  return [
    ...(top.length > 0 ? [{ section: null, fields: top }] : []),
    ...[...by].map(([section, list]) => ({ section, fields: list })),
  ];
}

/**
 * The key a folded part of the panel is remembered by (`FOLDED_SECTIONS_SETTING`):
 * an element type's section, or a heading in it.
 */
export function foldKey(type: string, section: Label | null = null): string {
  return section === null ? type : `${type}/${section}`;
}

/** The field's value over the models, or null when it does not apply to all of them. */
function readField(
  field: FieldDefinition<unknown>,
  models: readonly unknown[],
  text: TextEditingState | null = null,
): { value: Json; mixed: boolean } | null {
  try {
    if (field.applies !== undefined && !models.every((m) => field.applies!(m)))
      return null;
    // Only for the text being edited (docs/adr/0070-character-sizes.md).
    if (field.whileEditing === true && (text === null || models.length !== 1))
      return null;
    if (text !== null && field.textValue !== undefined && models.length === 1)
      return {
        value: field.textValue(models[0], text),
        mixed: field.textMixed?.(models[0], text) ?? false,
      };
    const values = models.map((m) => field.get(m));
    const first = values[0] ?? null;
    return { value: first, mixed: values.some((v) => !same(v, first)) };
  } catch {
    return null;
  }
}

/** Runs the field's command with the new value: one undo step. */
export function changeField(
  editor: Editor,
  field: PropertyField,
  value: Json,
): CommandOutcome {
  const change: FieldChange = { ids: [...field.ids], key: field.key, value };
  return editor.run(field.command, change);
}

/**
 * A continuous change (a colour being dragged): `preview` shows each value
 * without changing the document, `commit` runs the field's command once with
 * the last value, `cancel` drops it.
 */
export class FieldGesture {
  readonly #editor: Editor;
  readonly #field: PropertyField;
  #gesture: Gesture | null = null;
  #last: Json | undefined;

  constructor(editor: Editor, field: PropertyField) {
    this.#editor = editor;
    this.#field = field;
  }

  preview(value: Json): void {
    this.#last = value;
    this.#gesture ??= this.#editor.host.commands.beginGesture(this.#editor.environment());
    if (!this.#gesture.active) return;
    const changes: { [id: ElementId]: { data: { [key: string]: Json } } } = {};
    for (const id of this.#field.ids)
      changes[id] = { data: { [this.#field.key]: value } };
    this.#gesture.preview(changes);
  }

  commit(value?: Json): CommandOutcome | null {
    const final = value ?? this.#last;
    const gesture = this.#gesture;
    this.#gesture = null;
    if (final === undefined) {
      gesture?.cancel();
      return null;
    }
    const change: FieldChange = {
      ids: [...this.#field.ids],
      key: this.#field.key,
      value: final,
    };
    if (gesture === null || !gesture.active)
      return this.#editor.run(this.#field.command, change);
    return gesture.commit(this.#field.command, change);
  }

  cancel(): void {
    this.#gesture?.cancel();
    this.#gesture = null;
  }
}

/**
 * The colour being dragged in a colour picker: one gesture, for one field of
 * one selection. A preview for another field or other elements drops the
 * one before (it is never committed to elements it was not made for), and
 * so does `keepOnly` when the field is no longer shown (the selection
 * changed); a picker closed without a choice is dropped with `cancel`. Until
 * it is committed or dropped, the gesture holds the editor's commands back
 * (docs/adr/0005, section 4.7), so it must never be left open.
 */
export class ColorDrag {
  readonly #editor: Editor;
  #current: { readonly key: string; readonly gesture: FieldGesture } | null = null;

  constructor(editor: Editor) {
    this.#editor = editor;
  }

  /** A field of these elements, through this command. */
  static keyOf(field: PropertyField): string {
    return JSON.stringify([field.command, field.key, field.ids]);
  }

  /** Whether a colour is being dragged. */
  get active(): boolean {
    return this.#current !== null;
  }

  preview(field: PropertyField, value: Json): void {
    const key = ColorDrag.keyOf(field);
    if (this.#current !== null && this.#current.key !== key) this.cancel();
    this.#current ??= { key, gesture: new FieldGesture(this.#editor, field) };
    this.#current.gesture.preview(value);
  }

  /** The colour chosen: one undo step, on the elements the field is for now. */
  commit(field: PropertyField, value: Json): CommandOutcome | null {
    const current = this.#current;
    this.#current = null;
    if (current !== null && current.key === ColorDrag.keyOf(field))
      return current.gesture.commit(value);
    current?.gesture.cancel();
    return changeField(this.#editor, field, value);
  }

  /** Drops the colour being dragged: nothing is written. */
  cancel(): void {
    this.#current?.gesture.cancel();
    this.#current = null;
  }

  /** Drops the colour being dragged unless its field is among these. */
  keepOnly(fields: Iterable<PropertyField>): void {
    if (this.#current === null) return;
    for (const field of fields) if (ColorDrag.keyOf(field) === this.#current.key) return;
    this.cancel();
  }
}
