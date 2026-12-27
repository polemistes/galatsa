// SPDX-License-Identifier: GPL-3.0-or-later

// Areas drawn on something else, as on a map (docs/adr/0084-areas-on-a-map.md): a
// closed free shape that lies under the places and texts there, looks as what it is
// drawn on says that areas do (`ElementTypeEditing.areaLook`), and can have a name in
// its middle. Whatever makes such areas uses these: the pen, and the map, which makes
// them of countries.

import {
  Resolver,
  type DataValue,
  type ElementData,
  type ElementId,
  type Rect,
} from "@galatsa/core";
import { slotsOf, yLookup } from "@galatsa/core/ydoc";
import {
  areaGround,
  documentSettings,
  isBackground,
  readData,
  type AreaLook,
  type AreaThere,
  type CommandContext,
  type NewTypedElement,
} from "@galatsa/extension-api/editing";
import { readStyle } from "@galatsa/extension-text";
import { PATH_KIND } from "./convert.ts";
import { NODES_KEY } from "./kinds/path.ts";
import {
  allowsParam,
  newShapeData,
  readShape,
  type KindTable,
  type ShapeStyle,
} from "./model.ts";
import { fitNodes, nodesJson, type NodePoint, type PathNodes } from "./nodes.ts";

type Env = Pick<CommandContext, "doc" | "extensions">;

/** Whether shape data is an area: a free shape with something to fill. */
export function isArea(table: KindTable, data: ElementData): boolean {
  const { kind, params } = readShape(table, data, () => {});
  return (
    kind === PATH_KIND &&
    (params[NODES_KEY] as PathNodes).some((run) => run.closed && run.role !== "mark")
  );
}

/** The areas that lie in a container, in its space. */
export function areasIn(
  env: Env,
  table: KindTable,
  typeId: string,
  container: ElementId | null,
  r: Resolver = new Resolver(yLookup(env.doc)),
): (AreaThere & { readonly id: ElementId })[] {
  return r.children(container).flatMap((id) => {
    const element = r.get(id);
    if (element?.type !== typeId || element.size === undefined || r.isGone(id)) return [];
    const data = readData(env, id);
    if (isBackground(env, id) || !isArea(table, data)) return [];
    const { fill } = readShape(table, data, () => {});
    return [{ id, box: { ...r.localPosition(id), ...element.size }, fill }];
  });
}

/**
 * Where among what lies in a container a new area is put: over the backgrounds and the
 * areas that are lowest there, and under everything else.
 */
function indexOfNew(
  env: Env,
  r: Resolver,
  container: ElementId | null,
  areas: readonly { readonly id: ElementId }[],
): number {
  const slots = slotsOf(r, container).map(({ id }) => id);
  const isAnArea = new Set(areas.map(({ id }) => id));
  let index = slots.findLastIndex((id) => isBackground(env, id)) + 1;
  while (index < slots.length && isAnArea.has(slots[index]!)) index++;
  return index;
}

/** How a new area over a part of a container looks; null where nothing there says how. */
export function lookOfArea(
  env: Env,
  table: KindTable,
  typeId: string,
  container: ElementId | null,
  area: Rect,
): AreaLook | null {
  const r = new Resolver(yLookup(env.doc));
  const ground = areaGround(env, container, r);
  if (ground === null) return null;
  const { model, type, box } = ground.filler;
  const by = r.offset(container, ground.frame);
  const others = areasIn(env, table, typeId, container, r);
  const moved = (rect: Rect): Rect => ({ ...rect, x: rect.x + by.x, y: rect.y + by.y });
  return type.editing!.areaLook!(
    model,
    box,
    moved(area),
    others.map((one) => ({ ...one, box: moved(one.box) })),
  );
}

/** A shape's style by an area's look. */
export const styleOfArea = (look: AreaLook): Partial<ShapeStyle> => ({
  fill: look.fill,
  stroke: look.outline,
  strokeWidth: look.outlineWidth,
});

/** The data of an area's name (name.ts), empty and ready to be written where none is given. */
export function newName(env: Env, look: AreaLook, letters = ""): ElementData {
  const body = readStyle(documentSettings(env), "body").fontSize;
  return {
    text: { $y: "text", delta: [{ insert: `${letters}\n` }] },
    textStyle: "body",
    textScale: look.textSize / body,
    textColor: look.textColor,
    textOutline: look.textOutline,
  } as unknown as ElementData;
}

/**
 * What a new area gets from where it is made: its place among what lies there, its
 * style, and a name to be written. Where nothing there says how areas look, it is a
 * shape like others, in front.
 */
export function placeArea(
  env: Env,
  table: KindTable,
  typeId: string,
  container: ElementId | null,
  box: Rect,
): {
  readonly index?: number;
  readonly style: Partial<ShapeStyle>;
  readonly name: ElementData;
} {
  const look = lookOfArea(env, table, typeId, container, box);
  if (look === null) return { style: {}, name: {} };
  const r = new Resolver(yLookup(env.doc));
  return {
    index: indexOfNew(env, r, container, areasIn(env, table, typeId, container, r)),
    style: styleOfArea(look),
    name: newName(env, look),
  };
}

/** A closed run round an area, or round a hole in one, in the space of the container. */
export type AreaRun = readonly NodePoint[];

/** What `placeArea` finds out about a new area, or about each of many that come at the same time. */
export type AreaPlace = ReturnType<typeof placeArea>;

/** Where new areas in a container go among what lies there: the first of them, and each after the one before. */
export function firstIndex(
  env: Env,
  table: KindTable,
  typeId: string,
  container: ElementId | null,
): number {
  const r = new Resolver(yLookup(env.doc));
  return indexOfNew(env, r, container, areasIn(env, table, typeId, container, r));
}

/**
 * A new free shape of `runs` in a container, for `insertElement`; null where it cannot be
 * drawn: it has no points, or more than a free shape can have (MAX_POINTS). `place` says
 * how it looks and where among the others it lies, for the box it has.
 */
function newFreeShape(
  table: KindTable,
  typeId: string,
  container: ElementId | null,
  runs: readonly AreaRun[],
  closed: boolean,
  place: (box: Rect) => AreaPlace,
): NewTypedElement | null {
  const fitted = fitNodes(
    runs.map((points) => ({ closed, points })),
    { x: 0, y: 0, w: 0, h: 0, rot: 0 },
  );
  if (fitted === null) return null;
  const nodes = nodesJson(fitted.nodes);
  const param = table.kinds.get(PATH_KIND)?.params?.find(({ key }) => key === NODES_KEY);
  if (param === undefined || !allowsParam(param, nodes)) return null;
  const { x, y, w, h } = fitted.box;
  const { index, style, name } = place({ x, y, w, h });
  return {
    type: typeId,
    parent: container,
    x,
    y,
    size: { w, h },
    ...(index === undefined ? {} : { index }),
    data: {
      ...newShapeData(table, PATH_KIND, style),
      [NODES_KEY]: nodes as unknown as DataValue,
      ...name,
    } as ElementData,
  };
}

/** A new area; without `given`, as what is under it says that areas look, and beside what is there. */
export function newArea(
  env: Env,
  table: KindTable,
  typeId: string,
  container: ElementId | null,
  runs: readonly AreaRun[],
  given?: AreaPlace,
): NewTypedElement | null {
  return newFreeShape(
    table,
    typeId,
    container,
    runs,
    true,
    (box) => given ?? placeArea(env, table, typeId, container, box),
  );
}

/** A new line in one or more open runs, in front of what is there. */
export function newLine(
  table: KindTable,
  typeId: string,
  container: ElementId | null,
  runs: readonly AreaRun[],
  style: Partial<ShapeStyle>,
): NewTypedElement | null {
  return newFreeShape(table, typeId, container, runs, false, () => ({ style, name: {} }));
}
