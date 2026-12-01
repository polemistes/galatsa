// SPDX-License-Identifier: GPL-3.0-or-later

// Commands of the editor shell, as an extension built into the editor
// (docs/adr/0026):
//
// - Search for a command (Mod+K, and a button in the toolbar): opens the
//   command search, where a command is found by typing part of its name.
// - Save as a file (Mod+S): what the toolbar's save button does, from the
//   keyboard, instead of the browser saving the web page.
// - Unlock everything: every locked element of the presentation is unlocked,
//   as one undo step. A locked element cannot be selected with a click, so
//   this is how the keyboard reaches what the padlock and the context menu
//   reach with the mouse.
// - Set a place, a size or a turn: the command of the properties panel's
//   fields for position, size and rotation. It runs the basics' move, resize
//   and rotate for each element, so it is one undo step and refused where
//   they are (a locked element, a type that may not be resized).
//
// Positions are in the space of the container the user sees an element in
// (the nearest frame or group that is not gone, or the canvas), never in
// root space: deep in a frame, root-space numbers lose the precision the
// element needs (docs/adr/0009).

import {
  GROUP_TYPE,
  Resolver,
  isBackgroundEnvelope,
  type ElementId,
} from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import { EXTENSION_API_VERSION, messageKey, type Label } from "@galatsa/extension-api";
import {
  CommandError,
  defineCommand,
  defineEditExtension,
  defineViewExtension,
  type CommandContext,
  type EditExtension,
  type FieldChange,
} from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import type { BundleKey } from "@galatsa/i18n";
import { editorMessages } from "./messages/index.ts";

/** The id: its labels are in the editor's message namespace ("editor"), a prefix of it. */
export const SHELL_EXTENSION = "editor.shell";

/** Command ids. */
export const SHELL = {
  search: `${SHELL_EXTENSION}/search`,
  unlockAll: `${SHELL_EXTENSION}/unlock-all`,
  setPlacement: `${SHELL_EXTENSION}/set-placement`,
  save: `${SHELL_EXTENSION}/save`,
} as const;

/**
 * A request to save the presentation as a file, through the panel service:
 * the editor's interface, which has the open document, saves it and closes
 * the request.
 */
export const SAVE_REQUEST = `${SHELL_EXTENSION}/save-request`;

/** The command search, opened and closed through the panel service. */
export const COMMAND_SEARCH = `${SHELL_EXTENSION}/command-search`;

/** The keys of the placement fields. */
export const PLACEMENT_KEYS = ["x", "y", "w", "h", "rotation"] as const;
export type PlacementKey = (typeof PLACEMENT_KEYS)[number];

function label(key: BundleKey<typeof editorMessages>): Label {
  return messageKey(editorMessages, key);
}

/** Where an element stands, how big it is and how it is turned, as the user sees it. */
export interface Placement {
  /** The container whose space `x` and `y` are in: the nearest not gone, or null for the canvas. */
  readonly space: ElementId | null;
  /** The top left corner before turning (for a group, of its bounds). */
  readonly x: number;
  readonly y: number;
  /** The size (for a group, of its bounds: a group is scaled, keeping proportions). */
  readonly w: number;
  readonly h: number;
  /** In degrees, from 0 up to 360; absent for a group, which does not turn. */
  readonly rotation?: number;
  /** A group: its size is changed by scaling what is in it. */
  readonly group: boolean;
}

/** The placement of an element, or null when it has none (gone, or an empty group). */
export function placementOf(r: Resolver, id: ElementId): Placement | null {
  const element = r.get(id);
  if (element === undefined || r.isGone(id)) return null;
  const space = r.logicalParentOf(id);
  if (element.type === GROUP_TYPE) {
    const bounds = r.boundsIn(id, space);
    return bounds === null
      ? null
      : { space, x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h, group: true };
  }
  const at = r.positionIn(id, space);
  const size = element.size ?? { w: 0, h: 0 };
  return {
    space,
    x: at.x,
    y: at.y,
    w: size.w,
    h: size.h,
    rotation: normalDegrees(((element.rot ?? 0) * 180) / Math.PI),
    group: false,
  };
}

/** An angle in degrees, from 0 up to 360. */
export function normalDegrees(degrees: number): number {
  const turned = degrees % 360;
  const out = turned < 0 ? turned + 360 : turned;
  // 359.9999999 from a turn stored in radians is 360, which is 0.
  return Math.abs(out - 360) < 1e-9 ? 0 : out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A placement change, read; undefined when it is not one. */
function readChange(
  args: unknown,
): { ids: ElementId[]; key: PlacementKey; value: number } | undefined {
  if (!isRecord(args)) return undefined;
  const { ids, key, value } = args as Partial<FieldChange>;
  if (!Array.isArray(ids) || ids.length === 0) return undefined;
  if (!ids.every((id) => typeof id === "string")) return undefined;
  if (!PLACEMENT_KEYS.includes(key as PlacementKey)) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if ((key === "w" || key === "h") && value < 0) return undefined;
  return { ids: [...new Set(ids)], key: key as PlacementKey, value };
}

/** The command and arguments that give one element the value, or null when it has it already. */
export function placementStep(
  r: Resolver,
  id: ElementId,
  key: PlacementKey,
  value: number,
): { readonly command: string; readonly args: unknown } | null {
  const now = placementOf(r, id);
  if (now === null) return null;
  switch (key) {
    case "x":
    case "y": {
      const d = value - now[key];
      if (d === 0) return null;
      return {
        command: BASICS.move,
        args: { ids: [id], dx: key === "x" ? d : 0, dy: key === "y" ? d : 0 },
      };
    }
    case "w":
    case "h": {
      const w = key === "w" ? value : now.w;
      const h = key === "h" ? value : now.h;
      if (w === now.w && h === now.h) return null;
      if (!now.group) return { command: BASICS.resize, args: { id, w, h } };
      // A group is scaled about its upper left corner, keeping proportions.
      const from = key === "w" ? now.w : now.h;
      if (!(from > 0) || !(value > 0)) return null;
      const corner = r.boundsIn(id, null);
      if (corner === null) return null;
      return {
        command: BASICS.scale,
        args: { ids: [id], anchor: { x: corner.x, y: corner.y }, factor: value / from },
      };
    }
    case "rotation": {
      if (now.rotation === undefined) return null;
      const degrees = normalDegrees(value);
      if (degrees === now.rotation) return null;
      return {
        command: BASICS.rotate,
        args: { ids: [id], rot: (degrees * Math.PI) / 180 },
      };
    }
  }
}

function resolverOf(ctx: CommandContext): Resolver {
  return new Resolver(yLookup(ctx.doc));
}

/**
 * Gives the elements a position, a size or a turn (a `FieldChange` with the
 * key "x", "y", "w", "h" or "rotation"): each element that does not have
 * the value yet is moved, resized or turned by the basics' commands, all in
 * one undo step. Refused when no element would change.
 */
const setPlacement = defineCommand<FieldChange, void>({
  name: "set-placement",
  label: label("placement.set"),
  quick: true,
  enabled(ctx, args) {
    const change = readChange(args);
    if (change === undefined) return false;
    const r = resolverOf(ctx);
    return change.ids.some(
      (id) => placementStep(r, id, change.key, change.value) !== null,
    );
  },
  execute(ctx, args) {
    const change = readChange(args);
    if (change === undefined) throw new Error("Not a change of placement");
    let changed = false;
    for (const id of change.ids) {
      // Read again for each: moving a frame moves what is in it on the
      // canvas, but not in the frame's space, where its position is given.
      const step = placementStep(resolverOf(ctx), id, change.key, change.value);
      if (step === null) continue;
      ctx.run(step.command, step.args);
      changed = true;
    }
    if (!changed) throw new Error("Nothing to change");
  },
});

/** The elements that are locked themselves: not gone, not a background. */
export function lockedElements(r: Resolver): ElementId[] {
  const out: ElementId[] = [];
  for (const id of r.ids()) {
    const element = r.get(id);
    if (element === undefined || !element.locked || r.isGone(id)) continue;
    if (isBackgroundEnvelope(element)) continue;
    out.push(id);
  }
  return out;
}

/**
 * Unlocks every locked element, outer ones first (an element in a locked
 * frame is unlocked after the frame), as one undo step. What the basics'
 * unlock refuses (an element of a missing extension) stays locked.
 */
const unlockAll = defineCommand<unknown, void>({
  name: "unlock-all",
  label: label("shell.unlockAll"),
  description: label("shell.unlockAll.description"),
  quick: true,
  // On empty canvas, where a right click on a locked element would not reach.
  canvas: { group: "locks" },
  visible: (ctx) => lockedElements(resolverOf(ctx)).length > 0,
  enabled: (ctx) => lockedElements(resolverOf(ctx)).length > 0,
  execute(ctx) {
    const refused = new Set<ElementId>();
    for (;;) {
      const r = resolverOf(ctx);
      const next = lockedElements(r).filter((id) => {
        if (refused.has(id)) return false;
        const parent = r.logicalParentOf(id);
        return parent === null || !r.isLocked(parent);
      });
      if (next.length === 0) break;
      for (const id of next) {
        try {
          ctx.run(BASICS.unlock, { ids: [id] });
        } catch (error) {
          if (!(error instanceof CommandError)) throw error;
          refused.add(id);
        }
      }
    }
  },
});

/** Opens the command search (not an undo step: it changes nothing itself). */
const search = defineCommand<unknown, void>({
  name: "search",
  label: label("search.open"),
  description: label("search.open.description"),
  icon: "search",
  shortcuts: ["Mod+K"],
  quick: true,
  undoable: false,
  toolbar: "search",
  execute(ctx) {
    ctx.services.panels.open(COMMAND_SEARCH);
  },
});

/** Saves the presentation as a file, as the toolbar's button does (not an undo step). */
const save = defineCommand<unknown, void>({
  name: "save",
  label: label("action.saveAsFile"),
  shortcuts: ["Mod+S"],
  quick: true,
  undoable: false,
  execute(ctx) {
    ctx.services.panels.open(SAVE_REQUEST);
  },
});

export const shellViewExtension = defineViewExtension({
  id: SHELL_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [editorMessages],
});

export const shellExtension: EditExtension = defineEditExtension({
  view: shellViewExtension,
  contributes: {
    commands: [search, save, unlockAll, setPlacement],
  },
});
