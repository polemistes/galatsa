// SPDX-License-Identifier: GPL-3.0-or-later

// The commands that say how a map looks
// (docs/adr/0078-layers-colours-and-disputed-areas.md): its colour set, its
// layers, the colours of single areas, and whose borders it follows. Each is
// one undo step, and none makes the map's data again. What two users can change
// apart from each other is an entry of its own in one of the map's shared maps,
// so both changes stay.

import { Resolver, type ElementData, type ElementId, type Json } from "@galatsa/core";
import { dataMap, edit, setData, yLookup } from "@galatsa/core/ydoc";
import { readFill } from "@galatsa/extension-api";
import {
  defineCommand,
  updateElementData,
  type CommandContext,
} from "@galatsa/extension-api/editing";
import { canTarget } from "@galatsa/extension-basics";
import * as Y from "yjs";
import { cutOfMap } from "./areas.ts";
import { AREAS_TOOL, MAP_COMMANDS, mapOf, modelOf } from "./commands.ts";
import { hasCountries } from "./disputes.ts";
import { noteMap } from "./last-map.ts";
import {
  DATA_ID_PATTERN,
  LAYERS,
  MAP_TYPE,
  isLayerValue,
  isPlacing,
  isRecognition,
  type LayerName,
  type MapModel,
} from "./model.ts";
import { isThemeName } from "./theme.ts";
import { mapLabel } from "./view.ts";

/** The shared maps of a map's data that these commands write. */
type SharedKey = "layers" | "areas" | "disputed" | "names";

/** The shared map under a key, made where a damaged file has none. */
function sharedOf(ctx: CommandContext, id: ElementId, key: SharedKey): Y.Map<unknown> {
  const data = dataMap(ctx.doc, id);
  const there = data.get(key);
  if (there instanceof Y.Map) return there;
  setData(ctx.doc, id, key, { $y: "map", entries: {} });
  return data.get(key) as Y.Map<unknown>;
}

/** Writes entries of a shared map; null removes one. Only what differs is written. */
export function writeEntries(
  ctx: CommandContext,
  id: ElementId,
  key: SharedKey,
  entries: Readonly<Record<string, Json>>,
): void {
  const shared = sharedOf(ctx, id, key);
  for (const [entry, value] of Object.entries(entries)) {
    if (value === null) shared.delete(entry);
    else if (JSON.stringify(shared.get(entry)) !== JSON.stringify(value))
      shared.set(entry, value);
  }
}

/** The maps a command is for, all of them there and free to change; else undefined. */
export function mapsIn(ctx: CommandContext, ids: unknown): ElementId[] | undefined {
  if (!Array.isArray(ids) || ids.length === 0) return undefined;
  const r = new Resolver(yLookup(ctx.doc));
  return ids.every(
    (id) =>
      typeof id === "string" && r.get(id)?.type === MAP_TYPE && canTarget(ctx, r, id),
  )
    ? (ids as ElementId[])
    : undefined;
}

export const recordOf = (args: unknown): Record<string, unknown> =>
  args !== null && typeof args === "object" ? (args as Record<string, unknown>) : {};

export const isTexts = (
  value: unknown,
  fits: (text: string) => boolean,
): value is string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((text) => typeof text === "string" && fits(text));

const isAreaId = (id: string): boolean => DATA_ID_PATTERN.test(id);

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** Gives maps a colour set, and takes away the colours the user gave the layers. */
export interface SetThemeArgs {
  readonly ids: readonly ElementId[];
  readonly theme: string;
}

/** What of the layers is colour, and goes when another set is chosen. */
const COLOURS: readonly string[] = ["fill", "color", "by"];

/** The entries of a map's layers that are colours of the user's own. */
export function ownColours({ layers }: Pick<MapModel, "layers">): string[] {
  return Object.entries(layers).flatMap(([layer, values]) =>
    Object.keys(values)
      .filter((property) => COLOURS.includes(property))
      .map((property) => `${layer}/${property}`),
  );
}

const setTheme = defineCommand<unknown, void>({
  name: "set-theme",
  label: mapLabel("theme"),
  undoLabel: mapLabel("theme.step"),
  quick: true,
  enabled: (ctx, args) => {
    const { ids, theme } = recordOf(args);
    return isThemeName(theme) && mapsIn(ctx, ids) !== undefined;
  },
  execute(ctx, args) {
    const { ids, theme } = args as SetThemeArgs;
    edit(ctx.doc, () => {
      for (const id of ids) {
        const entries = Object.fromEntries(
          ownColours(modelOf(ctx, id)).map((entry) => [entry, null]),
        );
        writeEntries(ctx, id, "layers", entries);
        updateElementData(ctx, id, { theme });
        noteMap(ctx.doc, id);
      }
    });
  },
});

/** Sets properties of one layer; null for the colour set's own. */
export interface SetLayerArgs {
  readonly ids: readonly ElementId[];
  readonly layer: LayerName;
  readonly values: { readonly [property: string]: Json };
}

const setLayer = defineCommand<unknown, void>({
  name: "set-layer",
  label: mapLabel("layers"),
  undoLabel: mapLabel("layers.step"),
  quick: true,
  enabled(ctx, args) {
    const { ids, layer, values } = recordOf(args);
    if (typeof layer !== "string" || !Object.hasOwn(LAYERS, layer)) return false;
    const properties: readonly string[] = LAYERS[layer as LayerName];
    const entries = Object.entries(recordOf(values));
    return (
      entries.length > 0 &&
      entries.every(
        ([property, value]) =>
          properties.includes(property) &&
          (value === null || isLayerValue(layer, property, value)),
      ) &&
      mapsIn(ctx, ids) !== undefined
    );
  },
  execute(ctx, args) {
    const { ids, layer, values } = args as SetLayerArgs;
    const entries = Object.fromEntries(
      Object.entries(values).map(([property, value]) => [`${layer}/${property}`, value]),
    );
    edit(ctx.doc, () => {
      for (const id of ids) {
        writeEntries(ctx, id, "layers", entries);
        noteMap(ctx.doc, id);
      }
    });
  },
});

/** Colours areas of a map: countries, disputed areas, provinces. Null for the colour set's. */
export interface ColourAreasArgs {
  readonly id: ElementId;
  readonly parts: readonly string[];
  readonly fill: Json;
}

const colourAreas = defineCommand<unknown, void>({
  name: "colour-areas",
  label: mapLabel("areas.colour"),
  undoLabel: mapLabel("areas.colour.step"),
  quick: true,
  enabled(ctx, args) {
    const { id, parts, fill } = recordOf(args);
    return (
      isTexts(parts, isAreaId) &&
      (fill === null || readFill(fill) !== undefined) &&
      mapsIn(ctx, [id]) !== undefined
    );
  },
  execute(ctx, args) {
    const { id, parts, fill } = args as ColourAreasArgs;
    const value: Json = fill === null ? null : ({ fill: readFill(fill)! } as Json);
    edit(ctx.doc, () => {
      writeEntries(
        ctx,
        id,
        "areas",
        Object.fromEntries(parts.map((part) => [part, value])),
      );
      noteMap(ctx.doc, id);
    });
  },
});

/** Delete while areas are picked: back to the colour set's colours. */
const clearAreas = defineCommand<unknown, void>({
  name: "clear-areas",
  label: mapLabel("areas.clear"),
  undoLabel: mapLabel("areas.colour.step"),
  quick: true,
  enabled(ctx, args) {
    const { id, parts } = recordOf(args);
    if (!isTexts(parts, isAreaId) || mapsIn(ctx, [id]) === undefined) return false;
    const { areas } = modelOf(ctx, id as ElementId);
    return parts.some((part) => areas.has(part));
  },
  execute(ctx, args) {
    const { id, parts } = args as Omit<ColourAreasArgs, "fill">;
    ctx.run(MAP_COMMANDS.colourAreas, { id, parts, fill: null });
  },
});

/** Shows disputed areas in a way of the user's own, or (null) as the set has them. */
export interface PlaceAreasArgs {
  readonly id: ElementId;
  readonly parts: readonly string[];
  readonly placing: Json;
}

const placeAreas = defineCommand<unknown, void>({
  name: "place-areas",
  label: mapLabel("borders.shown"),
  undoLabel: mapLabel("borders.step"),
  quick: true,
  enabled(ctx, args) {
    const { id, parts, placing } = recordOf(args);
    return (
      isTexts(parts, isAreaId) &&
      (placing === null || isPlacing(placing)) &&
      mapsIn(ctx, [id]) !== undefined
    );
  },
  execute(ctx, args) {
    const { id, parts, placing } = args as PlaceAreasArgs;
    edit(ctx.doc, () => {
      writeEntries(
        ctx,
        id,
        "disputed",
        Object.fromEntries(parts.map((part) => [part, placing])),
      );
      noteMap(ctx.doc, id);
    });
  },
});

/** Says which set of borders maps follow, or that every disputed area is marked (`ALL_MARKED`). */
export interface SetRecognitionArgs {
  readonly ids: readonly ElementId[];
  readonly recognition: string;
}

const setRecognition = defineCommand<unknown, void>({
  name: "set-recognition",
  label: mapLabel("borders.set"),
  undoLabel: mapLabel("borders.step"),
  quick: true,
  enabled: (ctx, args) => {
    const { ids, recognition } = recordOf(args);
    return isRecognition(recognition) && mapsIn(ctx, ids) !== undefined;
  },
  execute(ctx, args) {
    const { ids, recognition } = args as SetRecognitionArgs;
    edit(ctx.doc, () => {
      for (const id of ids) {
        updateElementData(ctx, id, { recognition } satisfies ElementData);
        noteMap(ctx.doc, id);
      }
    });
  },
});

/** Opens the tool that picks areas with every click, on the selected map. */
const pickAreas = defineCommand<unknown, boolean>({
  name: "pick-areas",
  label: mapLabel("areas.tool"),
  description: mapLabel("areas.tool.description"),
  icon: "map-colour",
  quick: true,
  undoable: false,
  // The short name: the description is a sentence, and the button would be read as it.
  selectionToolbar: { label: mapLabel("areas.tool") },
  selectionMenu: { group: "map" },
  visible(ctx) {
    const found = mapOf(ctx, ctx.services.selection.get());
    if (found === null) return false;
    const model = modelOf(ctx, found.id);
    if (model.cut?.level === undefined) return true;
    // One of details can be without countries (docs/adr/0090-fine-borders.md).
    const cut = cutOfMap(model, ctx.services.decoded);
    return cut === null || hasCountries(cut);
  },
  active: (ctx) => ctx.services.tools.current() === AREAS_TOOL,
  enabled(ctx, args) {
    const found = mapOf(ctx, recordOf(args)["ids"]);
    return found !== null && mapsIn(ctx, [found.id]) !== undefined;
  },
  execute(ctx, args) {
    const { services } = ctx;
    if (services.tools.current() === AREAS_TOOL) {
      services.tools.pickDefault();
      return true;
    }
    const found = mapOf(ctx, recordOf(args)["ids"]);
    if (found === null) return false;
    services.selection.set([found.frame ?? found.id]);
    // What is picked with one tool is let go of by the next: these stay.
    const picked = services.parts.get();
    const isPicked = services.tools.pick(AREAS_TOOL);
    if (isPicked && picked?.id === found.id) services.parts.set(picked);
    return isPicked;
  },
});

export const styleCommands = [
  setTheme,
  setLayer,
  colourAreas,
  clearAreas,
  placeAreas,
  setRecognition,
  pickAreas,
];
