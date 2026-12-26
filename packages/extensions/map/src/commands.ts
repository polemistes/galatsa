// SPDX-License-Identifier: GPL-3.0-or-later

// The map's commands (docs/adr/0073-the-map-element.md). So far one, which
// puts a map with its data in the document. No part of the interface runs it
// yet: making the data takes a moment, so whoever makes it runs the command
// when it is done.

import {
  ASSET_ID_PATTERN,
  type AssetId,
  type AssetInfo,
  type ElementData,
  type ElementId,
} from "@galatsa/core";
import { addAsset } from "@galatsa/core/ydoc";
import { defineCommand, insertElement } from "@galatsa/extension-api/editing";
import {
  CUT_MEDIA_TYPE,
  MAP_EXTENSION,
  MAP_TYPE,
  isRecognition,
  isView,
  type MapView,
} from "./model.ts";
import { mapLabel } from "./view.ts";

export const MAP_COMMANDS = {
  insert: `${MAP_EXTENSION}/insert`,
} as const;

export interface InsertMapArgs {
  readonly view: MapView;
  /** The cut made for the view: the stored asset, and its description. */
  readonly cut: { readonly asset: AssetId; readonly info: AssetInfo };
  /** Top-left corner of the box, in the parent's space (default: the middle of the view). */
  readonly x?: number;
  readonly y?: number;
  readonly w: number;
  readonly h: number;
  readonly parent?: ElementId | null;
  readonly name?: string;
  /** Default: the program's language. */
  readonly language?: string;
  /** The set of borders the map follows (default the United Nations'). */
  readonly recognition?: string;
}

/**
 * A new map's data. Its shared maps are there from the start: made only when
 * the first colour is chosen, two users who choose at the same time would each
 * make one, and one of them would be lost.
 */
export function newMapData(options: {
  readonly view: MapView;
  readonly cut: AssetId | null;
  readonly language: string;
  readonly recognition?: string | undefined;
}): ElementData {
  const { view, cut, language, recognition } = options;
  const map = { $y: "map", entries: {} };
  return {
    view,
    cut: cut === null ? null : { asset: cut, for: view.id },
    layers: map,
    areas: map,
    disputed: map,
    names: map,
    language,
    ...(recognition === undefined ? {} : { recognition }),
  } as unknown as ElementData;
}

function isInsert(args: unknown): args is InsertMapArgs {
  if (args === null || typeof args !== "object") return false;
  const { view, cut, x, y, w, h, recognition } = args as Partial<InsertMapArgs>;
  const optional = (value: unknown): boolean =>
    value === undefined || (typeof value === "number" && Number.isFinite(value));
  return (
    isView(view) &&
    typeof cut?.asset === "string" &&
    ASSET_ID_PATTERN.test(cut.asset) &&
    cut.info?.mediaType === CUT_MEDIA_TYPE &&
    [w, h].every((n) => typeof n === "number" && Number.isFinite(n) && n > 0) &&
    [x, y].every(optional) &&
    (recognition === undefined || isRecognition(recognition))
  );
}

const insert = defineCommand<unknown, ElementId>({
  name: "insert",
  label: mapLabel("insert"),
  undoLabel: mapLabel("insert.step"),
  quick: true,
  internal: true,
  enabled: (_ctx, args) => isInsert(args),
  execute(ctx, args) {
    const { view, cut, x, y, w, h, parent, name, language, recognition } =
      args as InsertMapArgs;
    // The reference and the description of the asset in one command.
    addAsset(ctx.doc, cut.asset, cut.info);
    const seen = ctx.services.camera.viewport();
    return insertElement(ctx, {
      type: MAP_TYPE,
      parent: parent ?? null,
      x: x ?? seen.x + seen.w / 2 - w / 2,
      y: y ?? seen.y + seen.h / 2 - h / 2,
      size: { w, h },
      ...(name !== undefined ? { name } : {}),
      data: newMapData({
        view,
        cut: cut.asset,
        language: language ?? ctx.services.language.locale(),
        recognition,
      }),
    });
  },
});

export const mapCommands = [insert];
