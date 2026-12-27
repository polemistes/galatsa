// SPDX-License-Identifier: GPL-3.0-or-later

// The name in an area, the editing part (docs/adr/0084-areas-on-a-map.md): "Write a
// name in it" begins the writing, and gives a shape that was made without a name a
// text for it first; the letters' size, colour and style are fields of the shape.

import { Resolver, type ElementId, type Json } from "@galatsa/core";
import { edit, yLookup } from "@galatsa/core/ydoc";
import {
  defineCommand,
  documentSettings,
  readData,
  updateElementData,
  type CommandContext,
  type CommandDefinition,
  type FieldChange,
  type FieldDefinition,
} from "@galatsa/extension-api/editing";
import { canTarget } from "@galatsa/extension-basics";
import { isColorValue } from "@galatsa/extension-api";
import { isScale, isStyleName, styleOptions } from "@galatsa/extension-text";
import { emptyName, isArea, lookOfArea } from "./areas.ts";
import { shapeLabel } from "./kind.ts";
import { readShape, type KindTable, type ShapeModel } from "./model.ts";
import { lettersOf } from "./name.ts";

/** How large the letters are where nothing under the area says so, in pixels on the screen. */
const PIXELS = 22;
const DARK = "#1e293b";

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

/** What a field of the name may be set to; `size` is the style's times `textScale`. */
const FITS: { readonly [key: string]: (value: Json) => boolean } = {
  size: (value) => typeof value === "number" && value > 0 && Number.isFinite(value),
  textColor: isColorValue,
  textOutline: (value) => value === null || isColorValue(value),
  textStyle: isStyleName,
};

export function nameCommands(
  table: KindTable,
  typeId: string,
  addName: string,
): CommandDefinition<unknown, unknown>[] {
  const modelOf = (ctx: CommandContext, id: ElementId): ShapeModel =>
    readShape(table, readData(ctx, id), () => {}, documentSettings(ctx));
  /** Shapes that may be changed, or undefined. */
  const shapesIn = (ctx: CommandContext, ids: unknown): ElementId[] | undefined => {
    if (!Array.isArray(ids) || ids.length === 0) return undefined;
    const r = new Resolver(yLookup(ctx.doc));
    return ids.every(
      (id) =>
        typeof id === "string" && r.get(id)?.type === typeId && canTarget(ctx, r, id),
    )
      ? (ids as ElementId[])
      : undefined;
  };
  /** The one area among some elements, where that is all they are. */
  const areaIn = (ctx: CommandContext, ids: unknown): ElementId | null => {
    // Asked at every step of the camera while anything is selected: hundreds are none.
    if (!Array.isArray(ids) || ids.length !== 1) return null;
    const [id] = shapesIn(ctx, ids) ?? [];
    return id !== undefined && isArea(table, readData(ctx, id)) ? id : null;
  };

  const setName = defineCommand<unknown, unknown>({
    name: "set-name",
    label: shapeLabel("name.change"),
    undoLabel: shapeLabel("name.change.step"),
    quick: true,
    enabled(ctx, args) {
      const { ids, key, value } = record(args);
      if (typeof key !== "string" || !Object.hasOwn(FITS, key)) return false;
      if (!FITS[key]!(value as Json)) return false;
      return (
        shapesIn(ctx, ids)?.every((id) => {
          const { name } = modelOf(ctx, id);
          if (name === null || key !== "size") return name !== null;
          return isScale((name.scale * (value as number)) / name.look.fontSize);
        }) === true
      );
    },
    execute(ctx, args) {
      const { ids, key, value } = args as FieldChange;
      edit(ctx.doc, () => {
        for (const id of ids) {
          const { scale, look } = modelOf(ctx, id).name!;
          updateElementData(
            ctx,
            id,
            key === "size"
              ? { textScale: (scale * (value as number)) / look.fontSize }
              : { [key]: value },
          );
        }
      });
    },
  });

  const add = defineCommand<unknown, unknown>({
    name: "add-name",
    label: shapeLabel("name.write"),
    undoLabel: shapeLabel("name.change.step"),
    quick: true,
    internal: true,
    enabled: (ctx, args) => {
      const id = areaIn(ctx, record(args)["ids"]);
      return id !== null && modelOf(ctx, id).name === null;
    },
    execute(ctx, args) {
      const id = areaIn(ctx, record(args)["ids"])!;
      const r = new Resolver(yLookup(ctx.doc));
      const box = { ...r.localPosition(id), ...r.get(id)!.size! };
      const { zoom } = ctx.services.camera.get();
      const pixel = zoom > 0 && Number.isFinite(zoom) ? 1 / zoom : 1;
      const look = lookOfArea(ctx, table, typeId, r.parentOf(id), box) ?? {
        ...{ fill: DARK, outline: DARK, outlineWidth: 0 },
        ...{ textSize: PIXELS * pixel, textColor: DARK, textOutline: "#ffffff" },
      };
      updateElementData(ctx, id, emptyName(ctx, look));
    },
  });

  const write = defineCommand<unknown, unknown>({
    name: "write-name",
    label: shapeLabel("name.write"),
    description: shapeLabel("name.write.description"),
    quick: true,
    // Beginning to write is no step; `add-name` is one, where it is needed.
    undoable: false,
    search: true,
    selectionMenu: { group: "area" },
    visible: (ctx) => areaIn(ctx, ctx.services.selection.get()) !== null,
    enabled: (ctx, args) => areaIn(ctx, record(args)["ids"]) !== null,
    execute(ctx, args) {
      const id = areaIn(ctx, record(args)["ids"])!;
      if (modelOf(ctx, id).name === null) ctx.run(addName, { ids: [id] });
      return ctx.services.text.edit(id);
    },
  });
  return [write, add, setName];
}

/** Whether a shape has a name that is written. */
const isNamed = ({ name }: ShapeModel): boolean =>
  name !== null && lettersOf(name) !== "";

/** The properties of the letters, of a shape that has some. */
export function nameFields(command: string): FieldDefinition<ShapeModel>[] {
  return [
    {
      key: "size",
      label: shapeLabel("name.size"),
      quick: true,
      control: { kind: "number", min: 0.001, max: 1_000_000 },
      get: ({ name }) => Number((name?.look.fontSize ?? 1).toPrecision(3)),
      applies: isNamed,
      command,
    },
    {
      key: "textColor",
      label: shapeLabel("name.color"),
      quick: true,
      control: { kind: "color" },
      get: ({ name }) => name?.look.color ?? DARK,
      applies: isNamed,
      command,
    },
    {
      key: "textStyle",
      label: shapeLabel("name.style"),
      control: { kind: "select", options: [] },
      options: styleOptions,
      get: ({ name }) => name?.style ?? "body",
      applies: isNamed,
      command,
    },
    {
      key: "textOutline",
      label: shapeLabel("name.outline"),
      control: { kind: "color", allowNone: true },
      get: ({ name }) => name?.outline ?? null,
      applies: isNamed,
      command,
    },
  ];
}
