// SPDX-License-Identifier: GPL-3.0-or-later

// Places on a map, the editing part (docs/adr/0082-places-and-pins.md): making one,
// at a point or where it is on Earth; making the towns of a map places of their
// own; how they look; and their name, written in place and dragged round the symbol
// (place-handles.ts). Where a place is on Earth is its pin (follow.ts), as for all
// that lies on a map.

import {
  Resolver,
  type ElementData,
  type ElementId,
  type Json,
  type Point,
} from "@galatsa/core";
import { dataMap, edit, yLookup } from "@galatsa/core/ydoc";
import {
  defineCommand,
  defineElementEditing,
  documentSettings,
  insertElement,
  isColorValue,
  readData,
  updateElementData,
  type CommandContext,
  type FieldChange,
  type FieldDefinition,
} from "@galatsa/extension-api/editing";
import { canTarget, isOpenContainer } from "@galatsa/extension-basics";
import {
  allHave,
  formatChars,
  isScale,
  linkedStops,
  readStyle,
  styleOptions,
  textLabel,
  wordAt,
} from "@galatsa/extension-text";
import * as Y from "yjs";
import { cutOfMap } from "./areas.ts";
import { MAP_COMMANDS, modelOf } from "./commands.ts";
import type { CutItem, MapCut } from "./cut.ts";
import { layersOf, lineUnit } from "./draw.ts";
import type { MapModel } from "./model.ts";
import { namePart, namesIn } from "./name-parts.ts";
import { namesOn } from "./names-on-map.ts";
import { elementsNow, mapFrameAround, mapIn, type MapInFrame } from "./on-map.ts";
import { planeOf, type Geo } from "./pin.ts";
import { placeHandles } from "./place-handles.ts";
import {
  MAX_MOVE,
  PLACE_OUTLINE,
  PLACE_TYPE,
  SIDES,
  namePlace,
  placeView,
  readPlace,
  sideNear,
  type PlaceModel,
  type Side,
} from "./place.ts";
import { DEFAULT_SYMBOL, SYMBOLS } from "./symbols.ts";
import { contrast, themeOf } from "./theme.ts";
import { mapLabel } from "./view.ts";

/** How large a new place's symbol and name are, in line units: larger than the towns of the map. */
const SYMBOL_SIZE = 18;
const NAME_SIZE = 26;
/** The same where there is no map under it, in pixels on the screen. */
const PIXELS = { symbol: 16, name: 22 } as const;
/** The longest name a place gets when it is made. */
const LONGEST = 1000;

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** A place's model as the document has it. */
export function placeOf(ctx: Pick<CommandContext, "doc">, id: ElementId): PlaceModel {
  return readPlace(readData(ctx, id), () => {}, documentSettings(ctx));
}

/** The places among some elements, where all are places the user may change; else undefined. */
function placesIn(ctx: CommandContext, ids: unknown): ElementId[] | undefined {
  if (!Array.isArray(ids) || ids.length === 0) return undefined;
  const r = new Resolver(yLookup(ctx.doc));
  const isPlace = (id: unknown): id is ElementId =>
    typeof id === "string" && r.get(id)?.type === PLACE_TYPE && canTarget(ctx, r, id);
  return ids.every(isPlace) ? ids : undefined;
}

// ---------------------------------------------------------------------------
// Making one
// ---------------------------------------------------------------------------

/** How a new place looks where it is made: as large, and in the colours, that suit the map under it. */
interface NewLook {
  readonly symbol: number;
  readonly name: number;
  readonly data: ElementData;
}

function lookOn(ctx: CommandContext, map: MapInFrame | null): NewLook {
  if (map === null) {
    const { zoom } = ctx.services.camera.get();
    const pixel = zoom > 0 && Number.isFinite(zoom) ? 1 / zoom : 1;
    return { symbol: PIXELS.symbol * pixel, name: PIXELS.name * pixel, data: {} };
  }
  const model = modelOf(ctx, map.id);
  const { color } = layersOf(model, themeOf(model.theme)).placeNames;
  const isDark = !color.startsWith("#") || contrast(color, "#ffffff") >= 4.5;
  const unit = lineUnit(map.box);
  return {
    symbol: SYMBOL_SIZE * unit,
    name: NAME_SIZE * unit,
    data: { color, textColor: color, outline: isDark ? PLACE_OUTLINE : "#101418" },
  };
}

/** The map that lies under what is put in a container; null for none. */
function mapUnder(ctx: CommandContext, parent: ElementId | null): MapInFrame | null {
  if (parent === null) return null;
  const now = elementsNow(ctx);
  const frame = mapIn(now, parent) === null ? mapFrameAround(now, parent) : parent;
  return frame === null ? null : mapIn(now, frame);
}

interface NewPlace {
  /** Its middle, in the space of `parent`. */
  readonly at: Point;
  readonly parent: ElementId | null;
  readonly name: string;
  readonly symbol?: string;
  readonly side?: Side;
  /** Instead of what suits the map under it. */
  readonly look?: Partial<NewLook>;
}

function makePlace(ctx: CommandContext, place: NewPlace): ElementId {
  const { at, parent, name, symbol = DEFAULT_SYMBOL, side = "e" } = place;
  const look = { ...lookOn(ctx, mapUnder(ctx, parent)), ...place.look };
  const body = readStyle(documentSettings(ctx), "body").fontSize;
  return insertElement(ctx, {
    type: PLACE_TYPE,
    parent,
    x: at.x - look.symbol / 2,
    y: at.y - look.symbol / 2,
    size: { w: look.symbol, h: look.symbol },
    data: {
      ...look.data,
      symbol,
      side,
      move: [0, 0],
      text: { $y: "text", delta: [{ insert: `${name.slice(0, LONGEST)}\n` }] },
      style: "body",
      scale: look.name / body,
    } as ElementData,
  });
}

export interface InsertPlaceArgs {
  /** The middle of its symbol, in the space of `parent`. */
  readonly x: number;
  readonly y: number;
  readonly parent?: ElementId | null;
  readonly name?: string;
}

/** Makes a place at a point: what a click with the tool does. */
const insertPlace = defineCommand<unknown, ElementId>({
  name: "insert-place",
  label: mapLabel("place.insert"),
  undoLabel: mapLabel("place.insert.step"),
  quick: true,
  enabled(ctx, args) {
    const { x, y, parent = null, name = "" } = record(args);
    if (!isNumber(x) || !isNumber(y) || typeof name !== "string") return false;
    if (parent !== null && typeof parent !== "string") return false;
    return isOpenContainer(new Resolver(yLookup(ctx.doc)), parent);
  },
  execute(ctx, args) {
    const { x, y, parent = null, name = "" } = args as InsertPlaceArgs;
    const id = makePlace(ctx, { at: { x, y }, parent, name });
    ctx.services.selection.set([id]);
    return id;
  },
});

export interface AddPlaceArgs {
  /** The frame of the map. */
  readonly frame: ElementId;
  /** Where on Earth. */
  readonly at: Geo;
  readonly name?: string;
  /** The town of the map's data it is: its own symbol and name are then hidden there. */
  readonly town?: string;
}

/** Where on Earth something is, on the map of a frame; null where the map does not show it. */
export function pointOnMap(
  ctx: Pick<CommandContext, "doc">,
  frame: ElementId,
  at: Geo,
): { readonly map: MapInFrame; readonly point: Point } | null {
  const map = mapIn(elementsNow(ctx), frame);
  const point = map === null ? null : (planeOf(map)?.toMap(at) ?? null);
  if (map === null || point === null) return null;
  const { x, y, w, h } = map.box;
  const isSeen = point.x >= x && point.y >= y && point.x <= x + w && point.y <= y + h;
  return isSeen ? { map, point } : null;
}

const isTown = (id: unknown): id is string => typeof id === "string" && /^p:/.test(id);

/** Makes a place where it is on Earth: one that was looked for. */
const addPlace = defineCommand<unknown, ElementId>({
  name: "add-place",
  label: mapLabel("place.insert"),
  undoLabel: mapLabel("place.insert.step"),
  quick: true,
  enabled(ctx, args) {
    const { frame, at, name = "", town } = record(args);
    if (typeof frame !== "string" || typeof name !== "string") return false;
    if (!Array.isArray(at) || at.length !== 2 || !at.every(isNumber)) return false;
    if (town !== undefined && !isTown(town)) return false;
    return (
      isOpenContainer(new Resolver(yLookup(ctx.doc)), frame) &&
      pointOnMap(ctx, frame, at as unknown as Geo) !== null
    );
  },
  execute(ctx, args) {
    const { frame, at, name = "", town } = args as AddPlaceArgs;
    const { map, point } = pointOnMap(ctx, frame, at)!;
    const id = makePlace(ctx, { at: point, parent: frame, name });
    if (town !== undefined) hideTowns(ctx, map.id, [town]);
    ctx.services.selection.set([id]);
    return id;
  },
});

/** Takes towns of the map's data off the map, symbol and name: a place of the user's stands there. */
function hideTowns(ctx: CommandContext, map: ElementId, towns: readonly string[]): void {
  const parts = towns.map(namePart);
  // Not where the map's names cannot be changed (it is locked): then there are two.
  try {
    ctx.run(MAP_COMMANDS.hideNames, { id: map, parts });
  } catch {
    // The place is there all the same.
  }
}

// ---------------------------------------------------------------------------
// A town of the map as a place of its own
// ---------------------------------------------------------------------------

interface OwnPlacesArgs {
  readonly id: ElementId;
  /** Names of towns, as parts of the map. */
  readonly parts: readonly string[];
}

interface TownOnMap {
  readonly id: string;
  readonly place: NewPlace;
}

/** The towns among some names of a map, as places that look the same. */
function townsOn(ctx: CommandContext, args: unknown): TownOnMap[] {
  const { id, parts } = record(args);
  if (typeof id !== "string" || !Array.isArray(parts)) return [];
  const r = new Resolver(yLookup(ctx.doc));
  const frame = r.parentOf(id);
  if (frame === null || !isOpenContainer(r, frame)) return [];
  const map = mapIn(elementsNow(ctx), frame);
  if (map?.id !== id) return [];
  const model = modelOf(ctx, id);
  const cut = cutOfMap(model, ctx.services.decoded);
  if (cut === null) return [];
  const wanted = namesIn(parts as string[]).filter(isTown);
  return wanted.flatMap((town) => townOn(ctx, map, model, cut, town) ?? []);
}

function townOn(
  ctx: CommandContext,
  { box, frame }: MapInFrame,
  model: MapModel,
  cut: MapCut,
  id: string,
): TownOnMap | null {
  const { names, towns } = namesOn(model, cut, box);
  const town = towns.find((one) => one.id === id);
  const item = cut.layers.get("places")?.find((one: CutItem) => one.id === id);
  if (town === undefined || item === undefined) return null;
  const unit = lineUnit(box);
  const written = names.find((one) => one.id === id);
  const symbol = 2 * town.radius * unit;
  const look = lookOn(ctx, mapIn(elementsNow(ctx), frame));
  const place: NewPlace = {
    at: { x: box.x + town.x * unit, y: box.y + town.y * unit },
    parent: frame,
    name: written?.text ?? "",
    symbol: town.symbol === "capital" ? "ring" : DEFAULT_SYMBOL,
    look: { symbol, name: (written?.size ?? NAME_SIZE) * unit },
  };
  if (written === undefined) return { id, place };
  // On the side of the symbol the map has it on.
  const text = { $y: "text", delta: [{ insert: written.text }] };
  const drawn = readPlace(
    {
      ...look.data,
      text,
      scale: (written.size * unit) / readStyle(documentSettings(ctx), "body").fontSize,
    } as unknown as ElementData,
    () => {},
    documentSettings(ctx),
  );
  const [x0, y0, x1, y1] = written.box;
  const { side } = sideNear(
    drawn,
    { w: symbol, h: symbol },
    {
      x: ((x0 + x1) / 2 - town.x) * unit + symbol / 2,
      y: ((y0 + y1) / 2 - town.y) * unit + symbol / 2,
    },
  );
  return { id, place: { ...place, side } };
}

const ownPlaces = defineCommand<unknown, ElementId[]>({
  name: "own-places",
  label: mapLabel("place.own"),
  undoLabel: mapLabel("place.own.step"),
  quick: true,
  enabled: (ctx, args) => townsOn(ctx, args).length > 0,
  execute(ctx, args) {
    const found = townsOn(ctx, args);
    const made = found.map(({ place }) => makePlace(ctx, place));
    hideTowns(
      ctx,
      (args as OwnPlacesArgs).id,
      found.map(({ id }) => id),
    );
    ctx.services.selection.set(made);
    return made;
  },
});

// ---------------------------------------------------------------------------
// How it looks
// ---------------------------------------------------------------------------

/** What a key of a place's data may be set to by the user; the size of the name is its style's times `scale`. */
const FITS: { readonly [key: string]: (value: Json) => boolean } = {
  symbol: (value) => SYMBOLS.some(({ name }) => name === value),
  color: isColorValue,
  outline: isColorValue,
  textColor: isColorValue,
  side: (value) => value === "none" || (SIDES as readonly Json[]).includes(value),
  size: (value) => isNumber(value) && value > 0,
  style: (value) => typeof value === "string",
};

const setPlace = defineCommand<unknown, void>({
  name: "set-place",
  label: mapLabel("place.change"),
  undoLabel: mapLabel("place.change.step"),
  quick: true,
  enabled(ctx, args) {
    const { ids, key, value } = record(args);
    if (typeof key !== "string" || !Object.hasOwn(FITS, key)) return false;
    return FITS[key]!(value as Json) && placesIn(ctx, ids) !== undefined;
  },
  execute(ctx, args) {
    const { ids, key, value } = args as FieldChange;
    edit(ctx.doc, () => {
      for (const id of ids) {
        const { look, scale } = placeOf(ctx, id);
        const writes: ElementData =
          key === "size"
            ? { scale: (scale * (value as number)) / look.fontSize }
            : // The name stands where the side has it, not as far from it as from the one before.
              { [key]: value, ...(key === "side" ? { move: [0, 0] } : {}) };
        updateElementData(ctx, id, writes);
      }
    });
  },
});

export interface PutNameArgs {
  readonly id: ElementId;
  readonly side: Side;
  readonly move: readonly [number, number];
}

/** Puts a place's name somewhere round the symbol: what a drag of its handle ends in. */
const putName = defineCommand<unknown, void>({
  name: "put-name",
  label: mapLabel("place.name.move"),
  undoLabel: mapLabel("place.name.move.step"),
  quick: true,
  internal: true,
  enabled(ctx, args) {
    const { id, side, move } = record(args);
    return (
      (SIDES as readonly unknown[]).includes(side) &&
      Array.isArray(move) &&
      move.length === 2 &&
      move.every((n) => isNumber(n) && Math.abs(n) <= MAX_MOVE) &&
      placesIn(ctx, [id]) !== undefined
    );
  },
  execute(ctx, args) {
    const { id, side, move } = args as PutNameArgs;
    updateElementData(ctx, id, { side, move: [...move] } as ElementData);
  },
});

/** Bold and italic for the letters that are selected while a name is written, as in a text box. */
function charToggle(name: "bold" | "italic") {
  const target = (ctx: CommandContext) => {
    const editing = ctx.services.text.current();
    if (editing === null || placesIn(ctx, [editing.id]) === undefined) return null;
    const text = dataMap(ctx.doc, editing.id).get("text");
    if (!(text instanceof Y.Text)) return null;
    let { index, length } = editing;
    if (length === 0) {
      const word = wordAt(text.toString(), index);
      if (word === null) return null;
      ({ index, length } = word);
    }
    return { text, index, length, base: placeOf(ctx, editing.id).look[name] === true };
  };
  const isOn = ({ text, index, length, base }: NonNullable<ReturnType<typeof target>>) =>
    allHave(text, index, length, name, base);
  return defineCommand<unknown, void>({
    name,
    label: textLabel(name),
    undoLabel: textLabel(`${name}.step`),
    icon: name,
    quick: true,
    internal: true,
    textToolbar: {},
    enabled: (ctx) => target(ctx) !== null,
    active(ctx) {
      const found = target(ctx);
      return found !== null && isOn(found);
    },
    execute(ctx) {
      const found = target(ctx)!;
      const { text, index, length, base } = found;
      const value = isOn(found) ? (base ? false : null) : base ? null : true;
      edit(ctx.doc, () => formatChars(text, index, length, { [name]: value }));
    },
  });
}

export const placeCommands = [
  insertPlace,
  addPlace,
  ownPlaces,
  setPlace,
  putName,
  charToggle("bold"),
  charToggle("italic"),
];

const field = (
  key: string,
  options: Omit<FieldDefinition<PlaceModel>, "key" | "label" | "command">,
): FieldDefinition<PlaceModel> => ({
  key,
  label: mapLabel(`place.${key}` as Parameters<typeof mapLabel>[0]),
  command: MAP_COMMANDS.setPlace,
  ...options,
});

const FIELDS: readonly FieldDefinition<PlaceModel>[] = [
  field("symbol", {
    quick: true,
    control: {
      kind: "select",
      options: SYMBOLS.map(({ name, label }) => ({ value: name, label })),
    },
    get: ({ symbol }) => symbol,
  }),
  field("color", {
    quick: true,
    control: { kind: "color" },
    get: ({ color }) => color,
  }),
  field("side", {
    quick: true,
    control: {
      kind: "select",
      options: [...SIDES, "none" as const].map((side) => ({
        value: side,
        label: mapLabel(`side.${side}`),
      })),
    },
    get: ({ side }) => side,
  }),
  field("size", {
    quick: true,
    control: { kind: "number", min: 0.001, max: 1_000_000 },
    get: ({ look }) => Number(look.fontSize.toPrecision(3)),
    applies: ({ side }) => side !== "none",
  }),
  field("textColor", {
    quick: true,
    control: { kind: "color" },
    get: ({ look }) => look.color,
    applies: ({ side }) => side !== "none",
  }),
  field("style", {
    control: { kind: "select", options: [] },
    options: styleOptions,
    get: ({ style }) => style,
    applies: ({ side }) => side !== "none",
  }),
  field("outline", {
    control: { kind: "color" },
    get: ({ outline }) => outline,
  }),
];

export const placeEditing = defineElementEditing(placeView, {
  references: ({ text }) => linkedStops(text),
  textEditing(model, box) {
    if (model.side === "none") return null;
    const { style, box: at } = namePlace(model, box);
    return { key: "text", style, box: at, optional: true };
  },
  handles: placeHandles,
  // Scaled with the map, or with what else is selected, the name is too.
  fitSize({ scale }, { w, h }, _services, cause) {
    if (cause?.kind !== "scale") return undefined;
    const scaled = scale * cause.factor;
    return isScale(scaled) ? { w, h, data: { scale: scaled } } : undefined;
  },
  // The name is level, and a symbol of a place is upright.
  capabilities: { rotate: false },
  properties: FIELDS,
});
