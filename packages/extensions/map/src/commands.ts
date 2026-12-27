// SPDX-License-Identifier: GPL-3.0-or-later

// The map's commands. The user's (docs/adr/0074-inserting-a-map.md): `new`
// makes a map, a frame with the map as what it shows; `set-view` says what a
// map shows; `change-view` opens the tool to choose it with. The map's data is
// not in any of them: the editor has it made when it is wanted (derive.ts). Those
// that say how a map looks are in style.ts.
//
// Two building blocks for tests and for what makes maps with their data at
// hand (docs/adr/0073-the-map-element.md): `insert` puts a map with its data in
// the document, without a frame, and `make` makes the data first, as work the
// editor's imports run.

import {
  ASSET_ID_PATTERN,
  FRAME_TYPE,
  Resolver,
  type AssetId,
  type AssetInfo,
  type ElementData,
  type ElementId,
  type Json,
} from "@galatsa/core";
import { addAsset, renameElement, setData, yLookup } from "@galatsa/core/ydoc";
import {
  BACKGROUND_SLOT,
  defineCommand,
  frameFillers,
  insertElement,
  readData,
  throwIfCancelled,
  updateElementData,
  type CommandContext,
  type EditorServices,
} from "@galatsa/extension-api/editing";
import { BASICS, canTarget, elementName } from "@galatsa/extension-basics";
import type * as Y from "yjs";
import { cutLanguages, signalOf } from "./derive.ts";
import en from "./messages/en.ts";
import nb from "./messages/nb.ts";
import {
  CUT_MEDIA_TYPE,
  MAP_EXTENSION,
  MAP_TYPE,
  RELIEF_MEDIA_TYPE,
  isRecognition,
  isView,
  readMap,
  type MadeFor,
  type MapModel,
  type MapView,
} from "./model.ts";
import { newMapData } from "./new-map.ts";
import { mapBefore, noteMap } from "./last-map.ts";
import { mapLabel } from "./view.ts";
import { mapMaker } from "./workshop.ts";

export const MAP_COMMANDS = {
  new: `${MAP_EXTENSION}/new`,
  setView: `${MAP_EXTENSION}/set-view`,
  changeView: `${MAP_EXTENSION}/change-view`,
  setTheme: `${MAP_EXTENSION}/set-theme`,
  setLayer: `${MAP_EXTENSION}/set-layer`,
  colourAreas: `${MAP_EXTENSION}/colour-areas`,
  clearAreas: `${MAP_EXTENSION}/clear-areas`,
  placeAreas: `${MAP_EXTENSION}/place-areas`,
  setRecognition: `${MAP_EXTENSION}/set-recognition`,
  pickAreas: `${MAP_EXTENSION}/pick-areas`,
  setLayers: `${MAP_EXTENSION}/set-layers`,
  moveNames: `${MAP_EXTENSION}/move-names`,
  hideNames: `${MAP_EXTENSION}/hide-names`,
  rename: `${MAP_EXTENSION}/rename`,
  resetNames: `${MAP_EXTENSION}/reset-names`,
  setLanguage: `${MAP_EXTENSION}/set-language`,
  removeParts: `${MAP_EXTENSION}/remove-parts`,
  updateData: `${MAP_EXTENSION}/update-data`,
  renewData: `${MAP_EXTENSION}/renew-data`,
  fetchHeights: `${MAP_EXTENSION}/fetch-heights`,
  useHeights: `${MAP_EXTENSION}/use-heights`,
  loosen: `${MAP_EXTENSION}/loosen`,
  fasten: `${MAP_EXTENSION}/fasten`,
  insertPlace: `${MAP_EXTENSION}/insert-place`,
  addPlace: `${MAP_EXTENSION}/add-place`,
  ownPlaces: `${MAP_EXTENSION}/own-places`,
  setPlace: `${MAP_EXTENSION}/set-place`,
  setSymbol: `${MAP_EXTENSION}/set-symbol`,
  putName: `${MAP_EXTENSION}/put-name`,
  makeArea: `${MAP_EXTENSION}/make-area`,
  insertArea: `${MAP_EXTENSION}/insert-area`,
  drawArea: `${MAP_EXTENSION}/draw-area`,
  followLines: `${MAP_EXTENSION}/follow-lines`,
  chooseFile: `${MAP_EXTENSION}/choose-from-file`,
  insertFile: `${MAP_EXTENSION}/insert-file`,
  insert: `${MAP_EXTENSION}/insert`,
  make: `${MAP_EXTENSION}/make`,
} as const;

/** In the toolbar's Insert menu: draws the frame of a new map, or finds the place it shows. */
export const NEW_MAP_TOOL = `${MAP_EXTENSION}/new-map`;
/** Chooses what the selected map shows. */
export const VIEW_TOOL = `${MAP_EXTENSION}/view`;

/** Puts places on a map (place-tool.ts). */
export const PLACE_TOOL = `${MAP_EXTENSION}/place`;

/** Picks countries and other areas of the selected map (areas-tool.ts). */
export const AREAS_TOOL = `${MAP_EXTENSION}/areas`;

/** Draws an area on a map, point by point (areas-make.ts). */
export const DRAW_AREA_TOOL = `${MAP_EXTENSION}/draw-area`;

/** Asks what of a map file is to come on a map (files/tool.ts). */
export const FILE_TOOL = `${MAP_EXTENSION}/from-file`;

/** The longest name a map's frame is given from a place. */
const LONGEST_NAME = 200;

// ---------------------------------------------------------------------------
// Finding a map
// ---------------------------------------------------------------------------

/** A map, and the frame it fills, if it does. */
export interface FoundMap {
  readonly id: ElementId;
  readonly frame: ElementId | null;
}

/**
 * The map that what is selected stands for: the frame it fills, or the map
 * itself where it has no frame. Null for anything else.
 */
export function mapOf(
  env: Pick<CommandContext, "doc" | "extensions">,
  ids: unknown,
): FoundMap | null {
  if (!Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== "string") return null;
  const id: ElementId = ids[0];
  const r = new Resolver(yLookup(env.doc));
  const type = r.get(id)?.type;
  if (type === undefined || r.isGone(id)) return null;
  if (type === MAP_TYPE) {
    const parent = r.parentOf(id);
    const fills =
      parent !== null && frameFillers(env, parent, r).some((filler) => filler.id === id);
    return { id, frame: fills ? parent : null };
  }
  if (type !== FRAME_TYPE) return null;
  const map = frameFillers(env, id, r).find((filler) => filler.type.id === MAP_TYPE);
  return map === undefined ? null : { id: map.id, frame: id };
}

/** A map's model as the document has it. */
export function modelOf(env: Pick<CommandContext, "doc">, id: ElementId): MapModel {
  return readMap(readData(env, id), () => {});
}

/** The elements a command from a menu or a toolbar is given. */
export function idsOf(args: unknown): unknown {
  return args !== null && typeof args === "object" ? (args as { ids?: unknown }).ids : [];
}

/** Whether the user may change what a map shows. */
export function changeable(ctx: CommandContext, id: ElementId): boolean {
  const r = new Resolver(yLookup(ctx.doc));
  return r.get(id)?.type === MAP_TYPE && canTarget(ctx, r, id);
}

// ---------------------------------------------------------------------------
// The user's commands
// ---------------------------------------------------------------------------

export interface NewMapArgs {
  readonly view: MapView;
  /** The frame, in the space of `parent`. */
  readonly rect: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
  readonly parent?: ElementId | null;
  /** The place the map shows: the frame's name. Default: "Map". */
  readonly place?: string;
}

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function isNew(args: unknown): args is NewMapArgs {
  if (args === null || typeof args !== "object") return false;
  const { view, rect } = args as Partial<NewMapArgs>;
  return (
    isView(view) &&
    rect !== null &&
    typeof rect === "object" &&
    [rect.x, rect.y, rect.w, rect.h].every(finite) &&
    rect.w > 0 &&
    rect.h > 0
  );
}

/** The names frames got here from a place, since the document was opened. */
const givenNames = new WeakMap<Y.Doc, Map<ElementId, string>>();

/** Names a map's frame after a place. */
function giveName(doc: Y.Doc, frame: ElementId, place: string): void {
  const name = place.slice(0, LONGEST_NAME);
  renameElement(doc, frame, name);
  const given = givenNames.get(doc) ?? new Map<ElementId, string>();
  givenNames.set(doc, given.set(frame, name));
}

/** Whether nobody has named a map's frame: it has the name a new one gets, or one it got here. */
function isUnnamed(doc: Y.Doc, frame: ElementId): boolean {
  const name = elementName(doc, frame);
  return (
    name === "" ||
    name === nb.name ||
    name === en.name ||
    name === givenNames.get(doc)?.get(frame)
  );
}

const plainName = (services: EditorServices): string =>
  services.language.t(mapLabel("name"));

const newMap = defineCommand<
  unknown,
  { readonly frame: ElementId; readonly map: ElementId }
>({
  name: "new",
  label: mapLabel("insert"),
  undoLabel: mapLabel("insert.step"),
  quick: true,
  enabled: (_ctx, args) => isNew(args),
  execute(ctx, args) {
    const { view, rect, parent, place } = args as NewMapArgs;
    const { services } = ctx;
    // Two maps of one presentation do not contradict each other.
    const before = mapBefore(ctx);
    const frame = ctx.run<ElementId>(BASICS.frame, {
      rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
      parent: parent ?? null,
    });
    // What lies on the map is cut off at its edge, as the map is.
    setData(ctx.doc, frame, "clip", true);
    if (place === undefined) renameElement(ctx.doc, frame, plainName(services));
    else giveName(ctx.doc, frame, place);
    const map = insertElement(ctx, {
      type: MAP_TYPE,
      parent: frame,
      x: 0,
      y: 0,
      size: { w: rect.w, h: rect.h },
      ext: { [BACKGROUND_SLOT]: true },
      data: newMapData({
        view,
        cut: null,
        language: services.language.locale(),
        theme: before?.theme,
        recognition: before?.recognition,
      }),
    });
    noteMap(ctx.doc, map);
    services.selection.set([frame]);
    return { frame, map };
  },
});

export interface SetViewArgs {
  readonly id: ElementId;
  readonly view: MapView;
  /** The place that was looked for: names the frame, unless it has a name. */
  readonly place?: string;
}

/** Whether two views show the same, whatever their ids. */
export function sameView(a: MapView, b: MapView): boolean {
  const flat = ({ id: _, ...view }: MapView): string =>
    JSON.stringify(Object.entries(view).sort(([x], [y]) => (x < y ? -1 : 1)));
  return flat(a) === flat(b);
}

function readSetView(ctx: CommandContext, args: unknown): SetViewArgs | undefined {
  if (args === null || typeof args !== "object") return undefined;
  const { id, view, place } = args as Partial<SetViewArgs>;
  if (typeof id !== "string" || !isView(view) || !changeable(ctx, id)) return undefined;
  if (place !== undefined && typeof place !== "string") return undefined;
  if (sameView(view, modelOf(ctx, id).view)) return undefined;
  return { id, view, ...(place === undefined ? {} : { place }) };
}

const setView = defineCommand<unknown, void>({
  name: "set-view",
  label: mapLabel("change-view"),
  undoLabel: mapLabel("change-view.step"),
  quick: true,
  enabled: (ctx, args) => readSetView(ctx, args) !== undefined,
  execute(ctx, args) {
    const read = readSetView(ctx, args);
    if (read === undefined) throw new Error("Not a view of a map that can be changed");
    const { id, view, place } = read;
    updateElementData(ctx, id, { view } as unknown as ElementData);
    const frame = mapOf(ctx, [id])?.frame ?? null;
    if (place !== undefined && frame !== null && isUnnamed(ctx.doc, frame))
      giveName(ctx.doc, frame, place);
  },
});

const changeView = defineCommand<unknown, boolean>({
  name: "change-view",
  label: mapLabel("change-view"),
  icon: "map-view",
  quick: true,
  // Choosing changes nothing by itself: `set-view` does when the user is done.
  undoable: false,
  selectionToolbar: {},
  selectionMenu: { group: "map" },
  visible: (ctx) => mapOf(ctx, ctx.services.selection.get()) !== null,
  enabled(ctx, args) {
    const found = mapOf(ctx, idsOf(args));
    return found !== null && changeable(ctx, found.id);
  },
  execute(ctx, args) {
    const found = mapOf(ctx, idsOf(args));
    if (found === null) return false;
    ctx.services.selection.set([found.frame ?? found.id]);
    return ctx.services.tools.pick(VIEW_TOOL);
  },
});

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

interface StoredAsset {
  readonly asset: AssetId;
  readonly info: AssetInfo;
}

export interface InsertMapArgs {
  readonly view: MapView;
  /** The cut made for the view: the stored asset, and its description. */
  readonly cut: StoredAsset;
  /** Its relief and its height bands, the same way. */
  readonly relief?: StoredAsset;
  readonly heights?: StoredAsset;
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
  /** The entries of `layers` (docs/adr/0071): what the user chose. */
  readonly layers?: { readonly [key: string]: Json };
}

/** What `make` gets: as `insert`, without the cut it makes. */
export type MakeMapArgs = Omit<InsertMapArgs, "cut" | "relief" | "heights">;

function isInsert(args: unknown): args is InsertMapArgs {
  if (!isMake(args)) return false;
  const { cut, relief, heights } = args as Partial<InsertMapArgs>;
  const isStored = (stored: StoredAsset | undefined, mediaType: string): boolean =>
    typeof stored?.asset === "string" &&
    ASSET_ID_PATTERN.test(stored.asset) &&
    stored.info?.mediaType === mediaType;
  return (
    isStored(cut, CUT_MEDIA_TYPE) &&
    (relief === undefined || isStored(relief, RELIEF_MEDIA_TYPE)) &&
    (heights === undefined || isStored(heights, CUT_MEDIA_TYPE))
  );
}

function isMake(args: unknown): args is MakeMapArgs {
  if (args === null || typeof args !== "object") return false;
  const { view, x, y, w, h, recognition } = args as Partial<MakeMapArgs>;
  const optional = (value: unknown): boolean => value === undefined || finite(value);
  return (
    isView(view) &&
    [w, h].every((n) => finite(n) && n > 0) &&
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
    const { view, cut, relief, heights, x, y, w, h, parent, name, language, ...more } =
      args as InsertMapArgs;
    // The references and the descriptions of the assets in one command.
    const made = (stored: StoredAsset | undefined): MadeFor | null => {
      if (stored === undefined) return null;
      addAsset(ctx.doc, stored.asset, stored.info);
      return { asset: stored.asset, for: view.id, aspect: h / w };
    };
    const seen = ctx.services.camera.viewport();
    return insertElement(ctx, {
      type: MAP_TYPE,
      parent: parent ?? null,
      x: x ?? seen.x + seen.w / 2 - w / 2,
      y: y ?? seen.y + seen.h / 2 - h / 2,
      size: { w, h },
      ...(name !== undefined ? { name } : {}),
      data: {
        ...newMapData({
          view,
          cut: { asset: cut.asset, aspect: h / w },
          language: language ?? ctx.services.language.locale(),
          recognition: more.recognition,
        }),
        cut: made(cut),
        relief: made(relief),
        heights: made(heights),
        layers: { $y: "map", entries: more.layers ?? {} },
      } as unknown as ElementData,
    });
  },
});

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
        const { bytes } = await mapMaker()
          .make(
            { view: map.view, aspect: map.h / map.w, languages: cutLanguages(language) },
            signalOf(context.cancellation),
          )
          .catch((error: unknown) => {
            throwIfCancelled(context.cancellation);
            throw error;
          });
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

export const mapCommands = [newMap, setView, changeView, insert, make];
