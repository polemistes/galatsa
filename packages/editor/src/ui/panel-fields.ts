// SPDX-License-Identifier: GPL-3.0-or-later

// Panels of fields (docs/adr/0005, section 8; docs/adr/0023): a panel an
// extension describes as a list of fields, each read from the editor's
// command context and changed through a command, so every change is one undo
// step. FieldsPanel.svelte draws it in its column, with a button that closes
// it. A panel of the text styles is one ("Change the style …").
//
// Plain TypeScript over the editor, tested in Node.

import type { Json } from "@galatsa/core";
import type {
  CommandContext,
  CommandOutcome,
  ContributionId,
  Control,
  FieldChange,
  FieldDefinition,
  Label,
  PanelDefinition,
  Registered,
} from "@galatsa/extension-api/editing";
import { availableIn } from "@galatsa/extension-api/editing";
import type { Editor } from "../editor.ts";
import { controlOf } from "./properties.ts";

/** A field of a panel, with its value now. */
export interface PanelField {
  readonly key: string;
  readonly label: Label;
  readonly control: Control;
  readonly command: string;
  readonly value: Json;
}

/** The fields of a panel, or null for a panel of another kind. */
export function fieldsOf(
  panel: Registered<PanelDefinition>,
): readonly FieldDefinition<CommandContext>[] | null {
  const content = panel.definition.content;
  return content.kind === "fields" ? content.fields : null;
}

/**
 * The fields of a panel offered in the editor's mode, with their values read
 * from `context` (the panel's own extension's). A field whose value cannot
 * be read is left out.
 */
export function panelFields(
  editor: Editor,
  panel: Registered<PanelDefinition>,
  context: CommandContext,
): PanelField[] {
  const out: PanelField[] = [];
  for (const field of fieldsOf(panel) ?? []) {
    if (!availableIn(field.quick, editor.mode)) continue;
    try {
      if (field.applies !== undefined && !field.applies(context)) continue;
      out.push({
        key: field.key,
        label: field.label,
        control: controlOf(field, context),
        command: field.command,
        value: field.get(context),
      });
    } catch {
      // A field that cannot be read now is not shown.
    }
  }
  return out;
}

/** A button under a panel's fields (`actions` of a panel of fields). */
export interface PanelAction {
  readonly command: ContributionId;
  readonly label: Label;
  readonly enabled: boolean;
}

/** The buttons of a panel of fields offered in the editor's mode, with their state now. */
export function panelActions(
  editor: Editor,
  panel: Registered<PanelDefinition>,
): PanelAction[] {
  const content = panel.definition.content;
  if (content.kind !== "fields") return [];
  const env = editor.environment();
  const out: PanelAction[] = [];
  for (const command of content.actions ?? []) {
    const entry = editor.host.commands.get(command);
    if (entry === undefined || !editor.host.commands.isVisible(command, env)) continue;
    out.push({
      command,
      label: entry.definition.label,
      enabled: editor.isEnabled(command),
    });
  }
  return out;
}

/** Runs a panel field's command with the new value: one undo step. Not about elements. */
export function changePanelField(
  editor: Editor,
  field: PanelField,
  value: Json,
): CommandOutcome {
  const change: FieldChange = { ids: [], key: field.key, value };
  return editor.run(field.command, change);
}
