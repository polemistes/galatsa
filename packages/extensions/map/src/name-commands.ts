// SPDX-License-Identifier: GPL-3.0-or-later

// The commands for the names on a map (docs/adr/0080-names-on-a-map.md): their
// language, and each name moved, hidden, rewritten or as the map had it. Each is one
// undo step. What two users do with a name, or with two, are entries of their own in
// the map's data, so all of it stays.

import type { ElementId, Json } from "@galatsa/core";
import { edit } from "@galatsa/core/ydoc";
import {
  defineCommand,
  updateElementData,
  type CommandContext,
} from "@galatsa/extension-api/editing";
import { MAP_COMMANDS, modelOf } from "./commands.ts";
import { cutOfMap } from "./areas.ts";
import { noteMap } from "./last-map.ts";
import { MAX_NAME, isLanguage, isLayerValue } from "./model.ts";
import { areasIn, movedNames, namePart, namedBy, namesIn } from "./name-parts.ts";
import { isTexts, mapsIn, recordOf, writeEntries } from "./style.ts";
import { mapLabel } from "./view.ts";

const isNamePart = (part: string): boolean => namedBy(part) !== null;

/** The map and the ids of the names a command is for; undefined where it is not for that. */
function targetOf(
  ctx: CommandContext,
  args: unknown,
): { readonly id: ElementId; readonly names: string[] } | undefined {
  const { id, parts } = recordOf(args);
  if (!isTexts(parts, isNamePart) || mapsIn(ctx, [id]) === undefined) return undefined;
  return { id: id as ElementId, names: namesIn(parts) };
}

function write(ctx: CommandContext, id: ElementId, entries: Record<string, Json>): void {
  edit(ctx.doc, () => {
    writeEntries(ctx, id, "names", entries);
    noteMap(ctx.doc, id);
  });
}

/** Names of a map, as parts of it (`namePart`). */
export interface NamesArgs {
  readonly id: ElementId;
  readonly parts: readonly string[];
}

export interface MoveNamesArgs extends NamesArgs {
  /** How far, in the units of the map's box. */
  readonly by: readonly [dx: number, dy: number];
}

/** Where the names of a map would be, moved; undefined where that cannot be told. */
function movedBy(ctx: CommandContext, args: unknown): Record<string, Json> | undefined {
  const target = targetOf(ctx, args);
  const { by } = recordOf(args);
  if (target === undefined || !Array.isArray(by) || by.length !== 2) return undefined;
  if (!by.every((n) => typeof n === "number" && Number.isFinite(n))) return undefined;
  const { id, names } = target;
  const { decoded, scene } = ctx.services;
  const at = scene.placement(id);
  const model = modelOf(ctx, id);
  const cut = cutOfMap(model, decoded);
  if (cut === null || at === null) return undefined;
  const entries = movedNames(model, cut, at, names, by as [number, number]);
  return Object.keys(entries).length === 0 ? undefined : entries;
}

const moveNames = defineCommand<unknown, void>({
  name: "move-names",
  label: mapLabel("names.move"),
  undoLabel: mapLabel("names.move.step"),
  quick: true,
  enabled: (ctx, args) => movedBy(ctx, args) !== undefined,
  execute(ctx, args) {
    const entries = movedBy(ctx, args);
    if (entries !== undefined) write(ctx, (args as MoveNamesArgs).id, entries);
  },
});

const hideNames = defineCommand<unknown, void>({
  name: "hide-names",
  label: mapLabel("names.hide"),
  undoLabel: mapLabel("names.hide.step"),
  quick: true,
  enabled: (ctx, args) => targetOf(ctx, args) !== undefined,
  execute(ctx, args) {
    const { id, names } = targetOf(ctx, args)!;
    write(ctx, id, Object.fromEntries(names.map((name) => [`${name}/hide`, true])));
    // They are let go of: there is nothing left to see.
    const { parts } = ctx.services;
    const picked = parts.get();
    if (picked?.id !== id || picked.parts === undefined) return;
    const left = picked.parts.filter((part) => !names.includes(namedBy(part) ?? ""));
    parts.set(
      left.length === 0
        ? null
        : { ...picked, anchor: left[0]!, focus: left.at(-1)!, parts: left },
    );
  },
});

/** Writes a name in the user's own words; null, or nothing, for the map's. */
export interface RenameArgs {
  readonly id: ElementId;
  readonly part: string;
  readonly text: string | null;
}

const rename = defineCommand<unknown, void>({
  name: "rename",
  label: mapLabel("names.text"),
  undoLabel: mapLabel("names.text.step"),
  quick: true,
  enabled(ctx, args) {
    const { id, part, text } = recordOf(args);
    return (
      (text === null || (typeof text === "string" && text.length <= MAX_NAME)) &&
      targetOf(ctx, { id, parts: [part] }) !== undefined
    );
  },
  execute(ctx, args) {
    const { id, part, text } = args as RenameArgs;
    const own = text?.trim() ?? "";
    write(ctx, id, { [`${namedBy(part)!}/text`]: own === "" ? null : own });
  },
});

/** Shows names as the map has them, where it has them; all of the maps' where `parts` is left out. */
export interface ResetNamesArgs {
  readonly ids: readonly ElementId[];
  readonly parts?: readonly string[];
  /** Only shows those that are hidden again; what is moved and rewritten stays so. */
  readonly onlyHidden?: boolean;
}

const resetNames = defineCommand<unknown, void>({
  name: "reset-names",
  label: mapLabel("names.reset"),
  undoLabel: mapLabel("names.reset.step"),
  quick: true,
  enabled(ctx, args) {
    const { ids, parts } = recordOf(args);
    return (
      (parts === undefined || isTexts(parts, isNamePart)) &&
      mapsIn(ctx, ids) !== undefined
    );
  },
  execute(ctx, args) {
    const { ids, parts, onlyHidden = false } = args as ResetNamesArgs;
    const names = parts === undefined ? null : namesIn(parts);
    for (const id of ids) {
      const entries: Record<string, Json> = {};
      for (const [name, choice] of modelOf(ctx, id).names)
        if (names === null || names.includes(name))
          for (const key of Object.keys(choice))
            if (!onlyHidden || key === "hide") entries[`${name}/${key}`] = null;
      write(ctx, id, entries);
    }
  },
});

/** Sets properties of several layers in one step, by their keys in the map's data; null for the colour set's own. */
export interface SetLayersArgs {
  readonly ids: readonly ElementId[];
  readonly entries: { readonly [layerAndProperty: string]: Json };
}

/** The size of all the names there are, say. */
const setLayers = defineCommand<unknown, void>({
  name: "set-layers",
  label: mapLabel("layers"),
  undoLabel: mapLabel("layers.step"),
  quick: true,
  enabled(ctx, args) {
    const { ids, entries } = recordOf(args);
    const all = Object.entries(recordOf(entries));
    return (
      all.length > 0 &&
      all.every(([key, value]) => {
        const [layer = "", property = "", ...rest] = key.split("/");
        return (
          rest.length === 0 && (value === null || isLayerValue(layer, property, value))
        );
      }) &&
      mapsIn(ctx, ids) !== undefined
    );
  },
  execute(ctx, args) {
    const { ids, entries } = args as SetLayersArgs;
    edit(ctx.doc, () => {
      for (const id of ids) {
        writeEntries(ctx, id, "layers", entries);
        noteMap(ctx.doc, id);
      }
    });
  },
});

/** The language the names are in. */
export interface SetLanguageArgs {
  readonly ids: readonly ElementId[];
  readonly language: string;
}

const setLanguage = defineCommand<unknown, void>({
  name: "set-language",
  label: mapLabel("language"),
  undoLabel: mapLabel("language.step"),
  quick: true,
  enabled(ctx, args) {
    const { ids, language } = recordOf(args);
    return isLanguage(language) && mapsIn(ctx, ids) !== undefined;
  },
  execute(ctx, args) {
    const { ids, language } = args as SetLanguageArgs;
    edit(ctx.doc, () => {
      for (const id of ids) {
        updateElementData(ctx, id, { language });
        noteMap(ctx.doc, id);
      }
    });
  },
});

/** Delete while parts of a map are picked: names are hidden, and areas get the colour set's colours back. */
const removeParts = defineCommand<unknown, void>({
  name: "remove-parts",
  label: mapLabel("names.hide"),
  undoLabel: mapLabel("parts.remove.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) => removals(ctx, args).length > 0,
  execute(ctx, args) {
    for (const [command, own] of removals(ctx, args)) ctx.run(command, own);
  },
});

/** What Delete does with the parts that are picked: a command for the names, and one for the areas. */
function removals(
  ctx: CommandContext,
  args: unknown,
): [command: string, args: unknown][] {
  const { id, parts } = recordOf(args);
  if (!isTexts(parts, () => true) || mapsIn(ctx, [id]) === undefined) return [];
  const { areas } = modelOf(ctx, id as ElementId);
  const names = namesIn(parts).map(namePart);
  const coloured = areasIn(parts).filter((part) => areas.has(part));
  return [
    ...(names.length > 0
      ? [[MAP_COMMANDS.hideNames, { id, parts: names }] as [string, unknown]]
      : []),
    ...(coloured.length > 0
      ? [[MAP_COMMANDS.clearAreas, { id, parts: coloured }] as [string, unknown]]
      : []),
  ];
}

export const nameCommands = [
  setLayers,
  moveNames,
  hideNames,
  rename,
  resetNames,
  setLanguage,
  removeParts,
];
