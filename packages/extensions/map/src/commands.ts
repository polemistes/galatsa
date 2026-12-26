// SPDX-License-Identifier: GPL-3.0-or-later

// The map's commands (docs/adr/0073-the-map-element.md). `insert` puts a map
// with its data in the document. `make` makes the data for a view first, as work
// the editor's imports run (with progress and a way to cancel), since that takes
// a moment, and then runs `insert`. No part of the interface runs either yet.

import {
  ASSET_ID_PATTERN,
  type AssetId,
  type AssetInfo,
  type ElementData,
  type ElementId,
} from "@galatsa/core";
import { addAsset } from "@galatsa/core/ydoc";
import {
  defineCommand,
  insertElement,
  throwIfCancelled,
} from "@galatsa/extension-api/editing";
import { CutMaker } from "./make/client.ts";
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
  make: `${MAP_EXTENSION}/make`,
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

/** What `make` gets: as `insert`, without the cut it makes. */
export type MakeMapArgs = Omit<InsertMapArgs, "cut">;

/** The languages a cut's names are kept in, beside the map's own. */
const CUT_LANGUAGES = ["nb", "nn", "en"] as const;

/** The languages of the names in the cut of a map in `language`. */
export function cutLanguages(language: string): string[] {
  return [...new Set<string>([...CUT_LANGUAGES, language])];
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
  const cut = isMake(args) ? (args as Partial<InsertMapArgs>).cut : undefined;
  return (
    typeof cut?.asset === "string" &&
    ASSET_ID_PATTERN.test(cut.asset) &&
    cut.info?.mediaType === CUT_MEDIA_TYPE
  );
}

function isMake(args: unknown): args is MakeMapArgs {
  if (args === null || typeof args !== "object") return false;
  const { view, x, y, w, h, recognition } = args as Partial<MakeMapArgs>;
  const optional = (value: unknown): boolean =>
    value === undefined || (typeof value === "number" && Number.isFinite(value));
  return (
    isView(view) &&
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

/** Made with the first map, and kept: it has the map data it has read. */
let maker: CutMaker | null = null;

const make = defineCommand<unknown, boolean>({
  name: "make",
  label: mapLabel("insert"),
  quick: true,
  internal: true,
  // `insert` is the undo step.
  undoable: false,
  enabled: (ctx, args) => isMake(args) && !ctx.services.imports.running(),
  execute(ctx, args) {
    const map = args as MakeMapArgs;
    const language = map.language ?? ctx.services.language.locale();
    return ctx.services.imports.start({
      async read(context) {
        const stop = new AbortController();
        const forget = context.cancellation.onCancel(() => stop.abort());
        maker ??= new CutMaker();
        const bytes = await maker
          .make(
            { view: map.view, aspect: map.h / map.w, languages: cutLanguages(language) },
            stop.signal,
          )
          .catch((error: unknown) => {
            throwIfCancelled(context.cancellation);
            throw error;
          })
          .finally(forget);
        const { id, info } = await context.assets.put(
          new Blob([bytes], { type: CUT_MEDIA_TYPE }),
          { mediaType: CUT_MEDIA_TYPE },
        );
        const insertion: InsertMapArgs = {
          ...map,
          language,
          cut: { asset: id, info },
        };
        return { command: MAP_COMMANDS.insert, args: insertion, notices: [] };
      },
    });
  },
});

export const mapCommands = [insert, make];
