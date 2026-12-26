// SPDX-License-Identifier: GPL-3.0-or-later

// What the toolbar shows (docs/adr/0016), built from the extension host and
// the command registry in the current mode, so that tools and commands other
// extensions add appear without a change here:
//
// - the tools, grouped by their `group`, in activation order; in advanced
//   mode a group of several tools is one button showing the last one used,
//   with a menu of them all (docs/adr/0047), and in quick mode too where a
//   tool of the group asks for it (`folded`, docs/adr/0062);
// - the Insert menu: the tools that ask for it (`insert`) and inserting a
//   file, in advanced mode, or in quick mode once a tool of that mode asks
//   for it (docs/adr/0047);
// - undo and redo: the basics' commands, whose buttons belong to the editor
//   (docs/adr/0005, section 12.1);
// - every command with a `toolbar` group, by group;
// - the ways to present: the commands of the toolbar group "present", drawn
//   as one "Present" button with a menu at the end of the bar (docs/adr/0018);
// - the switch between quick and advanced mode, by the settings.
//
// Plain TypeScript over the editor, so it is tested in Node; Toolbar.svelte
// draws it.

import type { ContributionId, Label, Shortcut } from "@galatsa/extension-api";
import { BASICS } from "@galatsa/extension-basics";
import type { Editor } from "../editor.ts";
import { MODE_GROUP, SHELL } from "../shell-commands.ts";
import type { Platform } from "../keymap.ts";
import { iconPath } from "./icons.ts";

export interface ToolbarButton {
  readonly kind: "tool" | "command";
  readonly id: ContributionId;
  readonly label: Label;
  /** The longer text of a command or a tool, for its tooltip. */
  readonly description: Label | null;
  /** The icon's SVG path. */
  readonly icon: string;
  /** The shortcut that reaches it in the current mode, if any. */
  readonly shortcut: Shortcut | null;
  readonly enabled: boolean;
  /** For a tool: whether it is the current one; for a toggle: whether it is on. */
  readonly pressed: boolean | null;
}

export interface ToolbarGroup {
  readonly key: string;
  readonly buttons: readonly ToolbarButton[];
  /**
   * For a group of several tools in advanced mode: the one its button shows
   * (the current tool if it is one of them, else the last one used, else the
   * first), the others being in its menu. Null where every button is shown.
   */
  readonly shown: ToolbarButton | null;
}

export interface ToolbarModel {
  readonly tools: readonly ToolbarGroup[];
  /**
   * The Insert menu's tools; the toolbar adds "From a file…" to it, in
   * place of the image button. Null where there is no Insert menu.
   */
  readonly insert: { readonly tools: readonly ToolbarButton[] } | null;
  /** The switch between quick and advanced mode, pressed in advanced mode. */
  readonly mode: ToolbarButton | null;
  readonly history: ToolbarGroup | null;
  readonly commands: readonly ToolbarGroup[];
  /** The ways to present, the first being what the "Present" button does. */
  readonly present: readonly ToolbarButton[];
  /** The shortcut that saves as the save button does (docs/adr/0026), for its tooltip. */
  readonly saveShortcut: Shortcut | null;
}

/**
 * The toolbar group of the commands that start a presentation. They are not
 * buttons of their own: the first is the "Present" button at the end of the
 * bar, and all of them are its menu.
 */
export const PRESENT_GROUP = "present";

/** The shortcut of each command and tool in the current keyboard map: the first one it kept. */
function shortcutsOf(editor: Editor): Map<ContributionId, Shortcut> {
  const out = new Map<ContributionId, Shortcut>();
  for (const [shortcut, target] of editor.keymap())
    if (!out.has(target.id)) out.set(target.id, shortcut);
  return out;
}

/**
 * The toolbar of the editor now. `lastTools` is the tool last used in each
 * group of tools, by group key, for the groups that are one button in
 * advanced mode.
 */
export function toolbarModel(
  editor: Editor,
  lastTools: { readonly [group: string]: string } = {},
): ToolbarModel {
  const shortcuts = shortcutsOf(editor);
  const current = editor.tools.current;
  const advanced = editor.mode === "advanced";

  const tools = new Map<string, ToolbarButton[]>();
  /** Groups that are one button in quick mode too (`ToolDefinition.folded`). */
  const folded = new Set<string>();
  const insertTools: ToolbarButton[] = [];
  for (const tool of editor.tools.available()) {
    if (tool.definition.unlisted === true) continue;
    const group = tool.definition.group ?? `tool:${tool.id}`;
    const button: ToolbarButton = {
      kind: "tool",
      id: tool.id,
      label: tool.definition.label,
      description: tool.definition.description ?? null,
      icon: iconPath(tool.definition.icon, tool.id),
      shortcut: shortcuts.get(tool.id) ?? null,
      enabled: true,
      pressed: tool.id === current,
    };
    if (tool.definition.insert === true) {
      insertTools.push(button);
      continue;
    }
    if (tool.definition.folded === true) folded.add(group);
    const list = tools.get(group);
    if (list === undefined) tools.set(group, [button]);
    else list.push(button);
  }

  const env = editor.environment();
  const registry = editor.host.commands;
  const args = commandArgs(editor);
  const commandButton = (id: ContributionId): ToolbarButton | null => {
    const entry = registry.get(id);
    if (entry === undefined || !registry.isVisible(id, env)) return null;
    const definition = entry.definition;
    return {
      kind: "command",
      id,
      label: definition.label,
      description: definition.description ?? null,
      icon: iconPath(definition.icon, id),
      shortcut: shortcuts.get(id) ?? null,
      enabled: editor.isEnabled(id, args),
      pressed: definition.active === undefined ? null : registry.isActive(id, env),
    };
  };

  const historyButtons = [BASICS.undo, BASICS.redo]
    .map(commandButton)
    .filter((b): b is ToolbarButton => b !== null);

  const commands: ToolbarGroup[] = [];
  let present: ToolbarButton[] = [];
  let mode: ToolbarButton | null = null;
  for (const { group, commands: list } of registry.toolbar(editor.mode)) {
    const buttons = list
      .map((entry) => commandButton(entry.id))
      .filter((b): b is ToolbarButton => b !== null);
    if (group === PRESENT_GROUP) present = buttons;
    else if (group === MODE_GROUP) mode = buttons[0] ?? null;
    else if (buttons.length > 0)
      commands.push({ key: `commands:${group}`, buttons, shown: null });
  }

  return {
    tools: [...tools].map(([key, buttons]) => ({
      key: `tools:${key}`,
      buttons,
      shown:
        (advanced || folded.has(key)) && buttons.length > 1
          ? (buttons.find((b) => b.pressed === true) ??
            buttons.find((b) => b.id === lastTools[`tools:${key}`]) ??
            buttons[0]!)
          : null,
    })),
    insert: advanced || insertTools.length > 0 ? { tools: insertTools } : null,
    mode,
    history:
      historyButtons.length > 0
        ? { key: "history", buttons: historyButtons, shown: null }
        : null,
    commands,
    present,
    saveShortcut: shortcuts.get(SHELL.save) ?? null,
  };
}

/**
 * How many of the toolbar's groups stand in the bar, in order, the rest
 * going in the "More" menu (docs/adr/0047): as many as fit in `available`
 * pixels, leaving room for the "More" button (`more` wide) when not all do.
 * `widths` are the groups' widths with the space before each.
 */
export function fitGroups(
  widths: readonly number[],
  available: number,
  more: number,
): number {
  const total = widths.reduce((sum, w) => sum + w, 0);
  if (total <= available) return widths.length;
  let used = more;
  let count = 0;
  for (const width of widths) {
    if (used + width > available) break;
    used += width;
    count++;
  }
  return count;
}

/** The arguments a toolbar button runs its command with: the selection, as a shortcut does. */
function commandArgs(editor: Editor): { ids: string[] } | undefined {
  const ids = editor.selection;
  return ids.length > 0 ? { ids: [...ids] } : undefined;
}

/** What a press on a toolbar button does: picks the tool, or runs the command. */
export function pressButton(editor: Editor, button: ToolbarButton): void {
  if (button.kind === "tool") editor.tools.select(button.id);
  else editor.runFromShortcut(button.id);
}

/** Message keys of the key names shown in tooltips. */
const KEY_NAMES: { readonly [key: string]: string } = {
  Delete: "editor:key.delete",
  Backspace: "editor:key.backspace",
  Enter: "editor:key.enter",
  Escape: "editor:key.escape",
  Tab: "editor:key.tab",
  " ": "editor:key.space",
  ArrowLeft: "editor:key.left",
  ArrowRight: "editor:key.right",
  ArrowUp: "editor:key.up",
  ArrowDown: "editor:key.down",
  PageUp: "editor:key.pageUp",
  PageDown: "editor:key.pageDown",
  Home: "editor:key.home",
  End: "editor:key.end",
};

/** Keys macOS marks with a symbol, as its menus do (the delete key is Backspace). */
const MAC_KEYS: { readonly [key: string]: string } = {
  Backspace: "⌫",
  Delete: "⌦",
  Enter: "↩",
  Tab: "⇥",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
};

const MAC_MODIFIERS: { readonly [mod: string]: string } = {
  Mod: "⌘",
  Meta: "⌘",
  Ctrl: "⌃",
  Alt: "⌥",
  Shift: "⇧",
};

const MODIFIER_NAMES: { readonly [mod: string]: string } = {
  Mod: "editor:key.ctrl",
  Ctrl: "editor:key.ctrl",
  Alt: "editor:key.alt",
  Shift: "editor:key.shift",
  Meta: "editor:key.meta",
};

/**
 * A shortcut as the keys are marked: "Ctrl+Shift+Z" on Windows and Linux,
 * "⇧⌘Z" on macOS, where the arrows, the delete keys and Return are symbols
 * too ("⌥↑"). `t` looks up the names of keys.
 */
export function shortcutText(
  shortcut: Shortcut,
  platform: Platform,
  t: (key: string) => string,
): string {
  const parts = shortcut.split("+");
  if (shortcut.endsWith("++")) parts.splice(parts.length - 2, 2, "+");
  const key = parts.pop() ?? "";
  const named = KEY_NAMES[key];
  const keyText = named !== undefined ? t(named) : key.toUpperCase();
  if (platform.mac) {
    const symbol = MAC_KEYS[key];
    // macOS writes its modifiers in the order ⌃⌥⇧⌘.
    const order = ["Ctrl", "Alt", "Shift", "Mod", "Meta"];
    const sorted = [...parts].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return sorted.map((m) => MAC_MODIFIERS[m] ?? m).join("") + (symbol ?? keyText);
  }
  return [...parts.map((m) => t(MODIFIER_NAMES[m] ?? m)), keyText].join("+");
}
