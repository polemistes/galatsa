// SPDX-License-Identifier: GPL-3.0-or-later

// Running a command from one of the extension's panels. A command that cannot
// run, or fails, is told to the user in the editor's notice, never passed
// over in silence (docs/adr/0013).

import type { CommandContext } from "@galatsa/extension-api/editing";
import type { I18n } from "@galatsa/i18n";
import { ROUTES_COMMANDS } from "./commands.ts";

export function runCommand(
  context: CommandContext,
  i18n: I18n,
  id: string,
  args?: unknown,
): void {
  try {
    context.run(id, args);
  } catch (error) {
    console.error(error);
    const label = ROUTES_COMMANDS.get(id)?.label;
    context.services.notices.show("galatsa.routes:failed", {
      action: label === undefined ? id : i18n.t(label),
    });
  }
}

/**
 * Keeps the keyboard focus where it is when a button is pressed with the
 * mouse, so that the canvas keeps it (docs/adr/0013); a text field being
 * edited lets it go, so that its change is saved.
 */
export function keepFocus(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest("button") === null) return;
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
  event.preventDefault();
}
