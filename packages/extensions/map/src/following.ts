// SPDX-License-Identifier: GPL-3.0-or-later

// Whether what is drawn on a map follows its lines
// (docs/adr/0085-following-lines-on-a-map.md): the user's choice, which is a setting
// of the program and not of the presentation, and what the tool finds as it is used,
// which the panel over the canvas says (FollowPanel.svelte).

import { roots } from "@galatsa/core/ydoc";
import {
  defineCommand,
  type CommandContext,
  type EditorServices,
} from "@galatsa/extension-api/editing";
import { SHAPE_EXTENSION, SHAPE_PEN_TOOL } from "@galatsa/extension-shape";
import { DRAW_AREA_TOOL, mapOf } from "./commands.ts";
import { MAP_TYPE } from "./model.ts";
import { MAP_EXTENSION, mapLabel } from "./view.ts";

export const FOLLOW_SETTING = `${MAP_EXTENSION}.follow`;

export const isFollowing = (settings: Pick<EditorServices["settings"], "get">): boolean =>
  settings.get(FOLLOW_SETTING) !== false;

/** The tools that draw point by point, and so can go along a line. */
const TOOLS: readonly string[] = [
  SHAPE_PEN_TOOL,
  `${SHAPE_EXTENSION}/front`,
  DRAW_AREA_TOOL,
];

/** Whether something is drawn point by point where there is a map. */
export function canFollow({
  doc,
  extensions,
  services,
}: Pick<CommandContext, "doc" | "extensions" | "services">): boolean {
  const { tools, scene, selection } = services;
  const tool = tools.current();
  if (tool === null || !TOOLS.includes(tool)) return false;
  return (
    mapOf({ doc, extensions }, selection.get()) !== null ||
    scene.visible().some((id) => roots(doc).elements.get(id)?.get("type") === MAP_TYPE)
  );
}

/** Turns it on and off. No undo step: it is a choice of how to draw. */
export const followLines = defineCommand<unknown, boolean>({
  name: "follow-lines",
  label: mapLabel("follow"),
  description: mapLabel("follow.description"),
  quick: true,
  search: true,
  undoable: false,
  visible: canFollow,
  active: ({ services }) => isFollowing(services.settings),
  execute({ services: { settings } }) {
    const isOn = !isFollowing(settings);
    settings.set(FOLLOW_SETTING, isOn);
    for (const listener of listeners) listener();
    return isOn;
  },
});

/**
 * "reading": the lines are not there yet. "failed": they cannot be read. "along": a
 * click now follows a line; "straight": it does not, since no line leads there.
 */
export type Following = "ready" | "reading" | "failed" | "along" | "straight";

let now: Following = "ready";
const listeners = new Set<() => void>();

export const following = (): Following => now;

export function noteFollowing(is: Following): void {
  if (is === now) return;
  now = is;
  for (const listener of listeners) listener();
}

export function onFollowing(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
