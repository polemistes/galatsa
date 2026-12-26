// SPDX-License-Identifier: GPL-3.0-or-later

// What the user can say of a map's terrain (docs/adr/0079-map-topography.md):
// relief and height colours on or off and how strong they are, and forest on or
// off, as fields among the map's properties; the command they run; and what is
// taken out of the map when it no longer shows it.

import { Resolver, type ElementId } from "@galatsa/core";
import { dataMap, edit, setData, yLookup } from "@galatsa/core/ydoc";
import {
  defineCommand,
  updateElementData,
  type AfterCommand,
  type CommandContext,
  type FieldChange,
  type FieldDefinition,
} from "@galatsa/extension-api/editing";
import { canTarget } from "@galatsa/extension-basics";
import * as Y from "yjs";
import { modelOf } from "./commands.ts";
import { TERRAIN, showsTerrain } from "./derive.ts";
import { layersOf } from "./draw.ts";
import {
  MAP_EXTENSION,
  MAP_TYPE,
  isLayerValue,
  type LayerSet,
  type MapModel,
} from "./model.ts";
import { themeOf } from "./theme.ts";
import { mapLabel } from "./view.ts";

export const SET_TERRAIN = `${MAP_EXTENSION}/set-terrain`;

const look = (model: MapModel): LayerSet => layersOf(model, themeOf(model.theme));

const STRENGTH = { kind: "range", min: 0, max: 1, step: 0.05, percent: true } as const;

/** The fields, by the entry of `layers` each is. */
export const TERRAIN_FIELDS: readonly FieldDefinition<MapModel>[] = [
  {
    key: "relief/on",
    label: mapLabel("terrain.relief"),
    section: mapLabel("terrain"),
    quick: true,
    control: { kind: "toggle" },
    get: (model) => look(model).relief.on,
    command: SET_TERRAIN,
  },
  {
    key: "relief/strength",
    label: mapLabel("terrain.relief.strength"),
    section: mapLabel("terrain"),
    quick: true,
    control: STRENGTH,
    applies: (model) => look(model).relief.on,
    get: (model) => look(model).relief.strength,
    command: SET_TERRAIN,
  },
  {
    key: "heights/on",
    label: mapLabel("terrain.heights"),
    section: mapLabel("terrain"),
    quick: true,
    control: { kind: "toggle" },
    get: (model) => look(model).heights.on,
    command: SET_TERRAIN,
  },
  {
    key: "heights/strength",
    label: mapLabel("terrain.heights.strength"),
    section: mapLabel("terrain"),
    control: STRENGTH,
    applies: (model) => look(model).heights.on,
    get: (model) => look(model).heights.strength,
    command: SET_TERRAIN,
  },
  {
    key: "forest/on",
    label: mapLabel("terrain.forest"),
    section: mapLabel("terrain"),
    quick: true,
    control: { kind: "toggle" },
    get: (model) => look(model).forest.on,
    command: SET_TERRAIN,
  },
];

const KEYS: readonly string[] = TERRAIN_FIELDS.map(({ key }) => key);

function readChange(ctx: CommandContext, args: unknown): FieldChange | undefined {
  if (args === null || typeof args !== "object") return undefined;
  const { ids, key, value } = args as Partial<FieldChange>;
  if (typeof key !== "string" || !KEYS.includes(key) || value === undefined)
    return undefined;
  const [layer = "", property = ""] = key.split("/");
  if (!isLayerValue(layer, property, value)) return undefined;
  if (!Array.isArray(ids) || ids.length === 0) return undefined;
  const r = new Resolver(yLookup(ctx.doc));
  const isMap = (id: unknown): boolean =>
    typeof id === "string" && r.get(id)?.type === MAP_TYPE && canTarget(ctx, r, id);
  return (ids as unknown[]).every(isMap) ? { ids, key, value } : undefined;
}

export const setTerrain = defineCommand<unknown, void>({
  name: "set-terrain",
  label: mapLabel("terrain.set"),
  undoLabel: mapLabel("terrain.set.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) => readChange(ctx, args) !== undefined,
  execute(ctx, args) {
    const change = readChange(ctx, args);
    if (change === undefined) throw new Error("Not a choice of a map's terrain");
    edit(ctx.doc, () => {
      for (const id of change.ids) {
        const layers = dataMap(ctx.doc, id).get("layers");
        if (layers instanceof Y.Map) layers.set(change.key, change.value);
        else
          updateElementData(ctx, id, {
            layers: { $y: "map", entries: { [change.key]: change.value } },
          });
      }
    });
  },
});

/**
 * After a command: what was made for a layer a map no longer shows is taken
 * out of it, in the same undo step, whatever turned the layer off. The file
 * that is saved next is then without it, and an undo has it back.
 */
export const dropHiddenTerrain: AfterCommand = {
  name: "drop-hidden-terrain",
  run(ctx, moved, edited) {
    const r = new Resolver(yLookup(ctx.doc));
    for (const id of new Set<ElementId>([...moved, ...edited])) {
      if (r.get(id)?.type !== MAP_TYPE || r.isGone(id)) continue;
      const data = dataMap(ctx.doc, id);
      if (TERRAIN.every((key) => (data.get(key) ?? null) === null)) continue;
      const model = modelOf(ctx, id);
      for (const key of TERRAIN)
        if ((data.get(key) ?? null) !== null && !showsTerrain(model, key))
          setData(ctx.doc, id, key, null);
    }
  },
};
