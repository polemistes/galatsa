// SPDX-License-Identifier: GPL-3.0-or-later

// The editor's extension host: the built-in basics extension first (the
// commands every element has, docs/adr/0005, section 12.1), then the built-in
// selection tool (docs/adr/0008; its tool is the first, so the default when the
// program names none), then the editor's navigation commands (navigation.ts),
// then the built-in transitions (viewing only: what a presentation plays
// between stops, docs/adr/0015), then the frame panel (rename.ts,
// docs/adr/0014), then the program's other extensions, and last the
// canvas's background and the palette (background.ts, docs/adr/0021), and the
// shell's commands: the command search, unlocking everything, position and
// size (shell-commands.ts, docs/adr/0026). The
// basics come first so that they keep
// their shortcuts when another extension claims the same one ("select all" in
// the selection sketch, say): the first registered keeps a shortcut. The
// selection tool gets keys before the navigation's shortcuts (the arrow keys
// nudge a selection; with nothing selected they move the view).

import type { Mode } from "@galatsa/extension-api";
import {
  EditorHost,
  type EditExtension,
  type FollowProblem,
  type LoadProblem,
  type ShortcutConflict,
  type ViewExtension,
} from "@galatsa/extension-api/editing";
import { basicsExtension } from "@galatsa/extension-basics";
import { selectExtension } from "@galatsa/extension-select";
import { transitionsExtension } from "@galatsa/extension-transitions";
import type { I18n } from "@galatsa/i18n";
import { storageMessages } from "@galatsa/storage";
import { editorMessages } from "./messages/index.ts";
import { navigationExtension } from "./navigation.ts";
import { canvasExtension } from "./background.ts";
import { framesExtension } from "./rename.ts";
import { shellExtension } from "./shell-commands.ts";

export interface LoadedExtensions {
  readonly host: EditorHost;
  /** Extensions left out, with why. */
  readonly problems: readonly LoadProblem[];
  /** Shortcuts two commands claim, per mode. */
  readonly conflicts: { readonly [mode in Mode]: readonly ShortcutConflict[] };
  /** Follow-up commands that name no command, or follow each other in a ring (for developers). */
  readonly followProblems: readonly FollowProblem[];
}

/** Registers the editor's own texts (and the storage layer's, which it shows). */
export function registerEditorMessages(i18n: I18n): void {
  i18n.register(editorMessages);
  i18n.register(storageMessages);
}

/** An editor host with the basics extension and `extensions` loaded. */
export function loadExtensions(
  i18n: I18n,
  extensions: readonly (ViewExtension | EditExtension)[],
): LoadedExtensions {
  registerEditorMessages(i18n);
  const host = new EditorHost({ i18n });
  const problems = host.load([
    basicsExtension,
    selectExtension,
    navigationExtension,
    transitionsExtension,
    framesExtension,
    ...extensions,
    // After the program's extensions, so that "Change the background …"
    // comes last in the canvas's menu and the toolbar.
    canvasExtension,
    // The shell's commands (docs/adr/0026): the command search's button
    // comes last in the toolbar before the Present button.
    shellExtension,
  ]);
  const followProblems = host.commands.followProblems();
  for (const problem of followProblems)
    console.warn(
      `${problem.command} follows ${problem.follows}: ${
        problem.problem === "unknown"
          ? "no such command"
          : "the follow-ups come back to it"
      }`,
    );
  return {
    host,
    problems,
    followProblems,
    conflicts: {
      quick: host.commands.shortcuts("quick").conflicts,
      advanced: host.commands.shortcuts("advanced").conflicts,
    },
  };
}
