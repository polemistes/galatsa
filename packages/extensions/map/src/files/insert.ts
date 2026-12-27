// SPDX-License-Identifier: GPL-3.0-or-later

// Puts what was made of a map file on a map (docs/adr/0086-importing-map-files.md), as
// one undo step: its areas as shapes under what lies there, its lines and its places
// over it, all fastened to the globe where the file has them (docs/adr/0082), and the
// source as a text in the corner.

import { type ElementId, type Point } from "@galatsa/core";
import { moveElement, setExt, yLookup } from "@galatsa/core/ydoc";
import { Resolver } from "@galatsa/core";
import {
  defineCommand,
  insertElements,
  type AreaLook,
  type CommandContext,
  type NewTypedElement,
} from "@galatsa/extension-api/editing";
import { isOpenContainer } from "@galatsa/extension-basics";
import {
  areaIndex,
  areaOf,
  areaPlace,
  lineOf,
  nameMiddle,
  readShape,
  shapeKinds,
} from "@galatsa/extension-shape";
import { TEXT_COMMANDS, type InsertTextArgs } from "@galatsa/extension-text";
import { coloursOn, lookIn } from "../area-look.ts";
import { MAP_COMMANDS, modelOf, type NewMapArgs } from "../commands.ts";
import { lineUnit } from "../draw.ts";
import { broken } from "../letters.ts";
import { elementsNow, mapIn, type MapInFrame } from "../on-map.ts";
import {
  PIN_SLOT,
  planeOf,
  writePin,
  type Geo,
  type MapPlane,
  type PinnedPoint,
} from "../pin.ts";
import { placesOn } from "../place-commands.ts";
import { mapsIn, type SetLayerArgs } from "../style.ts";
import { mapLabel } from "../view.ts";
import type { MadeOfFile } from "./file.ts";

export interface InsertFileArgs extends Pick<MadeOfFile, "areas" | "lines" | "places"> {
  /** The frame of the map they go on, or a map to make for them. */
  readonly onto: ElementId | NewMapArgs;
  /** The areas' names are written in them, where there is room. */
  readonly writesNames: boolean;
  /** The map's own borders and names of countries are turned off. */
  readonly hidesCountries: boolean;
  /** Written in the corner of the map; empty for nothing. */
  readonly credit: string;
}

const pinned = (run: readonly Geo[]): PinnedPoint[] => run.map((at) => ({ at }));

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** In line units: letters smaller than this are not written, since they cannot be read. */
const SMALLEST = 9;
/** A name is over no more lines than this. */
const LINES = 3;
/** How high a line is, and how far out of the circle it is written in a name may reach, in the size of its letters. */
const [LINE, REACH] = [1.2, 1.15];

/** A name as it is written in the middle of an area with so much room; null where it is too small to be read. */
function fitted(
  name: string,
  room: number,
  most: number,
  least: number,
): { readonly letters: string; readonly size: number } | null {
  let best: { letters: string; size: number } | null = null;
  for (let count = 1; count <= LINES; count++) {
    const { lines, width } = broken(name, "sans", count);
    if (lines.length < count) break;
    const size = Math.min(
      most,
      (REACH * 2 * room) / Math.hypot(width, LINE * lines.length),
    );
    // On fewer lines where it is as large.
    if (best === null || size > 1.05 * best.size)
      best = { letters: lines.join("\n"), size };
  }
  return best !== null && best.size >= least ? best : null;
}

/** The room in the middle of a new area. */
function roomIn({ data, size }: NewTypedElement): number {
  const shape = readShape(shapeKinds, data, () => {});
  return nameMiddle(shapeKinds, shape, size!)?.room ?? 0;
}

// ---------------------------------------------------------------------------
// Lines and places
// ---------------------------------------------------------------------------

/** Two places beside each other in a line are never this far apart on a map, in radii of the globe. */
const JUMP = 0.5;

/** A line in more pieces where the map has its edge between two of its places: it is not drawn back over all of it. */
function partedOn(
  { toMap }: MapPlane,
  { view, box }: MapInFrame,
  runs: readonly (readonly Geo[])[],
): Geo[][] {
  const far = (JUMP / view.width) * box.w;
  return runs.flatMap((run) => {
    const out: Geo[][] = [];
    let piece: Geo[] = [];
    let before: Point | null = null;
    for (const at of run) {
      const now = toMap(at);
      if (
        before !== null &&
        now !== null &&
        Math.hypot(now.x - before.x, now.y - before.y) > far
      ) {
        out.push(piece);
        piece = [];
      }
      piece.push(at);
      before = now;
    }
    return [...out, piece].filter(({ length }) => length > 1);
  });
}

/** Where a place is put: on the map, or beside it in its direction where it is behind the globe. */
function spotOf(plane: MapPlane, { box }: MapInFrame, at: Geo): Point {
  const there = plane.toMap(at);
  if (there !== null) return there;
  const edge = plane.toEdge(at);
  const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
  const far = Math.max(1e-9, Math.hypot(edge.x - cx, edge.y - cy));
  const out = 1.2 * Math.hypot(box.w, box.h);
  return { x: cx + ((edge.x - cx) / far) * out, y: cy + ((edge.y - cy) / far) * out };
}

// ---------------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------------

/** How thick a line from a file is, in line units: as a main road. */
const LINE_WIDTH = 3;
/**
 * The source: its letters, and how far from the corner it stands, in line units; and
 * its share of the map's width. At the left: the map's own source and its scale are at
 * the right (../notes.ts).
 */
export const CREDIT = { size: 14, margin: 12, width: 0.5 } as const;

/** The frame of a map something can be put on. */
function isMapFrame(ctx: CommandContext, frame: ElementId): boolean {
  return (
    isOpenContainer(new Resolver(yLookup(ctx.doc)), frame) &&
    mapIn(elementsNow(ctx), frame) !== null
  );
}

const isPlace = (value: unknown): value is Geo =>
  Array.isArray(value) &&
  value.length === 2 &&
  Math.abs(value[0] as number) <= 180 &&
  Math.abs(value[1] as number) <= 90;

function isFile(ctx: CommandContext, args: unknown): args is InsertFileArgs {
  const { onto, areas, lines, places } = (args ?? {}) as Partial<InsertFileArgs>;
  if (![areas, lines, places].every(Array.isArray)) return false;
  const runs = [
    ...areas!.flatMap(({ rings }) => rings),
    ...lines!.flatMap((l) => l.runs),
  ];
  if (!runs.every((run) => run.every(isPlace))) return false;
  if (!places!.every(({ at }) => isPlace(at))) return false;
  if (areas!.length + lines!.length + places!.length === 0) return false;
  // A new map is looked at by the command that makes it.
  return typeof onto === "string" ? isMapFrame(ctx, onto) : onto !== undefined;
}

export const insertFile = defineCommand<unknown, ElementId[]>({
  name: "insert-file",
  label: mapLabel("file.name"),
  undoLabel: mapLabel("file.step"),
  quick: true,
  internal: true,
  enabled: isFile,
  execute(ctx, args) {
    const { onto, areas, lines, places, ...how } = args as InsertFileArgs;
    const frame =
      typeof onto === "string"
        ? onto
        : ctx.run<{ readonly frame: ElementId }>(MAP_COMMANDS.new, onto).frame;
    const map = mapIn(elementsNow(ctx), frame)!;
    const plane = planeOf(map);
    if (plane === null) throw new Error("A map this version cannot put anything on");
    if (how.hidesCountries) hideCountries(ctx, map.id);
    const model = modelOf(ctx, map.id);
    const unit = lineUnit(map.box);
    const shapes = areas.flatMap(({ name, rings, tint }): NewTypedElement[] => {
      const runs = rings.map(pinned);
      const drawn = runs.flatMap((run) => plane.toRings(run));
      const look = lookIn(model, map.box, tint, true);
      const shape = areaOf(ctx, frame, drawn, areaPlace(ctx, look));
      if (shape === null) return [];
      const written =
        how.writesNames && name !== ""
          ? fitted(name, roomIn(shape), look.textSize, SMALLEST * unit)
          : null;
      const named: AreaLook =
        written === null ? look : { ...look, textSize: written.size };
      const { name: letters } = areaPlace(ctx, named, written?.letters);
      return [
        {
          ...shape,
          data: { ...shape.data, ...letters },
          name,
          ext: { [PIN_SLOT]: writePin({ form: "runs", runs, isArea: true }) },
        },
      ];
    });
    const { colours, text } = coloursOn(model);
    const roads = lines.flatMap(({ name, runs }): NewTypedElement[] => {
      const parts = partedOn(plane, map, runs).map(pinned);
      const line = lineOf(
        frame,
        parts.map((run) => run.map(plane.toDrawn)),
        { fill: null, stroke: colours[0]!, strokeWidth: LINE_WIDTH * unit },
      );
      const ext = { [PIN_SLOT]: writePin({ form: "runs", runs: parts }) };
      return line === null ? [] : [{ ...line, name, ext }];
    });
    const placeOn = placesOn(ctx, map);
    const spots = places.map(({ name, at }) =>
      placeOn(spotOf(plane, map, at), name, {
        [PIN_SLOT]: writePin({ form: "whole", at, edge: "middle" }),
      }),
    );
    const made = [
      ...insertElements(ctx, shapes, { parent: frame, index: areaIndex(ctx, frame) }),
      ...insertElements(ctx, [...roads, ...spots], { parent: frame }),
    ];
    if (how.credit.trim() !== "") writeCredit(ctx, map, how.credit.trim(), text);
    ctx.services.selection.set(made);
    return made;
  },
});

/** Turns off the map's own borders and names of countries. */
function hideCountries(ctx: CommandContext, map: ElementId): void {
  // Not where the map's looks cannot be changed (it is locked): the areas are there all the same.
  if (mapsIn(ctx, [map]) === undefined) return;
  for (const layer of ["borders", "countryNames"] as const) {
    const args: SetLayerArgs = { ids: [map], layer, values: { on: false } };
    ctx.run(MAP_COMMANDS.setLayer, args);
  }
}

/** The source of the file at the bottom of the map, where it stays whatever the map shows. */
function writeCredit(
  ctx: CommandContext,
  { frame, box }: MapInFrame,
  text: string,
  color: string,
): void {
  const unit = lineUnit(box);
  const args: InsertTextArgs = {
    parent: frame,
    x: box.x + CREDIT.margin * unit,
    y: box.y,
    w: CREDIT.width * box.w,
    text,
    fontSize: CREDIT.size * unit,
    color,
  };
  const id = ctx.run<ElementId>(TEXT_COMMANDS.insert, args);
  const height = new Resolver(yLookup(ctx.doc)).get(id)?.size?.h ?? 0;
  moveElement(ctx.doc, id, args.x!, box.y + box.h - height - CREDIT.margin * unit);
  setExt(ctx.doc, id, PIN_SLOT, writePin({ form: "off" }));
}
