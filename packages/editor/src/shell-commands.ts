// SPDX-License-Identifier: GPL-3.0-or-later

// Commands of the editor shell, as an extension built into the editor
// (docs/adr/0026):
//
// - Search for a command (Mod+K, and a button in the toolbar): opens the
//   command search, where a command is found by typing part of its name.
// - Save (Mod+S): what the toolbar's save button does (to the presentation's
//   file, or asking where), from the keyboard, instead of the browser saving
//   the web page.
// - Export: opens the export dialog (docs/adr/0031-export.md), also from the
//   toolbar's export menu with the exporter chosen there.
// - The quick guide (F1, and a button in the toolbar): opens the guide to the
//   canvas, paths and presenting (docs/adr/0029).
// - Advanced mode: switches between quick and advanced mode, the user's
//   setting (docs/adr/0047), from a button in the toolbar, the settings and
//   the command search.
// - Unlock everything: every locked element of the presentation is unlocked,
//   as one undo step. A locked element cannot be selected with a click, so
//   this is how the keyboard reaches what the padlock and the context menu
//   reach with the mouse.
// - Set a place, a size or a turn: the command of the properties panel's
//   fields for position, size and rotation, one undo step, refused where the
//   basics' move, resize, scale and rotate would be (a locked element, a
//   type that may not be resized).
//
// Positions are in the space of the container the user sees an element in
// (the nearest frame or group that is not gone, or the canvas), never in
// root space: deep in a frame, root-space numbers lose the precision the
// element needs (docs/adr/0009).

import { ASSETS_DIALOG } from "./assets-panel.ts";
import { REUSABLES_PANEL, TAKE_FROM_DIALOG } from "./reusables.ts";
import { VERSIONS_DIALOG } from "./versions.ts";
import {
  FRAME_TYPE,
  GROUP_TYPE,
  MIN_ZOOM,
  PRECISION_BUDGET,
  Resolver,
  isBackgroundEnvelope,
  type ElementId,
} from "@galatsa/core";
import { edit, moveElement, resizeElement, yLookup } from "@galatsa/core/ydoc";
import {
  EXTENSION_API_VERSION,
  messageKey,
  type Label,
  type Mode,
} from "@galatsa/extension-api";
import {
  CommandError,
  LockedError,
  applyScale,
  defineCommand,
  defineEditExtension,
  defineViewExtension,
  elementFacts,
  planScale,
  type CommandContext,
  type EditExtension,
  type ExportRequest,
  type FieldChange,
  type ScaleStep,
} from "@galatsa/extension-api/editing";
import { BASICS } from "@galatsa/extension-basics";
import type { BundleKey } from "@galatsa/i18n";
import { editorMessages } from "./messages/index.ts";
import { MODE_SETTING } from "./user-settings.ts";

/** The id: its labels are in the editor's message namespace ("editor"), a prefix of it. */
export const SHELL_EXTENSION = "editor.shell";

/** Command ids. */
export const SHELL = {
  search: `${SHELL_EXTENSION}/search`,
  unlockAll: `${SHELL_EXTENSION}/unlock-all`,
  setPlacement: `${SHELL_EXTENSION}/set-placement`,
  save: `${SHELL_EXTENSION}/save`,
  guide: `${SHELL_EXTENSION}/guide`,
  export: `${SHELL_EXTENSION}/export`,
  assets: `${SHELL_EXTENSION}/assets`,
  reusables: `${SHELL_EXTENSION}/reusables`,
  takeFrom: `${SHELL_EXTENSION}/take-from`,
  versions: `${SHELL_EXTENSION}/versions`,
  mode: `${SHELL_EXTENSION}/mode`,
} as const;

/**
 * The toolbar group of the switch between quick and advanced mode: drawn as
 * a button of its own by the settings button, not with the other commands.
 */
export const MODE_GROUP = "mode";

/**
 * A request to save the presentation as a file, through the panel service:
 * the editor's interface, which has the open document, saves it and closes
 * the request.
 */
export const SAVE_REQUEST = `${SHELL_EXTENSION}/save-request`;

/** The command search, opened and closed through the panel service. */
export const COMMAND_SEARCH = `${SHELL_EXTENSION}/command-search`;

/** The quick guide (docs/adr/0029), opened and closed through the panel service. */
export const GUIDE = `${SHELL_EXTENSION}/quick-guide`;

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
    // Bounds in the group's container's space: exact deep in a frame.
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

/** An angle in degrees, from 0 up to 360, rounded to a hundredth (359.996 is 0). */
export function normalDegrees(degrees: number): number {
  const rounded = Math.round(degrees * 100) / 100;
  const turned = rounded % 360;
  const out = turned < 0 ? turned + 360 : turned;
  return out === 360 ? 0 : out;
}

/**
 * The largest magnitude a position or a size may have: beyond it no zoom
 * the camera allows shows the element within the precision budget
 * (docs/adr/0001, section 7).
 */
export const PLACEMENT_LIMIT = PRECISION_BUDGET / MIN_ZOOM;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * A placement change, read; undefined when it is not one. A width or a
 * height must be more than 0, and no value may be larger than
 * PLACEMENT_LIMIT.
 */
function readChange(
  args: unknown,
): { ids: ElementId[]; key: PlacementKey; value: number } | undefined {
  if (!isRecord(args)) return undefined;
  const { ids, key, value } = args as Partial<FieldChange>;
  if (!Array.isArray(ids) || ids.length === 0) return undefined;
  if (!ids.every((id) => typeof id === "string")) return undefined;
  if (!PLACEMENT_KEYS.includes(key as PlacementKey)) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (Math.abs(value) > PLACEMENT_LIMIT) return undefined;
  if ((key === "w" || key === "h") && !(value > 0)) return undefined;
  return { ids: [...new Set(ids)], key: key as PlacementKey, value };
}

/** What a change does, worked out from one reading of the document. */
interface PlacementPlan {
  /** New positions, in each element's own parent space. */
  readonly moves: { readonly id: ElementId; readonly x: number; readonly y: number }[];
  readonly sizes: { readonly id: ElementId; readonly w: number; readonly h: number }[];
  /** Groups, scaled about their corner (the steps of `planScale`). */
  readonly scales: ScaleStep[][];
  /** Elements to turn to `rot`. */
  readonly turns: ElementId[];
  readonly rot: number;
}

function planSize(plan: PlacementPlan): number {
  return plan.moves.length + plan.sizes.length + plan.scales.length + plan.turns.length;
}

/**
 * The plan of a change, read from one resolver; undefined when the change
 * is refused: an element is locked (itself or by a container) or a
 * background, its type may not be resized or turned, or a group's side is
 * 0. Elements that have the value already are left out, and so are
 * elements inside a selected group whose size changes (the group's scaling
 * changes them).
 */
export function placementPlan(
  ctx: Pick<CommandContext, "doc" | "extensions">,
  r: Resolver,
  args: unknown,
): PlacementPlan | undefined {
  const change = readChange(args);
  if (change === undefined) return undefined;
  const { key, value } = change;
  const plan: PlacementPlan = {
    moves: [],
    sizes: [],
    scales: [],
    turns: [],
    rot: key === "rotation" ? (normalDegrees(value) * Math.PI) / 180 : 0,
  };
  const chosen = new Set(change.ids);
  const insideChosen = (id: ElementId): boolean => {
    for (let at = r.logicalParentOf(id); at !== null; at = r.logicalParentOf(at))
      if (chosen.has(at) && r.get(at)?.type === GROUP_TYPE) return true;
    return false;
  };
  for (const id of change.ids) {
    const now = placementOf(r, id);
    if (now === null) continue;
    const element = r.get(id)!;
    if (r.isLocked(id) || isBackgroundEnvelope(element)) return undefined;
    switch (key) {
      case "x":
      case "y": {
        const d = value - now[key];
        if (d === 0) continue;
        const local = r.localPosition(id);
        plan.moves.push({
          id,
          x: key === "x" ? local.x + d : local.x,
          y: key === "y" ? local.y + d : local.y,
        });
        break;
      }
      case "w":
      case "h": {
        if (insideChosen(id)) continue;
        if (value === now[key]) continue;
        if (now.group) {
          const from = now[key];
          if (!(from > 0)) return undefined;
          try {
            plan.scales.push(
              planScale(ctx, [id], { x: now.x, y: now.y }, value / from, now.space),
            );
          } catch (error) {
            if (error instanceof LockedError) return undefined;
            throw error;
          }
          break;
        }
        if (!ctx.extensions.capabilities(elementFacts(ctx, id)).resize) return undefined;
        plan.sizes.push({
          id,
          w: key === "w" ? value : now.w,
          h: key === "h" ? value : now.h,
        });
        break;
      }
      case "rotation": {
        if (now.group || element.type === FRAME_TYPE) return undefined;
        if (!ctx.extensions.capabilities(elementFacts(ctx, id)).rotate) return undefined;
        if (normalDegrees(value) === now.rotation) continue;
        plan.turns.push(id);
        break;
      }
    }
  }
  return plan;
}

function resolverOf(ctx: CommandContext): Resolver {
  return new Resolver(yLookup(ctx.doc));
}

/**
 * Gives the elements a position, a size or a turn (a `FieldChange` with the
 * key "x", "y", "w", "h" or "rotation"), in one undo step: worked out from
 * one reading of the document and written in one transaction, so that it
 * stays quick with hundreds of elements. It refuses what the basics' move,
 * resize, scale and rotate refuse (a locked element, a type that may not be
 * resized), and a change that changes nothing.
 */
const setPlacement = defineCommand<FieldChange, void>({
  name: "set-placement",
  label: label("placement.set"),
  quick: true,
  enabled(ctx, args) {
    const plan = placementPlan(ctx, resolverOf(ctx), args);
    return plan !== undefined && planSize(plan) > 0;
  },
  execute(ctx, args) {
    const plan = placementPlan(ctx, resolverOf(ctx), args);
    if (plan === undefined || planSize(plan) === 0)
      throw new Error("Not a change of placement");
    if (plan.moves.length > 0 || plan.sizes.length > 0)
      edit(ctx.doc, () => {
        for (const m of plan.moves) moveElement(ctx.doc, m.id, m.x, m.y);
        for (const s of plan.sizes) resizeElement(ctx.doc, s.id, s.w, s.h);
      });
    for (const steps of plan.scales) applyScale(ctx, steps);
    if (plan.turns.length > 0) ctx.run(BASICS.rotate, { ids: plan.turns, rot: plan.rot });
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

/**
 * Saves the presentation, as the toolbar's save button does: to its file
 * when it has one the browser can write again, else asking where (not an
 * undo step).
 */
const save = defineCommand<unknown, void>({
  name: "save",
  label: label("shell.save"),
  description: label("shell.save.description"),
  shortcuts: ["Mod+S"],
  quick: true,
  undoable: false,
  execute(ctx) {
    ctx.services.panels.open(SAVE_REQUEST);
  },
});

/** Opens the quick guide (not an undo step: it changes nothing). */
const guide = defineCommand<unknown, void>({
  name: "guide",
  label: label("guide.open"),
  description: label("guide.open.description"),
  icon: "help",
  shortcuts: ["F1"],
  quick: true,
  undoable: false,
  toolbar: "search",
  execute(ctx) {
    ctx.services.panels.open(GUIDE);
  },
});

/** Opens the list of the presentation's files: images and fonts (docs/adr/0037, 0058). */
const assetsCommand = defineCommand<unknown, void>({
  name: "assets",
  label: label("assets.open"),
  description: label("assets.open.description"),
  quick: true,
  undoable: false,
  search: true,
  execute(ctx) {
    ctx.services.panels.open(ASSETS_DIALOG);
  },
});

/** Opens the reusables' panel (docs/adr/0044-library-part-2.md). */
const reusablesCommand = defineCommand<unknown, void>({
  name: "reusables",
  label: label("reusables.open"),
  description: label("reusables.open.description"),
  quick: true,
  undoable: false,
  search: true,
  icon: "reusables",
  enabled: (ctx) => !ctx.services.presentation.active(),
  execute(ctx) {
    ctx.services.panels.open(REUSABLES_PANEL);
  },
});

/** Opens the dialog that takes frames and elements from another presentation (docs/adr/0044). */
const takeFromCommand = defineCommand<unknown, void>({
  name: "take-from",
  label: label("takeFrom.open"),
  description: label("takeFrom.open.description"),
  quick: true,
  undoable: false,
  search: true,
  enabled: (ctx) => !ctx.services.presentation.active(),
  execute(ctx) {
    ctx.services.panels.open(TAKE_FROM_DIALOG);
  },
});

/** Opens the version history (docs/adr/0043-version-history.md). */
const versionsCommand = defineCommand<unknown, void>({
  name: "versions",
  label: label("versions.open"),
  description: label("versions.open.description"),
  quick: true,
  undoable: false,
  search: true,
  icon: "history",
  enabled: (ctx) => !ctx.services.presentation.active(),
  execute(ctx) {
    ctx.services.panels.open(VERSIONS_DIALOG);
  },
});

/**
 * Switches between quick and advanced mode (docs/adr/0047): the user's
 * setting (`MODE_SETTING`), not an undo step, with a check mark while
 * advanced mode is on. The editor follows the setting (app.ts); it is set
 * here too, so an editor without the program around it follows as well.
 */
const modeCommand = defineCommand<unknown, Mode>({
  name: "mode",
  label: label("mode.advanced"),
  description: label("mode.advanced.description"),
  icon: "advanced",
  quick: true,
  undoable: false,
  toolbar: MODE_GROUP,
  active: (ctx) => ctx.services.mode.get() === "advanced",
  execute(ctx) {
    const next: Mode = ctx.services.mode.get() === "advanced" ? "quick" : "advanced";
    ctx.services.settings.set(MODE_SETTING.key, next);
    ctx.services.mode.set(next);
    return next;
  },
});

/**
 * Opens the export dialog (docs/adr/0031-export.md), with what an
 * `ExportRequest` asks for (an exporter, a slide); not an undo step. The
 * toolbar's export menu runs it for the exporter chosen there.
 */
const exportCommand = defineCommand<ExportRequest | undefined, void>({
  name: "export",
  label: label("export.open"),
  description: label("export.open.description"),
  quick: true,
  undoable: false,
  search: true,
  enabled: (ctx) => !ctx.services.exports.isOpen() && !ctx.services.presentation.active(),
  execute(ctx, args) {
    ctx.services.exports.open(isRecord(args) ? args : {});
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
    commands: [
      search,
      save,
      exportCommand,
      assetsCommand,
      reusablesCommand,
      takeFromCommand,
      versionsCommand,
      modeCommand,
      guide,
      unlockAll,
      setPlacement,
    ],
  },
});
