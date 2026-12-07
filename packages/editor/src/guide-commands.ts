// SPDX-License-Identifier: GPL-3.0-or-later

// The commands of the rulers, the user's own guides and the grid
// (docs/adr/0060-rulers-guides-and-grid.md), in the editor's canvas
// extension (background.ts), in advanced mode only:
//
// - "Rulers" and "Grid" switch the user's settings (not undo steps), from
//   the menu of empty canvas with a check mark, and the command search;
// - a new horizontal or vertical guide, where the menu of empty canvas was
//   opened, or (from the command search) across the middle of the view in
//   the frame the camera is in; one undo step;
// - moving and removing a guide, which dragging it does (rulers in
//   editor.ts); one undo step each;
// - removing the guides of a frame, or of the canvas, as one undo step.

import { messageKey, type Label } from "@galatsa/extension-api";
import {
  defineCommand,
  type CanvasPlace,
  type CommandContext,
} from "@galatsa/extension-api/editing";
import type { ElementId, Point } from "@galatsa/core";
import type { BundleKey } from "@galatsa/i18n";
import { editorMessages } from "./messages/index.ts";
import {
  canHoldGuides,
  guidesOf,
  hasGuide,
  newGuideId,
  removeGuide,
  storedAt,
  writeGuide,
  type GuideAxis,
} from "./ruler-guides.ts";
import { GRID_SETTING, RULERS_SETTING, type UserSetting } from "./user-settings.ts";

function label(key: BundleKey<typeof editorMessages>): Label {
  return messageKey(editorMessages, key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function on(ctx: CommandContext, setting: UserSetting<boolean>): boolean {
  return setting.read(ctx.services.settings.get(setting.key)) ?? setting.fallback;
}

/** Whether the rulers, and the user's guides with them, show now: advanced mode and the setting. */
export function rulersShown(ctx: CommandContext): boolean {
  return ctx.services.mode.get() === "advanced" && on(ctx, RULERS_SETTING);
}

/** Whether the grid shows now: advanced mode and the setting. */
export function gridShown(ctx: CommandContext): boolean {
  return ctx.services.mode.get() === "advanced" && on(ctx, GRID_SETTING);
}

const toggleRulers = defineCommand<unknown, boolean>({
  name: "rulers",
  label: label("rulers"),
  description: label("rulers.description"),
  undoable: false,
  canvas: { group: "guides" },
  active: (ctx) => on(ctx, RULERS_SETTING),
  execute(ctx) {
    const value = !on(ctx, RULERS_SETTING);
    ctx.services.settings.set(RULERS_SETTING.key, value);
    return value;
  },
});

const toggleGrid = defineCommand<unknown, boolean>({
  name: "grid",
  label: label("grid"),
  description: label("grid.description"),
  undoable: false,
  canvas: { group: "guides" },
  active: (ctx) => on(ctx, GRID_SETTING),
  execute(ctx) {
    const value = !on(ctx, GRID_SETTING);
    ctx.services.settings.set(GRID_SETTING.key, value);
    return value;
  },
});

/** Where a guide goes: a frame (or the canvas, null) and a place in its local units. */
export interface GuidePlace {
  readonly space: ElementId | null;
  readonly at: number;
}

function isSpace(value: unknown): value is ElementId | null {
  return value === null || typeof value === "string";
}

/**
 * The space and the point a command that adds or clears guides works on:
 * the place of the menu of empty canvas (`CanvasPlace`), a space given
 * (`{ space }`, with `at` for a place), or, with nothing, the frame the
 * camera is in and the middle of the view.
 */
function placeOf(
  ctx: CommandContext,
  args: unknown,
  axis: GuideAxis,
): { space: ElementId | null; at: number | null } | null {
  if (isRecord(args) && isSpace(args["frame"]) && isRecord(args["local"])) {
    const local = args["local"] as unknown as Point;
    const at = axis === "x" ? local.x : local.y;
    return typeof at === "number" ? { space: args["frame"], at } : null;
  }
  if (isRecord(args) && Object.hasOwn(args, "space")) {
    if (!isSpace(args["space"])) return null;
    const at = args["at"];
    if (at !== undefined && typeof at !== "number") return null;
    return { space: args["space"], at: at ?? null };
  }
  const camera = ctx.services.camera.get();
  return { space: camera.space, at: axis === "x" ? camera.cx : camera.cy };
}

function addGuide(axis: GuideAxis, name: string, key: BundleKey<typeof editorMessages>) {
  const read = (ctx: CommandContext, args: unknown) => {
    const place = placeOf(ctx, args, axis);
    if (place === null || place.at === null) return null;
    if (!canHoldGuides(ctx.doc, place.space)) return null;
    const at = storedAt(ctx.doc, place.space, axis, place.at);
    return at === null ? null : { space: place.space, at };
  };
  return defineCommand<GuidePlace | CanvasPlace | undefined, string>({
    name,
    label: label(key),
    undoLabel: label("guide.add.step"),
    canvas: { group: "guides" },
    enabled: (ctx, args) => rulersShown(ctx) && read(ctx, args) !== null,
    execute(ctx, args) {
      const place = read(ctx, args);
      if (place === null) throw new Error("No place for a guide here");
      const id = newGuideId(ctx.doc, place.space);
      writeGuide(ctx.doc, place.space, id, { axis, at: place.at });
      return id;
    },
  });
}

/** A new horizontal guide (one that runs along x, at a place along y). */
const addHorizontal = addGuide("y", "horizontal-guide", "guide.horizontal");
/** A new vertical guide. */
const addVertical = addGuide("x", "vertical-guide", "guide.vertical");

/** Moving a guide: `{ space, id, at }`, `at` in the space's local units. */
export interface MoveGuideArgs {
  readonly space: ElementId | null;
  readonly id: string;
  readonly at: number;
}

function readGuideArgs(
  ctx: CommandContext,
  args: unknown,
): { space: ElementId | null; id: string } | null {
  if (!isRecord(args) || !isSpace(args["space"]) || typeof args["id"] !== "string")
    return null;
  const space = args["space"];
  const id = args["id"];
  if (!canHoldGuides(ctx.doc, space) || !hasGuide(ctx.doc, space, id)) return null;
  return { space, id };
}

function readMove(
  ctx: CommandContext,
  args: unknown,
): { space: ElementId | null; id: string; axis: GuideAxis; at: number } | null {
  const guide = readGuideArgs(ctx, args);
  if (guide === null || typeof (args as { at?: unknown }).at !== "number") return null;
  const axis = guidesOf(ctx.doc, guide.space).find((g) => g.id === guide.id)!.axis;
  const at = storedAt(ctx.doc, guide.space, axis, (args as MoveGuideArgs).at);
  return at === null ? null : { ...guide, axis, at };
}

const moveGuide = defineCommand<MoveGuideArgs, void>({
  name: "move-guide",
  label: label("guide.move"),
  undoLabel: label("guide.move.step"),
  internal: true,
  enabled: (ctx, args) => readMove(ctx, args) !== null,
  execute(ctx, args) {
    const move = readMove(ctx, args);
    if (move === null) throw new Error("Not a guide to move");
    writeGuide(ctx.doc, move.space, move.id, { axis: move.axis, at: move.at });
  },
});

/** Removing a guide: `{ space, id }`. */
export interface RemoveGuideArgs {
  readonly space: ElementId | null;
  readonly id: string;
}

const removeOne = defineCommand<RemoveGuideArgs, void>({
  name: "remove-guide",
  label: label("guide.remove"),
  undoLabel: label("guide.remove.step"),
  internal: true,
  enabled: (ctx, args) => readGuideArgs(ctx, args) !== null,
  execute(ctx, args) {
    const guide = readGuideArgs(ctx, args);
    if (guide === null) throw new Error("Not a guide to remove");
    removeGuide(ctx.doc, guide.space, guide.id);
  },
});

function readClear(ctx: CommandContext, args: unknown): ElementId | null | undefined {
  const place = placeOf(ctx, args, "x");
  if (place === null || !canHoldGuides(ctx.doc, place.space)) return undefined;
  return guidesOf(ctx.doc, place.space).length > 0 ? place.space : undefined;
}

/**
 * Removes the guides of a frame or of the canvas: where the menu of empty
 * canvas was opened, a space given (`{ space }`), or the frame the camera is in.
 */
const clearGuides = defineCommand<{ readonly space: ElementId | null } | CanvasPlace, void>(
  {
    name: "clear-guides",
    label: label("guides.clear"),
    description: label("guides.clear.description"),
    undoLabel: label("guides.clear.step"),
    canvas: { group: "guides" },
    enabled: (ctx, args) => rulersShown(ctx) && readClear(ctx, args) !== undefined,
    execute(ctx, args) {
      const space = readClear(ctx, args);
      if (space === undefined) throw new Error("No guides to remove here");
      for (const guide of guidesOf(ctx.doc, space)) removeGuide(ctx.doc, space, guide.id);
    },
  },
);

/** The commands, for the canvas extension's contributions. */
export const guideCommands = [
  toggleRulers,
  toggleGrid,
  addHorizontal,
  addVertical,
  moveGuide,
  removeOne,
  clearGuides,
];
