// SPDX-License-Identifier: GPL-3.0-or-later

// What the command search offers (docs/adr/0026): the commands of the current
// mode that run the way a shortcut runs them, with the selection as their
// elements, and the tools, each with its shortcut; and which of them match
// what the user typed. Plain text search over the names in the user's
// language and the longer descriptions: no suggestions, no ranking by use.
//
// A command is offered when it has a shortcut, a toolbar button, a place on
// empty canvas, a button or an entry for the selection, a button among its
// element type's actions, an entry in the editor's own context menu, or
// `search` set. Commands that need arguments of their own (a move by an
// offset, a field's value) are not: their tool, panel or field reaches them.
// A command that is offered only on empty canvas runs there at the middle of
// the visible area.
// While a text is edited, only what runs without ending the editing is
// offered (undo, redo, zoom, the text's own commands, saving), and no tools.
// Paste pastes what the last copy in this editor left; it is greyed out
// when there is none.
//
// The exporters are offered too, each by its name: it opens the export
// dialog with that exporter chosen, as the toolbar's export menu does.
//
// Plain TypeScript over the editor, tested in Node; CommandSearch.svelte
// draws it.

import type { ContributionId, Label, Shortcut } from "@galatsa/extension-api";
import type { EditorHost, RegisteredCommand } from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import { MENU_COMMANDS } from "../context-menu.ts";
import type { Editor } from "../editor.ts";
import { SHELL } from "../shell-commands.ts";

export interface SearchEntry {
  /** An exporter opens the export dialog with it chosen (docs/adr/0031-export.md). */
  readonly kind: "command" | "tool" | "exporter";
  readonly id: ContributionId;
  readonly label: Label;
  /** The longer text, also searched. */
  readonly description: Label | null;
  /** The shortcut that reaches it in the current keyboard map, if any. */
  readonly shortcut: Shortcut | null;
  /** Whether it can run now (a tool always can be picked). */
  readonly enabled: boolean;
  /** Run as on empty canvas, at the middle of the visible area. */
  readonly atCanvas: boolean;
}

/** The commands element types offer as buttons under their fields (docs/adr/0023). */
export function typeActionsOf(host: EditorHost): Set<ContributionId> {
  const out = new Set<ContributionId>();
  for (const view of host.elementViews())
    for (const id of host.elementType(view.id)?.editing?.actions ?? []) out.add(id);
  return out;
}

/** Whether a command runs with the selection, as a shortcut runs it, from somewhere other than the canvas. */
function runsWithSelection(
  command: RegisteredCommand,
  actions: Set<ContributionId>,
): boolean {
  const d = command.definition;
  return (
    d.search === true ||
    (d.shortcuts?.length ?? 0) > 0 ||
    d.toolbar !== undefined ||
    d.selectionToolbar !== undefined ||
    d.selectionMenu !== undefined ||
    MENU_COMMANDS.includes(command.id) ||
    actions.has(command.id)
  );
}

/**
 * Whether the command search offers a command (in any mode that offers the
 * command): see the top of this file.
 */
export function searchable(
  command: RegisteredCommand,
  actions: Set<ContributionId>,
): boolean {
  if (command.id === SHELL.search) return false;
  return runsWithSelection(command, actions) || command.definition.canvas !== undefined;
}

/** The shortcut of each command and tool in the current keyboard map: the first one it kept. */
function shortcutsOf(editor: Editor): Map<ContributionId, Shortcut> {
  const out = new Map<ContributionId, Shortcut>();
  for (const [shortcut, target] of editor.keymap())
    if (!out.has(target.id)) out.set(target.id, shortcut);
  return out;
}

/** The middle of the visible area, as a place on empty canvas. */
function middle(editor: Editor) {
  const { width, height } = editor.screen;
  return editor.canvasPlace({ x: width / 2, y: height / 2 });
}

/**
 * Everything the search offers now, in the order of the registry, then the
 * tools, then the exporters.
 */
export function searchEntries(editor: Editor): SearchEntry[] {
  const env = editor.environment();
  const registry = editor.host.commands;
  const shortcuts = shortcutsOf(editor);
  const actions = typeActionsOf(editor.host);
  const ids = editor.selection;
  const args = ids.length > 0 ? { ids: [...ids] } : undefined;
  const out: SearchEntry[] = [];
  // While a text is edited, what runs without ending it (docs/adr/0026).
  const editing = editor.textEdit.id !== null;
  for (const command of registry.list(editor.mode)) {
    if (!searchable(command, actions) || !registry.isVisible(command.id, env)) continue;
    if (editing && !editor.textEdit.allows(command.id)) continue;
    const atCanvas = !runsWithSelection(command, actions);
    let enabled: boolean;
    if (atCanvas)
      enabled = editor.isEnabled(
        command.id,
        editor.canvasArgs(command.id, middle(editor)),
      );
    // Whether the clipboard holds something is not known without reading
    // it, as in the context menu.
    else if (command.id === BASICS.paste)
      enabled = editor.hasClipboard && !registry.gestureActive(env);
    else enabled = editor.isEnabled(command.id, args);
    out.push({
      kind: "command",
      id: command.id,
      label: command.definition.label,
      description: command.definition.description ?? null,
      shortcut: shortcuts.get(command.id) ?? null,
      enabled,
      atCanvas,
    });
  }
  if (!editing)
    for (const tool of editor.tools.available().filter((t) => !t.definition.unlisted))
      out.push({
        kind: "tool",
        id: tool.id,
        label: tool.definition.label,
        description: tool.definition.description ?? null,
        shortcut: shortcuts.get(tool.id) ?? null,
        enabled: true,
        atCanvas: false,
      });
  // The exporters, each as the export menu offers it: the dialog, with it chosen.
  if (!editing) {
    const exporting = editor.isEnabled(SHELL.export, {});
    for (const exporter of editor.host.exporters(editor.mode))
      out.push({
        kind: "exporter",
        id: exporter.id,
        label: exporter.definition.label,
        description: exporter.definition.description ?? null,
        shortcut: null,
        enabled: exporting,
        atCanvas: false,
      });
  }
  return out;
}

/** Text folded for matching: lower case, without accents (é is e, å is a). */
export function fold(text: string): string {
  return text.toLocaleLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

/**
 * The entries that match a query, best first: every word of the query must
 * be in the name or the description. Names that start with the query come
 * first, then names with a word that starts with it, then other names, then
 * descriptions; within each, what can run now before what cannot, and
 * otherwise the order of `entries`. An empty query keeps every entry.
 */
export function filterEntries(
  entries: readonly SearchEntry[],
  query: string,
  text: (label: Label) => string,
): SearchEntry[] {
  const q = fold(query.trim());
  const words = q.split(/\s+/u).filter((w) => w !== "");
  const ranked: { entry: SearchEntry; rank: number; index: number }[] = [];
  entries.forEach((entry, index) => {
    const name = fold(text(entry.label));
    const about = entry.description === null ? "" : fold(text(entry.description));
    let rank: number;
    if (words.length === 0) rank = 0;
    else if (words.every((w) => name.includes(w)))
      rank = name.startsWith(q)
        ? 0
        : name.split(/[\s\-–—/(]+/u).some((w) => w.startsWith(words[0]!))
          ? 1
          : 2;
    else if (words.every((w) => name.includes(w) || about.includes(w))) rank = 3;
    else return;
    ranked.push({ entry, rank: rank * 2 + (entry.enabled ? 0 : 1), index });
  });
  ranked.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return ranked.map((r) => r.entry);
}

/**
 * Runs an entry: picks the tool, or runs the command as a shortcut does (on
 * empty canvas at the middle of the visible area when that is where it is
 * offered). False when it was not run.
 */
export function runEntry(editor: Editor, entry: SearchEntry): boolean {
  if (!entry.enabled) return false;
  if (entry.kind === "tool") return editor.tools.select(entry.id);
  if (entry.kind === "exporter")
    return editor.run(SHELL.export, { exporter: entry.id }).ok;
  if (entry.atCanvas) return editor.runCanvasAction(entry.id, middle(editor)).ok;
  return editor.runFromShortcut(entry.id).ok;
}
