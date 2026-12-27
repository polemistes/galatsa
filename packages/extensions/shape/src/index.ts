// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-shape: the shape extension with its editing part. Shapes
// are described as data (kind.ts); the kinds are in kinds/. A viewer imports
// "@galatsa/extension-shape/view", which has only the viewing part. See
// docs/adr/0010-shapes.md and README.md.

import { Resolver, type ElementData, type ElementId, type Json } from "@galatsa/core";
import {
  dataMap,
  edit,
  moveElement,
  resizeElement,
  rotateElement,
  yLookup,
} from "@galatsa/core/ydoc";
import { BASICS, canTarget, isOpenContainer } from "@galatsa/extension-basics";
import {
  capabilitiesOf,
  defineCommand,
  defineEditExtension,
  defineElementEditing,
  elementFacts,
  insertElement,
  readData,
  updateElementData,
  type AreaLook,
  type CommandContext,
  type EditExtension,
  type ElementTypeEditing,
  type FieldChange,
  type FieldDefinition,
  type NewTypedElement,
  type ToolHandler,
  type ToolSession,
} from "@galatsa/extension-api/editing";
import { STROKE_DASHES } from "@galatsa/extension-api";
import { TEXT_EXTENSION, isScale, linkedStops } from "@galatsa/extension-text";
import {
  firstIndex,
  isArea,
  newArea,
  newLine,
  newName,
  placeArea,
  styleOfArea,
  type AreaPlace,
  type AreaRun,
} from "./areas.ts";
import {
  courseRewrite,
  nodesEditable,
  nodesParam,
  nodesRewrite,
  PATH_KIND,
  toPathRewrite,
} from "./convert.ts";
import { isIn, nameLetters, nameMiddle } from "./draw.ts";
import { fillsOf, shapeLabel, type ShapeKind, type ShapeParam } from "./kind.ts";
import { isCourse } from "./kinds/course.ts";
import { TOOTH_SIDE_KEY } from "./kinds/front.ts";
import { SHAPE_KINDS } from "./kinds/index.ts";
import { NODES_KEY } from "./kinds/path.ts";
import { nameCommands, nameFields } from "./name-commands.ts";
import { namePlace } from "./name.ts";
import { nodesToLocal, type NodeBox, type PathNodes } from "./nodes.ts";
import { penHandler, penTool, PEN_TOOL_NAME, pointByPointTool } from "./pen-tool.ts";
import { shapePoints } from "./points.ts";
import { pointTool, POINT_TOOL_NAME } from "./point-tool.ts";
import {
  allowsParam,
  isValidValue,
  newShapeData,
  normalizeValue,
  readShape,
  STYLE_KEYS,
  type KindTable,
  type ShapeModel,
  type ShapeStyle,
} from "./model.ts";
import { normalizeRotation, shapeTool, type InsertShapeArgs } from "./tool.ts";
import {
  boxesOf,
  endsNow,
  fastenedIds,
  isLineShape,
  lineState,
  lineWrites,
  placeLine,
  planMoveEnd,
  readMoveEnd,
  resolveEnds,
  settleEnds,
  targetBox,
  writeLine,
} from "./connect.ts";
import { endHandles } from "./end-handles.ts";
import { endsOf, fastenings } from "./kinds/ends.ts";
import {
  SHAPE_EXTENSION,
  SHAPE_TYPE,
  createShapeView,
  shapeViewParts,
  type ShapeViewParts,
} from "./view.ts";

export * from "./view.ts";
export {
  ANGLE_STEP,
  CLICK_SIZE,
  CLICK_SLOP,
  clickShape,
  dragBox,
  dragLine,
  normalizeRotation,
  STROKE_PIXELS,
  strokeWidthAt,
  type InsertShapeArgs,
} from "./tool.ts";

/** Makes a shape: InsertShapeArgs, with an optional `style` over the defaults. Returns the new id and selects it. */
export const SHAPE_INSERT = `${SHAPE_EXTENSION}/insert`;
/** Changes one data key of shapes: a FieldChange. Every field of the shape type runs it. */
export const SHAPE_SET = `${SHAPE_EXTENSION}/set-style`;
/** Makes shapes free shapes (`{ ids }`), keeping each element and where it is (docs/adr/0053). */
export const SHAPE_TO_PATH = `${SHAPE_EXTENSION}/to-path`;
/**
 * Gives a free shape, a curved arrow or a front line new points
 * (`{ id, nodes }`, the points in the local units of its box now) and fits
 * its box to them, as one undo step.
 */
export const SHAPE_SET_NODES = `${SHAPE_EXTENSION}/set-nodes`;
/**
 * As SHAPE_SET_NODES, for a curved arrow or a front line of two points. Run by
 * the handle that bends it (docs/adr/0076), in quick mode too.
 */
export const SHAPE_BEND = `${SHAPE_EXTENSION}/bend`;
/** Puts the teeth of front lines on the other side (`{ ids }`, docs/adr/0076). */
export const SHAPE_SWITCH_SIDE = `${SHAPE_EXTENSION}/switch-side`;
/** Closes every open run of free shapes (`{ ids }`). */
export const SHAPE_CLOSE_PATH = `${SHAPE_EXTENSION}/close-path`;
/** Opens every closed run of free shapes (`{ ids }`). */
export const SHAPE_OPEN_PATH = `${SHAPE_EXTENSION}/open-path`;
/**
 * Moves one end of a line, and fastens it to an element or lets it go
 * (MoveEndArgs), as one undo step (docs/adr/0063). Run by the handles on the
 * ends.
 */
export const SHAPE_MOVE_END = `${SHAPE_EXTENSION}/move-end`;
/** Changes how the name in an area is written: a FieldChange. */
export const SHAPE_SET_NAME = `${SHAPE_EXTENSION}/set-name`;
/** Begins the writing of a name in the middle of an area (`{ ids }`, docs/adr/0084). */
export const SHAPE_WRITE_NAME = `${SHAPE_EXTENSION}/write-name`;
/** Gives an area a text to write its name in. */
export const SHAPE_ADD_NAME = `${SHAPE_EXTENSION}/add-name`;
/** The pen tool, which draws free shapes. */
export const SHAPE_PEN_TOOL = `${SHAPE_EXTENSION}/${PEN_TOOL_NAME}`;
/** The point tool, which edits a free shape's points. */
export const SHAPE_POINT_TOOL = `${SHAPE_EXTENSION}/${POINT_TOOL_NAME}`;

export {
  PATH_KIND,
  nodesEditable,
  nodesRewrite,
  shapeAsPoints,
  toPathRewrite,
} from "./convert.ts";
export * from "./nodes.ts";
export type { AreaPlace, AreaRun } from "./areas.ts";
export { NODES_KEY } from "./kinds/path.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * Insert arguments, checked: a known kind, a finite box of size 0 or more, a
 * valid style, and parameters of the kind with values it allows.
 */
function readInsertArgs(
  table: KindTable,
  args: unknown,
):
  | (InsertShapeArgs & {
      style: Partial<ShapeStyle>;
      params: Readonly<Record<string, Json>>;
    })
  | undefined {
  if (!isRecord(args)) return undefined;
  const { kind, x, y, w, h, rot, parent, style, params, area } = args;
  if (typeof kind !== "string" || !table.kinds.has(kind)) return undefined;
  if (!finite(x) || !finite(y) || !finite(w) || !finite(h) || w < 0 || h < 0)
    return undefined;
  if (rot !== undefined && !finite(rot)) return undefined;
  if (parent !== undefined && parent !== null && typeof parent !== "string")
    return undefined;
  if (style !== undefined && !isRecord(style)) return undefined;
  const checked: Partial<Record<string, unknown>> = {};
  for (const [key, value] of Object.entries(style ?? {})) {
    if (
      !(STYLE_KEYS as readonly string[]).includes(key) ||
      !isValidValue(table, key, value)
    )
      return undefined;
    checked[key] = value;
  }
  if (area !== undefined && (typeof area !== "boolean" || (area && kind !== PATH_KIND)))
    return undefined;
  if (params !== undefined && !isRecord(params)) return undefined;
  const own = table.kinds.get(kind)!.params ?? [];
  for (const [key, value] of Object.entries(params ?? {})) {
    const param = own.find((p) => p.key === key);
    if (param === undefined || !allowsParam(param, value)) return undefined;
  }
  return {
    kind,
    x,
    y,
    w,
    h,
    rot: normalizeRotation(rot ?? 0),
    parent: parent ?? null,
    style: checked as Partial<ShapeStyle>,
    params: (params ?? {}) as Readonly<Record<string, Json>>,
    area: area === true,
  };
}

/** A shape's box: top-left corner of the unturned box in its parent's space, size, rotation. */
function boxOf(r: Resolver, id: ElementId): NodeBox | undefined {
  const element = r.get(id);
  if (element?.size === undefined) return undefined;
  const at = r.localPosition(id);
  return {
    x: at.x,
    y: at.y,
    w: element.size.w,
    h: element.size.h,
    rot: element.rot ?? 0,
  };
}

/** `{ ids }` arguments, checked. */
function readIds(args: unknown): ElementId[] | undefined {
  if (!isRecord(args)) return undefined;
  const { ids } = args;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return undefined;
  return [...new Set(ids as string[])];
}

/** `{ id, nodes }` arguments, checked for their form only. */
function readNodesArgs(args: unknown): { id: ElementId; nodes: PathNodes } | undefined {
  if (!isRecord(args)) return undefined;
  const { id, nodes } = args;
  if (typeof id !== "string" || !Array.isArray(nodes)) return undefined;
  return { id, nodes: nodes as PathNodes };
}

/** Field arguments, checked. */
function readFieldChange(args: unknown): FieldChange | undefined {
  if (!isRecord(args)) return undefined;
  const { ids, key, value } = args;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return undefined;
  if (typeof key !== "string" || value === undefined) return undefined;
  return { ids, key, value: value as Json };
}

/**
 * True if every id is a shape the user may change: one they see, not locked
 * and not in a locked container (the rules of the basic commands), whose type
 * is loaded and not older than it.
 */
function allEditableShapes(
  ctx: CommandContext,
  r: Resolver,
  ids: readonly ElementId[],
): boolean {
  try {
    return (
      ids.length > 0 &&
      ids.every(
        (id) =>
          canTarget(ctx, r, id) &&
          elementFacts(ctx, id).type === SHAPE_TYPE &&
          capabilitiesOf(ctx, id).editContent,
      )
    );
  } catch {
    // An id that is not an element.
    return false;
  }
}

/** The side a front line's teeth are on (1 or -1); undefined for a shape without teeth. */
function teethSide(model: ShapeModel): number | undefined {
  const side = model.params[TOOTH_SIDE_KEY];
  return typeof side === "number" && model.params["tooth"] !== "none" ? side : undefined;
}

/** The document as resolved now. */
function resolve(ctx: Pick<CommandContext, "doc">): Resolver {
  return new Resolver(yLookup(ctx.doc));
}

/**
 * The data writes of a change, for one shape: the key itself, and for a
 * change of kind the new kind's parameters with their defaults (the old
 * kind's are removed, `removed`). Undefined if the change is not possible:
 * a change of kind from a kind this version does not know.
 */
function writesFor(
  table: KindTable,
  data: ElementData,
  change: FieldChange,
): { writes: ElementData; removed: string[] } | undefined {
  const value = normalizeValue(change.value);
  const from = table.kinds.get(readShape(table, data, () => {}).kind);
  const param = table.params.get(change.key);
  // A parameter only for a shape whose own kind lists it; none for an unknown kind.
  if (param !== undefined && !(from?.params ?? []).includes(param)) return undefined;
  if (change.key !== "kind") return { writes: { [change.key]: value }, removed: [] };
  const to = table.kinds.get(value as string);
  if (from === undefined || to === undefined) return undefined;
  if (from === to) return { writes: {}, removed: [] };
  const writes: Record<string, Json> = { kind: to.kind };
  for (const param of to.params ?? [])
    writes[param.key] =
      from.params?.includes(param) && Object.hasOwn(data, param.key)
        ? (data[param.key] as Json)
        : param.default;
  const removed = (from.params ?? [])
    .map((p) => p.key)
    .filter((key) => !Object.hasOwn(writes, key) && Object.hasOwn(data, key));
  return { writes: writes as ElementData, removed };
}

/** One shape's part of a change: its data writes, keys removed, and a new box (undefined: the same). */
interface Step {
  readonly id: ElementId;
  readonly writes: ElementData;
  readonly removed: readonly string[];
  readonly box?:
    | {
        readonly x: number;
        readonly y: number;
        readonly w: number;
        readonly h: number;
        readonly rot?: number;
      }
    | undefined;
}

/** Writes one shape's part of a change. */
function apply(ctx: CommandContext, { id, writes, removed, box }: Step): void {
  updateElementData(ctx, id, writes);
  if (removed.length > 0)
    edit(ctx.doc, () => {
      for (const key of removed) dataMap(ctx.doc, id).delete(key);
    });
  if (box !== undefined) {
    resizeElement(ctx.doc, id, box.w, box.h);
    if (box.rot !== undefined) rotateElement(ctx.doc, id, box.rot);
    moveElement(ctx.doc, id, box.x, box.y);
  }
}

/** True if a change would leave the data as it is. */
function changesNothing(
  data: ElementData,
  writes: ElementData,
  removed: readonly string[],
) {
  return (
    removed.length === 0 &&
    Object.entries(writes).every(
      ([key, value]) => Object.hasOwn(data, key) && data[key] === value,
    )
  );
}

/** True if the data with `writes` reads without a report: what `updateElementData` checks. */
function readsCleanly(table: KindTable, data: ElementData, writes: ElementData): boolean {
  let clean = true;
  readShape(table, { ...data, ...writes }, () => (clean = false));
  return clean;
}

/**
 * The box a shape gets when its kind changes, keeping its centre and
 * rotation: a kind drawn as a line gets a box 0 high, but one drawn along
 * points fills the box; a box 0 high or 0 wide (a line) that becomes a kind
 * drawn as a box gets a square as long as the line. Undefined when the box
 * stays as it is.
 */
function boxFor(
  r: Resolver,
  id: ElementId,
  to: ShapeKind,
): { x: number; y: number; w: number; h: number } | undefined {
  const size = r.get(id)?.size;
  if (size === undefined) return undefined;
  const { w, h } = size;
  const at = r.localPosition(id);
  // Next to nothing beside the other side, by rounding, is nothing.
  const flat = (a: number, b: number) => a <= b * 1e-9;
  let next: number;
  if (to.drawing === "line" && !isCourse(to)) next = 0;
  else if (flat(h, w)) next = w;
  else if (flat(w, h)) return { x: at.x - h / 2, y: at.y, w: h, h };
  else return undefined;
  if (next === h) return undefined;
  return { x: at.x, y: at.y + (h - next) / 2, w, h: next };
}

/** The field of a kind parameter, for the kinds that list it. */
function paramField(
  table: KindTable,
  param: Exclude<ShapeParam, { type: "data" }>,
): FieldDefinition<ShapeModel> {
  const users = table.paramKinds.get(param.key)!;
  const common = {
    key: param.key,
    label: param.label,
    quick: param.quick ?? false,
    get: (m: ShapeModel) => (m.params[param.key] ?? param.default) as Json,
    applies: (m: ShapeModel) => users.has(m.kind),
    command: SHAPE_SET,
  };
  switch (param.type) {
    case "number":
      return {
        ...common,
        control: {
          kind: "number",
          min: param.min,
          max: param.max,
          ...(param.step !== undefined ? { step: param.step } : {}),
        },
      };
    case "choice":
      return {
        ...common,
        control: {
          kind: "select",
          options: param.options.map((o) => ({ value: o.value, label: o.label })),
        },
      };
    case "toggle":
      return { ...common, control: { kind: "toggle" } };
  }
}

/** The properties of the shape type: the style, the kind, and each kind parameter once (not data parameters). */
function shapeFields(table: KindTable): FieldDefinition<ShapeModel>[] {
  const kindOf = (m: ShapeModel): ShapeKind | undefined => table.kinds.get(m.kind);
  return [
    {
      key: "fill",
      label: shapeLabel("fill"),
      quick: true,
      control: { kind: "fill", allowNone: true },
      get: (m) => m.fill,
      // Also for a kind from a newer version, whose style can be changed.
      applies: (m) => {
        const kind = kindOf(m);
        return kind === undefined || fillsOf(kind, m.params);
      },
      command: SHAPE_SET,
    },
    {
      key: "stroke",
      label: shapeLabel("stroke"),
      quick: true,
      control: { kind: "color", allowNone: true },
      get: (m) => m.stroke,
      command: SHAPE_SET,
    },
    {
      key: "strokeWidth",
      label: shapeLabel("stroke-width"),
      quick: true,
      control: { kind: "number", min: 0, max: 200, step: 1 },
      get: (m) => m.strokeWidth,
      command: SHAPE_SET,
    },
    {
      key: "strokeDash",
      label: shapeLabel("stroke-dash"),
      // A shape that is one area in the outline's colour has no line to dash.
      applies: (m) => kindOf(m)?.solid !== true,
      control: {
        kind: "select",
        options: STROKE_DASHES.map((dash) => ({
          value: dash,
          label: shapeLabel(`stroke-dash.${dash}`),
        })),
      },
      get: (m) => m.strokeDash,
      command: SHAPE_SET,
    },
    {
      key: "cornerRadius",
      label: shapeLabel("corner-radius"),
      control: { kind: "number", min: 0, max: 1000, step: 1 },
      get: (m) => m.cornerRadius,
      applies: (m) => {
        // Also for a kind from a newer version, which may have corners.
        const kind = kindOf(m);
        return kind === undefined || kind.corners === true;
      },
      command: SHAPE_SET,
    },
    {
      key: "opacity",
      label: shapeLabel("opacity"),
      control: { kind: "number", min: 0, max: 1, step: 0.05 },
      get: (m) => m.opacity,
      command: SHAPE_SET,
    },
    {
      key: "kind",
      label: shapeLabel("kind"),
      control: {
        kind: "select",
        options: [...table.kinds.values()].map((k) => ({
          value: k.kind,
          label: k.label,
        })),
      },
      get: (m) => m.kind,
      // A kind from a newer version cannot be changed to another here.
      applies: (m) => kindOf(m) !== undefined,
      command: SHAPE_SET,
    },
    ...[...table.params.values()]
      .filter((param) => param.type !== "data")
      .map((param) => paramField(table, param)),
  ];
}

/** The shape extension, both parts, for a list of kinds. */
export interface ShapeExtensionParts extends ShapeViewParts {
  readonly editing: ElementTypeEditing<ShapeModel>;
  readonly editExtension: EditExtension;
}

/**
 * Builds the shape extension for `kinds`. The program uses it once, with
 * SHAPE_KINDS (`shapeExtension`); tests use it to show that a kind written in
 * a file of its own needs no change to the framework.
 */
export function createShapeExtension(
  kinds: readonly ShapeKind[],
  view: ShapeViewParts = createShapeView(kinds),
): ShapeExtensionParts {
  const parts = view;
  const { table } = parts;
  const free = table.kinds.has(PATH_KIND);
  const editing = defineElementEditing(parts.view, {
    properties: [...shapeFields(table), ...nameFields(SHAPE_SET_NAME)],
    references: (m) => [...fastenedIds(m), ...(m.name ? linkedStops(m.name.text) : [])],
    // The name in the middle of an area; other shapes have none.
    textEditing(m, box) {
      const middle = nameMiddle(table, m, box);
      if (m.name === null || middle === null) return null;
      const { box: at } = namePlace(m.name, middle);
      return { key: "text", style: m.name.look, box: at, optional: true };
    },
    textPartAt(m, box, point) {
      const letters = nameLetters(table, m, box);
      return letters !== null && isIn(letters, point) ? "name" : null;
    },
    // Scaled with the map, or with what else is selected, the name is too.
    fitSize({ name }, { w, h }, _services, cause) {
      if (cause?.kind !== "scale" || name === null) return undefined;
      const textScale = name.scale * cause.factor;
      return isScale(textScale) ? { w, h, data: { textScale } } : undefined;
    },
    points: shapePoints(table),
    handles: endHandles(table, { moveEnd: SHAPE_MOVE_END, bend: SHAPE_BEND }),
    ...(free
      ? {
          actions: [
            SHAPE_WRITE_NAME,
            SHAPE_SWITCH_SIDE,
            SHAPE_TO_PATH,
            SHAPE_CLOSE_PATH,
            SHAPE_OPEN_PATH,
          ],
          openTool: (m: ShapeModel) =>
            nodesParam(table.kinds.get(m.kind)) !== undefined ? SHAPE_POINT_TOOL : null,
        }
      : {}),
  });

  const insert = defineCommand<unknown, ElementId>({
    name: "insert",
    label: shapeLabel("insert"),
    undoLabel: shapeLabel("insert.step"),
    quick: true,
    enabled: (ctx, args) => {
      const a = readInsertArgs(table, args);
      const r = resolve(ctx);
      return (
        a !== undefined && isOpenContainer(r, a.parent ?? null) && fastensWell(ctx, r, a)
      );
    },
    execute(ctx, args) {
      const a = readInsertArgs(table, args);
      const r = resolve(ctx);
      // Into the root or a container the user sees that is not locked.
      if (
        a === undefined ||
        !isOpenContainer(r, a.parent ?? null) ||
        !fastensWell(ctx, r, a)
      )
        throw new Error("Invalid shape insert arguments");
      const box = { x: a.x, y: a.y, w: a.w, h: a.h };
      const on =
        a.area === true
          ? placeArea(ctx, table, SHAPE_TYPE, a.parent ?? null, box)
          : { style: {}, name: {} };
      const id = insertElement(ctx, {
        type: SHAPE_TYPE,
        parent: a.parent ?? null,
        x: a.x,
        y: a.y,
        size: { w: a.w, h: a.h },
        rot: a.rot ?? 0,
        ...("index" in on ? { index: on.index } : {}),
        data: {
          ...newShapeData(table, a.kind, { ...on.style, ...a.style }),
          ...a.params,
          ...on.name,
        },
      });
      // A line drawn with fastened ends stands on what they are fastened to.
      const fastened = new Resolver(yLookup(ctx.doc));
      const line = lineState(ctx, fastened, table, id);
      if (line !== undefined) {
        const fast = fastenings(line.model.params);
        if (fast[0] !== null || fast[1] !== null) {
          const boxes = boxesOf(ctx, fastened, table, line, fast);
          const now = endsNow(line.kind, line.model, line.box);
          const resolved = resolveEnds(now, fast, boxes);
          const place = placeLine(
            line.kind,
            line.model.params,
            line.box,
            resolved.points,
            resolved.leaving,
          );
          const writes = lineWrites(line, place, fast);
          if (writes !== undefined) writeLine(ctx, line, writes);
        }
      }
      ctx.services.selection.set([id]);
      return id;
    },
  });

  /** True unless the insert fastens an end to something that cannot hold it. */
  const fastensWell = (
    ctx: CommandContext,
    r: Resolver,
    a: {
      readonly parent?: string | null;
      readonly params?: Readonly<Record<string, Json>>;
    },
  ): boolean => {
    for (const key of ["fromEl", "toEl"]) {
      const el = a.params?.[key];
      if (typeof el !== "string") continue;
      const box = targetBox(r, el, a.parent ?? null, "", (id) =>
        isLineShape(ctx, r, table, id),
      );
      if (box === undefined) return false;
    }
    return true;
  };

  /** What moving an end does, or undefined when it may not be done. */
  const planEnd = (ctx: CommandContext, args: unknown) => {
    const a = readMoveEnd(args);
    if (a === undefined) return undefined;
    const r = resolve(ctx);
    if (!allEditableShapes(ctx, r, [a.id])) return undefined;
    const line = lineState(ctx, r, table, a.id);
    if (line === undefined) return undefined;
    const planned = planMoveEnd(ctx, r, table, line, a);
    if (planned === undefined) return undefined;
    const writes = lineWrites(line, planned.place, planned.fast);
    if (writes !== undefined && !readsCleanly(table, line.data, writes.data))
      return undefined;
    return { line, writes };
  };

  const moveEnd = defineCommand<unknown, void>({
    name: "move-end",
    label: shapeLabel("move-end"),
    undoLabel: shapeLabel("move-end.step"),
    quick: true,
    // Run by the handles on a line's ends, with where the end was let go.
    internal: true,
    enabled: (ctx, args) => planEnd(ctx, args) !== undefined,
    execute(ctx, args) {
      const planned = planEnd(ctx, args);
      if (planned === undefined) throw new Error("Invalid move of a line's end");
      if (planned.writes !== undefined) writeLine(ctx, planned.line, planned.writes);
    },
  });

  /**
   * A line that becomes another kind drawn from point to point keeps its
   * ends where they are: its new box, rotation and parameters. Undefined
   * when either kind is not drawn so.
   */
  const endsKept = (ctx: CommandContext, r: Resolver, id: ElementId, to: ShapeKind) => {
    const line = lineState(ctx, r, table, id);
    if (line === undefined || endsOf(to) === undefined || line.kind === to)
      return undefined;
    const points = endsNow(line.kind, line.model, line.box);
    const place = endsOf(to)!.place(points[0], points[1], { rot: 0, h: 0 });
    return {
      box: { x: place.x, y: place.y, w: place.w, h: place.h, rot: place.rot },
      params: place.params as ElementData,
    };
  };

  /**
   * A shape with points of its own (a line drawn with the pen, a curved
   * arrow) that becomes a kind drawn along points keeps its line and where it
   * is. Undefined for other changes of kind.
   */
  const toCourse = (
    r: Resolver,
    id: ElementId,
    data: ElementData,
    to: ShapeKind,
  ): Step | undefined => {
    const model = readShape(table, data, () => {});
    const from = table.kinds.get(model.kind);
    const box = boxOf(r, id);
    if (from === undefined || from === to || !isCourse(to) || box === undefined)
      return undefined;
    if (nodesParam(from) === undefined) return undefined;
    const points = courseRewrite(
      from,
      data,
      model.params[NODES_KEY] as PathNodes,
      box,
      to,
    );
    const planned = writesFor(table, data, { ids: [id], key: "kind", value: to.kind });
    if (points === undefined || planned === undefined) return undefined;
    return {
      ...planned,
      id,
      writes: { ...planned.writes, ...points.writes },
      box: points.box,
    };
  };

  /**
   * What a change does to each shape, checked as a whole: every shape may be
   * changed, the value is one this version writes, and each shape's data
   * with the change reads cleanly (as `updateElementData` will check).
   */
  const plan = (ctx: CommandContext, args: unknown) => {
    const change = readFieldChange(args);
    if (change === undefined || !isValidValue(table, change.key, change.value))
      return undefined;
    // A data parameter (a free shape's points) has commands of its own.
    if (table.params.get(change.key)?.type === "data") return undefined;
    const r = resolve(ctx);
    if (!allEditableShapes(ctx, r, change.ids)) return undefined;
    const steps: Step[] = [];
    for (const id of new Set(change.ids)) {
      const data = readData(ctx, id);
      if (change.key === "kind" && change.value === PATH_KIND && free) {
        // Becoming a free shape keeps the outline as it is: the conversion.
        if (readShape(table, data, () => {}).kind === PATH_KIND) continue;
        const box = boxOf(r, id);
        const rewrite = box && toPathRewrite(table, data, box);
        if (rewrite === undefined || !readsCleanly(table, data, rewrite.writes))
          return undefined;
        steps.push({ id, ...rewrite });
        continue;
      }
      if (change.key === "kind") {
        const course = toCourse(r, id, data, table.kinds.get(change.value as string)!);
        if (course !== undefined) {
          if (!readsCleanly(table, data, course.writes)) return undefined;
          steps.push(course);
          continue;
        }
      }
      const planned = writesFor(table, data, change);
      if (planned === undefined || !readsCleanly(table, data, planned.writes))
        return undefined;
      // A shape that already has the value is left alone.
      if (changesNothing(data, planned.writes, planned.removed)) continue;
      const to =
        change.key === "kind" ? table.kinds.get(change.value as string)! : undefined;
      const between = to !== undefined ? endsKept(ctx, r, id, to) : undefined;
      if (between !== undefined) {
        // From point to point to point to point: the ends stay where they are.
        const writes = { ...planned.writes, ...between.params };
        if (!readsCleanly(table, data, writes)) return undefined;
        steps.push({ id, writes, removed: planned.removed, box: between.box });
        continue;
      }
      const box = to !== undefined ? boxFor(r, id, to) : undefined;
      steps.push({ id, ...planned, box });
    }
    // A change that changes nothing is not offered, and makes no undo step.
    return steps.length > 0 ? steps : undefined;
  };

  const set = defineCommand<unknown, void>({
    name: "set-style",
    label: shapeLabel("set-style"),
    undoLabel: shapeLabel("set-style.step"),
    quick: true,
    enabled: (ctx, args) => plan(ctx, args) !== undefined,
    execute(ctx, args) {
      const steps = plan(ctx, args);
      if (steps === undefined) throw new Error("Invalid shape change");
      for (const step of steps) apply(ctx, step);
    },
  });

  /** The shapes among `ids` that have points the user may change, with their data and box; undefined if any has none. */
  const shapesWithPoints = (ctx: CommandContext, ids: readonly ElementId[]) => {
    const r = resolve(ctx);
    if (!allEditableShapes(ctx, r, ids)) return undefined;
    const out: {
      id: ElementId;
      kind: ShapeKind;
      data: ElementData;
      box: NodeBox;
      nodes: PathNodes;
    }[] = [];
    for (const id of ids) {
      const data = readData(ctx, id);
      const model = readShape(table, data, () => {});
      const box = boxOf(r, id);
      const kind = table.kinds.get(model.kind);
      if (kind === undefined || box === undefined || !nodesEditable(data, kind))
        return undefined;
      out.push({ id, kind, data, box, nodes: model.params[NODES_KEY] as PathNodes });
    }
    return out;
  };

  /** The models of the selected shapes. */
  const selectedModels = (ctx: CommandContext): ShapeModel[] => {
    const out: ShapeModel[] = [];
    for (const id of ctx.services.selection.get()) {
      try {
        if (elementFacts(ctx, id).type !== SHAPE_TYPE) continue;
        out.push(readShape(table, readData(ctx, id), () => {}));
      } catch {
        // Not an element.
      }
    }
    return out;
  };

  const planToPath = (ctx: CommandContext, args: unknown): Step[] | undefined => {
    const ids = readIds(args);
    if (ids === undefined) return undefined;
    const r = resolve(ctx);
    if (!allEditableShapes(ctx, r, ids)) return undefined;
    const steps: Step[] = [];
    for (const id of ids) {
      const data = readData(ctx, id);
      // A free shape already is left alone.
      if (readShape(table, data, () => {}).kind === PATH_KIND) continue;
      const box = boxOf(r, id);
      const rewrite = box && toPathRewrite(table, data, box);
      if (rewrite === undefined || !readsCleanly(table, data, rewrite.writes))
        return undefined;
      steps.push({ id, ...rewrite });
    }
    return steps.length > 0 ? steps : undefined;
  };

  const toPath = defineCommand<unknown, void>({
    name: "to-path",
    label: shapeLabel("to-path"),
    description: shapeLabel("to-path.description"),
    undoLabel: shapeLabel("to-path.step"),
    quick: false,
    visible: (ctx) => selectedModels(ctx).some((m) => m.kind !== PATH_KIND),
    enabled: (ctx, args) => planToPath(ctx, args) !== undefined,
    execute(ctx, args) {
      const steps = planToPath(ctx, args);
      if (steps === undefined) throw new Error("Invalid conversion to a free shape");
      for (const step of steps) apply(ctx, step);
    },
  });

  const planNodes = (ctx: CommandContext, args: unknown): Step | undefined => {
    const a = readNodesArgs(args);
    if (a === undefined) return undefined;
    const [shape] = shapesWithPoints(ctx, [a.id]) ?? [];
    if (shape === undefined) return undefined;
    const rewrite = nodesRewrite(a.nodes, shape.box, shape.kind);
    if (rewrite === undefined || !readsCleanly(table, shape.data, rewrite.writes))
      return undefined;
    return { id: a.id, ...rewrite };
  };

  const setNodes = defineCommand<unknown, void>({
    name: "set-nodes",
    label: shapeLabel("set-nodes"),
    undoLabel: shapeLabel("set-nodes.step"),
    quick: false,
    enabled: (ctx, args) => planNodes(ctx, args) !== undefined,
    execute(ctx, args) {
      const step = planNodes(ctx, args);
      if (step === undefined) throw new Error("Invalid points");
      apply(ctx, step);
    },
  });

  /** The front lines among `ids` with teeth, and the side to put them on; undefined if any is not one. */
  const planSwitch = (ctx: CommandContext, args: unknown): Step[] | undefined => {
    const ids = readIds(args);
    if (ids === undefined) return undefined;
    const r = resolve(ctx);
    if (!allEditableShapes(ctx, r, ids)) return undefined;
    const steps: Step[] = [];
    for (const id of ids) {
      const side = teethSide(readShape(table, readData(ctx, id), () => {}));
      if (side === undefined) return undefined;
      steps.push({ id, writes: { [TOOTH_SIDE_KEY]: -side }, removed: [] });
    }
    return steps.length > 0 ? steps : undefined;
  };

  const switchSide = defineCommand<unknown, void>({
    name: "switch-side",
    label: shapeLabel("switch-side"),
    description: shapeLabel("switch-side.description"),
    undoLabel: shapeLabel("switch-side.step"),
    quick: false,
    visible: (ctx) => selectedModels(ctx).some((m) => teethSide(m) !== undefined),
    enabled: (ctx, args) => planSwitch(ctx, args) !== undefined,
    execute(ctx, args) {
      const steps = planSwitch(ctx, args);
      if (steps === undefined) throw new Error("No teeth to switch");
      for (const step of steps) updateElementData(ctx, step.id, step.writes);
    },
  });

  const bend = defineCommand<unknown, void>({
    name: "bend",
    label: shapeLabel("bend"),
    undoLabel: shapeLabel("bend.step"),
    quick: true,
    // Run by the handle in the middle of a curved arrow, with its new points.
    internal: true,
    enabled: (ctx, args) => planNodes(ctx, args) !== undefined,
    execute(ctx, args) {
      const step = planNodes(ctx, args);
      if (step === undefined) throw new Error("Invalid bend");
      apply(ctx, step);
    },
  });

  /** A command that makes every run of the body (not marks) closed, or open. */
  const closing = (closed: boolean) => {
    const name = closed ? "close-path" : "open-path";
    const wants = (nodes: PathNodes) =>
      nodes.some(
        (run) => run.role !== "mark" && run.points.length > 1 && run.closed !== closed,
      );
    const planClosing = (ctx: CommandContext, args: unknown): Step[] | undefined => {
      const ids = readIds(args);
      const shapes = ids && shapesWithPoints(ctx, ids);
      // Only a free shape can be closed: a course goes from an end to another.
      if (shapes === undefined || shapes.some((s) => s.kind.kind !== PATH_KIND))
        return undefined;
      const steps: Step[] = [];
      for (const shape of shapes) {
        if (!wants(shape.nodes)) continue;
        const local = nodesToLocal(shape.nodes, shape.box.w, shape.box.h).map((run) =>
          run.role === "mark" || run.points.length < 2 ? run : { ...run, closed },
        );
        const rewrite = nodesRewrite(local, shape.box, shape.kind);
        if (rewrite === undefined || !readsCleanly(table, shape.data, rewrite.writes))
          return undefined;
        steps.push({ id: shape.id, ...rewrite });
      }
      return steps.length > 0 ? steps : undefined;
    };
    return defineCommand<unknown, void>({
      name,
      label: shapeLabel(closed ? "close-path" : "open-path"),
      undoLabel: shapeLabel(closed ? "close-path.step" : "open-path.step"),
      quick: false,
      visible: (ctx) =>
        selectedModels(ctx).some(
          (m) => m.kind === PATH_KIND && wants(m.params[NODES_KEY] as PathNodes),
        ),
      enabled: (ctx, args) => planClosing(ctx, args) !== undefined,
      execute(ctx, args) {
        const steps = planClosing(ctx, args);
        if (steps === undefined) throw new Error("Nothing to close or open");
        for (const step of steps) apply(ctx, step);
      },
    });
  };

  const editExtension = defineEditExtension({
    view: parts.extension,
    // A name in an area has the text extension's styles.
    dependencies: [{ id: TEXT_EXTENSION }],
    contributes: {
      elementTypes: [editing],
      commands: free
        ? [
            insert,
            set,
            moveEnd,
            switchSide,
            bend,
            toPath,
            setNodes,
            closing(true),
            closing(false),
            ...nameCommands(table, SHAPE_TYPE, SHAPE_ADD_NAME),
          ]
        : [insert, set, moveEnd],
      afterCommands: [
        {
          name: "fastened-ends",
          run: (ctx, moved, _edited, command) =>
            settleEnds(ctx, table, moved, command.moved),
        },
      ],
      tools: [
        ...kinds
          .filter((kind) => kind.drawing !== "none")
          .map((kind) =>
            (kind.pointByPoint === true ? pointByPointTool : shapeTool)(
              table,
              SHAPE_TYPE,
              kind,
              SHAPE_INSERT,
            ),
          ),
        ...(free
          ? [
              penTool(table, SHAPE_TYPE, SHAPE_INSERT),
              pointTool(table, SHAPE_TYPE, {
                setNodes: SHAPE_SET_NODES,
                toPath: SHAPE_TO_PATH,
                remove: BASICS.delete,
              }),
            ]
          : []),
      ],
    },
  });
  return { ...parts, editing, editExtension };
}

const parts = createShapeExtension(SHAPE_KINDS, shapeViewParts);

/** The areas a container has: free shapes with something to fill. */
export const isAreaData = (data: ElementData): boolean => isArea(parts.table, data);

/**
 * A new area of closed runs in a container, given to `insertElement`
 * (docs/adr/0084): under what else lies there, with the look areas have on what is
 * under it. Null where it cannot be drawn. For many at the same time, `given` says how
 * each looks (`areaPlace`), and they are put in together at `areaIndex`: each of them would else be compared with
 * all the others.
 */
export const areaOf = (
  ctx: Pick<CommandContext, "doc" | "extensions">,
  container: ElementId | null,
  runs: readonly AreaRun[],
  given?: AreaPlace,
): NewTypedElement | null =>
  newArea(ctx, parts.table, SHAPE_TYPE, container, runs, given);

/** Where areas that come together to a container go among what lies there: the first of them. */
export const areaIndex = (
  ctx: Pick<CommandContext, "doc" | "extensions">,
  container: ElementId | null,
): number => firstIndex(ctx, parts.table, SHAPE_TYPE, container);

/** How one of them is made: with its look, and the letters of its name (none: to be written). */
export const areaPlace = (
  ctx: Pick<CommandContext, "doc" | "extensions">,
  look: AreaLook,
  letters = "",
): AreaPlace => ({ style: styleOfArea(look), name: newName(ctx, look, letters) });

/** A new line of open runs in a container, given to `insertElement`; null where it cannot be drawn. */
export const lineOf = (
  container: ElementId | null,
  runs: readonly AreaRun[],
  style: Partial<ShapeStyle>,
): NewTypedElement | null => newLine(parts.table, SHAPE_TYPE, container, runs, style);

/** The pen as a tool that draws areas: whatever ends the drawing closes it. */
export const areaPen = (session: ToolSession): ToolHandler =>
  penHandler(
    session,
    parts.table,
    SHAPE_TYPE,
    SHAPE_INSERT,
    parts.table.kinds.get(PATH_KIND)!,
    {
      closes: true,
    },
  );

/** The editing part of the shape type, with the program's kinds. */
export const shapeEditing: ElementTypeEditing<ShapeModel> = parts.editing;
/** The shape extension, with the program's kinds and their tools. */
export const shapeExtension: EditExtension = parts.editExtension;
