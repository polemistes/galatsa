// SPDX-License-Identifier: GPL-3.0-or-later

// Areas of the user's own on a map (docs/adr/0084-areas-on-a-map.md): "Make a shape
// of …" makes one free shape of the countries, disputed areas, provinces and lakes
// that are picked, fastened to the globe point by point; and a tool draws one. The
// shape is made of the world's data, in the worker (make/area.ts), and put in by one
// command. That command takes any rings of places, also from another source.

import { Resolver, type ElementId } from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import {
  defineCommand,
  insertElement,
  throwIfCancelled,
  type CommandContext,
  type EditorServices,
  type ToolDefinition,
} from "@galatsa/extension-api/editing";
import { isOpenContainer } from "@galatsa/extension-basics";
import { areaOf, areaPen, SHAPE_INSERT } from "@galatsa/extension-shape";
import { areasOf, cutOfMap } from "./areas.ts";
import { areaText } from "./coarser.ts";
import {
  AREAS_TOOL,
  DRAW_AREA_TOOL,
  MAP_COMMANDS,
  idsOf,
  mapOf,
  modelOf,
} from "./commands.ts";
import { GRID, type MapCut } from "./cut.ts";
import { signalOf } from "./derive.ts";
import { shownAs } from "./draw.ts";
import { hasCountries, NamesOn } from "./disputes.ts";
import type { AreaRequest, AreasOnMap } from "./make/area.ts";
import type { MapModel } from "./model.ts";
import { namedBy } from "./name-parts.ts";
import { elementsNow, mapIn } from "./on-map.ts";
import { PIN_SLOT, planeOf, writePin, type Geo, type PinnedPoint } from "./pin.ts";
import { mapLabel } from "./view.ts";
import { mapMaker } from "./workshop.ts";

/**
 * The most points an area is made with. A free shape can have 10 000
 * (docs/adr/0053); the rest is for the edge of the world, where a map cuts it.
 */
export const AREA_POINTS = 9_500;
/** The longest name an element is given. */
const LONGEST = 200;
/** How many pixels wide a map is counted as when it is asked what can be seen of it. */
const FULL_HD = 1920;
/** An outline may be this far from the map's, in such pixels, before the user is told. */
const SEEN = 0.5;

// ---------------------------------------------------------------------------
// Of what is picked
// ---------------------------------------------------------------------------

/** What a map has shapes of: countries, disputed areas, provinces and lakes. */
const isShaped = (id: string): boolean => /^[cdsl]:/.test(id);

/** What is picked on the map that is selected, that an area can be made of. */
interface Picked {
  readonly map: ElementId;
  readonly frame: ElementId;
  readonly model: MapModel;
  readonly cut: MapCut;
  /** By their ids; a name that is picked stands for what has it, and a town for its country. */
  readonly ids: readonly string[];
}

function pickedOn(ctx: CommandContext, selected: unknown): Picked | null {
  const found = mapOf(ctx, selected);
  if (found?.frame == null) return null;
  const { parts, decoded } = ctx.services;
  const now = parts.get();
  if (now?.id !== found.id || now.parts === undefined) return null;
  const model = modelOf(ctx, found.id);
  const cut = cutOfMap(model, decoded);
  if (cut === null) return null;
  const all = now.parts.map((part) => namedBy(part) ?? part);
  const shaped = all.filter(isShaped);
  const ids = shaped.length > 0 ? shaped : all.flatMap((id) => countryOf(model, cut, id));
  return ids.length === 0
    ? null
    : { map: found.id, frame: found.frame, model, cut, ids: [...new Set(ids)] };
}

/** The country a town lies in: its name is in the way of a click on the land, in most of Europe. */
function countryOf(model: MapModel, cut: MapCut, town: string): string[] {
  const place = cut.layers.get("places")?.find(({ id }) => id === town);
  const land = cut.layers
    .get("land")
    ?.find(({ id }) => id !== undefined && id === place?.in);
  return land === undefined ? [] : [shownAs(model, land).as];
}

/** What some areas are called on a map, after each other: by the map's own names, or the user's for them. */
export function namesOf(
  { model, cut, ids }: Pick<Picked, "model" | "cut" | "ids">,
  language: string,
): string {
  const names = new NamesOn(cut, language);
  const own = (id: string): string => model.names.get(id)?.text?.trim() || names.area(id);
  return names.list(ids.map(own));
}

const isFree = (ctx: CommandContext, frame: ElementId): boolean =>
  isOpenContainer(new Resolver(yLookup(ctx.doc)), frame);

const makeArea = defineCommand<unknown, boolean>({
  name: "make-area",
  label: mapLabel("territory.make"),
  description: mapLabel("territory.make.description"),
  quick: true,
  search: true,
  selectionMenu: {
    group: "map",
    text(ctx) {
      const picked = pickedOn(ctx, ctx.services.selection.get());
      if (picked === null) return undefined;
      const { language } = ctx.services;
      return language.t(mapLabel("territory.make.of"), {
        names: shortened(namesOf(picked, language.locale())),
      });
    },
  },
  // `insert-area` is the undo step.
  undoable: false,
  visible: (ctx) => pickedOn(ctx, ctx.services.selection.get()) !== null,
  enabled(ctx, args) {
    const picked = pickedOn(ctx, idsOf(args));
    return (
      picked !== null && isFree(ctx, picked.frame) && !ctx.services.imports.running()
    );
  },
  execute(ctx, args) {
    const picked = pickedOn(ctx, idsOf(args));
    if (picked === null) return false;
    const { services } = ctx;
    const { model, ids, frame } = picked;
    const own = ownAreas(picked);
    const request: AreaRequest = {
      ...(own === null ? {} : { onMap: own }),
      ids,
      recognition: model.recognition,
      disputed: [...model.disputed],
      apart: [...model.areas.keys()],
      most: AREA_POINTS,
    };
    const name = namesOf(picked, model.language).slice(0, LONGEST);
    const tell = (
      key:
        "territory.none" | "territory.failed" | "territory.simpler" | "territory.part",
    ): void => services.notices.show(mapLabel(key));
    return services.imports.start({
      async read({ cancellation }) {
        const nothing = { command: null, notices: [] };
        const made = await mapMaker()
          .area(request, signalOf(cancellation))
          .catch(() => {
            throwIfCancelled(cancellation);
            return "failed" as const;
          });
        throwIfCancelled(cancellation);
        if (made === "failed" || made === null) {
          tell(made === null ? "territory.none" : "territory.failed");
          return nothing;
        }
        const off = (made.off / model.view.width) * FULL_HD;
        if (made.coarser !== false) sayCoarser(services, made.coarser);
        else if (off > SEEN) tell("territory.simpler");
        if (own !== null && reachesOut(picked)) tell("territory.part");
        return {
          command: MAP_COMMANDS.insertArea,
          args: { frame, rings: made.rings, name } satisfies InsertAreaArgs,
          notices: [],
        };
      },
    });
  },
});

/**
 * The areas of a map of details, for a shape of what is picked: it has the map's own fine
 * lines, and is of what the map shows. The world's are kilometres beside them, and nobody
 * has the rest of the country in lines as fine. Null for a map of the world's data.
 */
function ownAreas({ model, cut, ids }: Picked): AreasOnMap | null {
  if (model.cut?.level === undefined || !hasCountries(cut)) return null;
  const items = new Set(ids.flatMap((id) => areasOf(model, cut, id)));
  return {
    view: cut.projection,
    aspect: cut.aspect,
    areas: [...items].map(({ id, class: kind, placements, country, parts }) => ({
      ...(id === undefined ? {} : { id }),
      ...(kind === undefined ? {} : { class: kind }),
      ...(placements === undefined ? {} : { placements }),
      ...(country === undefined ? {} : { country }),
      rings: parts.map(({ arcs }) => {
        const ring: number[] = [];
        for (const ref of arcs) {
          const { points, start, count } = cut.arcs.at(-1, ref < 0 ? ~ref : ref);
          // Each arc ends where the next begins, and the last where the first does.
          for (let n = 0; n + 1 < count; n++) {
            const i = 2 * (start + (ref < 0 ? count - 1 - n : n));
            ring.push(points[i]! / GRID, points[i + 1]! / GRID);
          }
        }
        return Float64Array.from(ring);
      }),
    })),
  };
}

/** Whether some of what is picked goes on outside the map. */
const reachesOut = ({ model, cut, ids }: Picked): boolean =>
  ids
    .flatMap((id) => areasOf(model, cut, id))
    .some(
      ({ box }) =>
        box !== null &&
        (box[0] < 0 || box[1] < 0 || box[2] > GRID || box[3] > GRID * cut.aspect),
    );

/** Names for a line of a menu: not all of ten provinces. */
function shortened(names: string): string {
  return names.length <= 40 ? names : `${names.slice(0, 38).trimEnd()} …`;
}

function sayCoarser(
  { notices, language }: EditorServices,
  why: Parameters<typeof areaText>[1],
): void {
  const { message, values } = areaText((key) => language.t(key), why);
  notices.show(message, values);
}

// ---------------------------------------------------------------------------
// Of rings of places
// ---------------------------------------------------------------------------

export interface InsertAreaArgs {
  /** The frame of the map. */
  readonly frame: ElementId;
  /**
   * Longitude and latitude in degrees, the last place not the first again. Outlines
   * the one way round and holes the other. No side longer than some hundred
   * kilometres: it is a straight line on the map (`withPoints` in make/rings.ts).
   */
  readonly rings: readonly (readonly Geo[])[];
  /** What it is called in lists; default none. */
  readonly name?: string;
}

const isPlace = (value: unknown): value is Geo =>
  Array.isArray(value) &&
  value.length === 2 &&
  Math.abs(value[0] as number) <= 180 &&
  Math.abs(value[1] as number) <= 90;

function isAreaOn(ctx: CommandContext, args: unknown): args is InsertAreaArgs {
  const { frame, rings, name = "" } = (args ?? {}) as Partial<InsertAreaArgs>;
  return (
    typeof frame === "string" &&
    typeof name === "string" &&
    Array.isArray(rings) &&
    rings.length > 0 &&
    rings.every(
      (ring: unknown) => Array.isArray(ring) && ring.length > 2 && ring.every(isPlace),
    ) &&
    isFree(ctx, frame) &&
    mapIn(elementsNow(ctx), frame) !== null
  );
}

/** Puts an area on a map where it is on Earth, whatever of it the map shows. */
const insertArea = defineCommand<unknown, ElementId>({
  name: "insert-area",
  label: mapLabel("territory.make"),
  undoLabel: mapLabel("territory.step"),
  quick: true,
  internal: true,
  enabled: isAreaOn,
  execute(ctx, args) {
    const { frame, rings, name = "" } = args as InsertAreaArgs;
    const plane = planeOf(mapIn(elementsNow(ctx), frame)!);
    if (plane === null) throw new Error("A map this version cannot put an area on");
    const runs = rings.map((ring) => ring.map((at): PinnedPoint => ({ at })));
    const made = areaOf(
      ctx,
      frame,
      runs.flatMap((run) => plane.toRings(run)),
    );
    if (made === null) throw new Error("An area that cannot be drawn");
    const pin = writePin({ form: "runs", runs, isArea: true });
    const id = insertElement(ctx, { ...made, name, ext: { [PIN_SLOT]: pin } });
    const { selection, tools, parts } = ctx.services;
    // While countries are picked one after another, the map stays selected for the next.
    if (tools.current() === AREAS_TOOL) parts.set(null);
    else selection.set([id]);
    return id;
  },
});

// ---------------------------------------------------------------------------
// Drawn
// ---------------------------------------------------------------------------

/** Picks the tool that draws an area. */
const drawArea = defineCommand<unknown, boolean>({
  name: "draw-area",
  label: mapLabel("territory.draw"),
  description: mapLabel("territory.draw.description"),
  quick: true,
  undoable: false,
  selectionMenu: { group: "map" },
  visible: (ctx) => mapOf(ctx, ctx.services.selection.get())?.frame != null,
  active: (ctx) => ctx.services.tools.current() === DRAW_AREA_TOOL,
  enabled(ctx, args) {
    const frame = mapOf(ctx, idsOf(args))?.frame;
    return frame != null && isFree(ctx, frame);
  },
  execute({ services: { tools } }) {
    if (tools.current() !== DRAW_AREA_TOOL) return tools.pick(DRAW_AREA_TOOL);
    tools.pickDefault();
    return true;
  },
});

/** The pen of the shapes, in both modes, that closes what it draws. */
export const drawAreaTool: ToolDefinition = {
  name: "draw-area",
  label: mapLabel("territory.draw"),
  description: mapLabel("territory.draw.description"),
  quick: true,
  unlisted: true,
  cursor: "crosshair",
  commands: [SHAPE_INSERT],
  start: areaPen,
};

export const areaCommands = [makeArea, insertArea, drawArea];
