// SPDX-License-Identifier: GPL-3.0-or-later

// Where each command of a mode is reached, with the mouse and with the
// keyboard (docs/adr/0026). Built from the command registry and the extension
// host, and from the places of the editor's own interface that run commands
// (the context menus, the toolbar's undo and redo, the zoom buttons, the
// properties panel, the background dialog). A test of the whole program goes
// through every command of quick mode with it.
//
// The places, and how they are reached:
//
// - a shortcut: the keyboard;
// - the command search (command-search.ts): the keyboard;
// - a toolbar button, the toolbar over the selection, a context menu (on the
//   selection, or on empty canvas; Shift+F10 or the menu key opens it from
//   the keyboard), a field or a button of the properties panel or of a panel
//   of fields, the zoom buttons, the editor's dialogs: the mouse and the
//   keyboard (Tab reaches them);
// - a tool that runs the command (`ToolDefinition.commands`): the mouse,
//   and the keyboard where the tool has a shortcut (Enter then does what a
//   click in the middle of the visible area does);
// - a custom panel whose controls run it (`PanelDefinition.commands`): the
//   mouse and the keyboard;
// - a follow-up (`follows`): wherever the command it follows is reached.

import type { ContributionId, Mode } from "@galatsa/extension-api";
import type { EditorHost } from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import {
  ADD_BACKGROUND_IMAGE,
  DETACH_BACKGROUND,
  SET_BACKGROUND,
  SET_PALETTE_COLOR,
} from "./background.ts";
import { MENU_COMMANDS } from "./context-menu.ts";
import { NAVIGATION } from "./navigation.ts";
import { SHELL } from "./shell-commands.ts";
import { searchable, typeActionsOf } from "./ui/command-search.ts";

/** A place a command is reached from. */
export interface Reach {
  readonly place: string;
  readonly mouse: boolean;
  readonly keyboard: boolean;
}

export interface ReachProblem {
  readonly command: ContributionId;
  readonly mouse: boolean;
  readonly keyboard: boolean;
  readonly places: readonly Reach[];
}

const BOTH = { mouse: true, keyboard: true };

/**
 * Commands the editor's own interface runs, other than through the menus:
 * the toolbar's undo and redo, the zoom buttons, the colour pickers' palette,
 * the background dialog, and the placement fields with the commands they run.
 */
const EDITOR_PLACES: readonly {
  readonly place: string;
  readonly commands: readonly ContributionId[];
}[] = [
  { place: "toolbar (undo and redo)", commands: [BASICS.undo, BASICS.redo] },
  // The toolbar's button saves as the command does.
  { place: "toolbar (save as a file)", commands: [SHELL.save] },
  // The toolbar's export menu runs it for the exporter chosen there, and
  // opens the list of image files.
  { place: "toolbar (export menu)", commands: [SHELL.export, SHELL.assets] },
  // The toolbar's stacked cards open the reusables' panel, which has a
  // button that takes from another presentation (docs/adr/0044).
  { place: "toolbar (reusables)", commands: [SHELL.reusables] },
  { place: "reusables panel", commands: [SHELL.takeFrom] },
  // The toolbar's clock opens the version history (docs/adr/0043).
  { place: "toolbar (version history)", commands: [SHELL.versions] },
  {
    place: "zoom buttons",
    commands: [NAVIGATION.zoomIn, NAVIGATION.zoomOut, NAVIGATION.viewAll],
  },
  { place: "colour picker (palette)", commands: [SET_PALETTE_COLOR] },
  {
    place: "background dialog",
    commands: [SET_BACKGROUND, ADD_BACKGROUND_IMAGE, DETACH_BACKGROUND, BASICS.delete],
  },
  {
    place: "properties panel (position and size)",
    commands: [SHELL.setPlacement, BASICS.move, BASICS.resize, BASICS.rotate],
  },
  // The browser's copy and paste events (Mod+C, Mod+V) and the context menu.
  { place: "clipboard", commands: [BASICS.copy, BASICS.paste] },
];

/** Every place each command offered in the mode is reached from. */
export function reachability(host: EditorHost, mode: Mode): Map<ContributionId, Reach[]> {
  const registry = host.commands;
  const commands = registry.list(mode);
  const out = new Map<ContributionId, Reach[]>(commands.map((c) => [c.id, []]));
  const add = (id: ContributionId, reach: Reach): void => {
    out.get(id)?.push(reach);
  };
  const keymap = registry.shortcuts(mode).map;
  const actions = typeActionsOf(host);
  for (const command of commands) {
    const d = command.definition;
    if ([...keymap.values()].includes(command.id))
      add(command.id, { place: "shortcut", mouse: false, keyboard: true });
    if (command.id !== SHELL.search && searchable(command, actions))
      // Its button in the toolbar opens it, and its list is scrolled and
      // clicked without typing: the mouse reaches it too.
      add(command.id, { place: "command search", mouse: true, keyboard: true });
    if (d.toolbar !== undefined) add(command.id, { place: "toolbar", ...BOTH });
    if (d.canvas !== undefined) add(command.id, { place: "canvas menu", ...BOTH });
    if (d.selectionToolbar !== undefined)
      add(command.id, { place: "toolbar over the selection", ...BOTH });
    if (d.selectionMenu !== undefined || MENU_COMMANDS.includes(command.id))
      add(command.id, { place: "context menu", ...BOTH });
    if (actions.has(command.id))
      add(command.id, { place: "properties (button)", ...BOTH });
  }
  // The properties panel's fields, and panels of fields.
  for (const view of host.elementViews()) {
    for (const field of host.properties(view.id, mode))
      add(field.command, { place: `properties (${view.id})`, ...BOTH });
  }
  for (const field of host.properties("core/frame", mode))
    add(field.command, { place: "properties (frame)", ...BOTH });
  for (const panel of host.panels(mode)) {
    const content = panel.definition.content;
    if (content.kind === "fields") {
      for (const field of content.fields)
        add(field.command, { place: `panel ${panel.id}`, ...BOTH });
      for (const id of content.actions ?? [])
        add(id, { place: `panel ${panel.id} (button)`, ...BOTH });
    }
    for (const id of panel.definition.commands ?? [])
      add(id, { place: `panel ${panel.id}`, ...BOTH });
  }
  // Tools: in the toolbar (the mouse); with a shortcut, from the keyboard.
  for (const tool of host.tools(mode)) {
    const keyboard = (tool.definition.shortcuts?.length ?? 0) > 0;
    for (const id of tool.definition.commands ?? [])
      add(id, { place: `tool ${tool.id}`, mouse: true, keyboard });
  }
  for (const { place, commands: ids } of EDITOR_PLACES)
    for (const id of ids) add(id, { place, ...BOTH });
  // Follow-ups: where what they follow is reached (repeated for chains).
  for (let round = 0; round < 4; round++)
    for (const command of commands) {
      const follows = command.definition.follows;
      if (follows === undefined) continue;
      const from = out.get(follows) ?? [];
      const own = out.get(command.id)!;
      for (const reach of from)
        if (!own.some((r) => r.place === `after ${follows}: ${reach.place}`))
          own.push({ ...reach, place: `after ${follows}: ${reach.place}` });
    }
  return out;
}

/** The commands of the mode not reached with the mouse, or not with the keyboard. */
export function unreached(host: EditorHost, mode: Mode): ReachProblem[] {
  const problems: ReachProblem[] = [];
  for (const [command, places] of reachability(host, mode)) {
    if (host.commands.get(command)?.definition.internal === true) continue;
    const mouse = places.some((p) => p.mouse);
    const keyboard = places.some((p) => p.keyboard);
    if (!mouse || !keyboard) problems.push({ command, mouse, keyboard, places });
  }
  return problems;
}
