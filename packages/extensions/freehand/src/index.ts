// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-freehand: drawing by hand, with its editing part
// (docs/adr/0062). A pen and a highlighter draw strokes, one element per
// stroke, so moving, deleting, ordering, "one at a time" and undo work as for
// everything else; an eraser removes the strokes it touches. While one of
// the three is the tool, a panel in the properties column chooses its colour
// and width (and in advanced mode smoothing, pressure and a free width). A
// viewer imports "@galatsa/extension-freehand/view".

import { Resolver, type ElementId } from "@galatsa/core";
import { deleteElements, yLookup } from "@galatsa/core/ydoc";
import { canTarget, isOpenContainer } from "@galatsa/extension-basics";
import {
  capabilitiesOf,
  defineCommand,
  defineEditExtension,
  defineElementEditing,
  elementFacts,
  insertElement,
  updateElementData,
  type CommandContext,
  type EditExtension,
  type FieldChange,
  type FieldDefinition,
} from "@galatsa/extension-api/editing";
import { isColorValue } from "@galatsa/extension-api";
import {
  DRAWING_TOOLS,
  MAX_WIDTH_PX,
  MIN_WIDTH_PX,
  SIZES,
  optionWrite,
  toolOptions,
  type DrawingTool,
} from "./options.ts";
import { strokePoints } from "./points.ts";
import { drawingTool, eraserTool, type InsertStrokeArgs } from "./tools.ts";
import {
  FREEHAND_EXTENSION,
  KINDS,
  MAX_WIDTH,
  STROKE_TYPE,
  checkedValue,
  freehandLabel,
  freehandViewExtension,
  isPoints,
  strokeView,
  type StrokeModel,
} from "./view.ts";

export * from "./view.ts";
export * from "./options.ts";
export {
  DRAWING_GROUP,
  SIMPLIFY_PX,
  drawingTool,
  eraserTool,
  strokeOf,
  type InsertStrokeArgs,
} from "./tools.ts";

export const FREEHAND_COMMANDS = {
  insert: `${FREEHAND_EXTENSION}/insert`,
  erase: `${FREEHAND_EXTENSION}/erase`,
  set: `${FREEHAND_EXTENSION}/set`,
  setToolOption: `${FREEHAND_EXTENSION}/set-tool-option`,
} as const;

export const FREEHAND_TOOLS: { readonly [T in DrawingTool]: string } = {
  pen: `${FREEHAND_EXTENSION}/pen`,
  highlighter: `${FREEHAND_EXTENSION}/highlighter`,
  eraser: `${FREEHAND_EXTENSION}/eraser`,
};

export const DRAWING_PANEL = `${FREEHAND_EXTENSION}/drawing`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const resolve = (ctx: Pick<CommandContext, "doc">): Resolver =>
  new Resolver(yLookup(ctx.doc));

/** Insert arguments, checked: a finite box above 0, points, and values this version writes. */
function readInsert(args: unknown): InsertStrokeArgs | null {
  if (!isRecord(args)) return null;
  const { parent, x, y, w, h, points, color, width, kind, smoothing } = args;
  if (parent !== null && typeof parent !== "string") return null;
  if (!finite(x) || !finite(y) || !finite(w) || !finite(h) || !(w > 0) || !(h > 0))
    return null;
  if (!isPoints(points)) return null;
  for (let i = 2; i < points.length; i += 3)
    if (points[i]! < 0 || points[i]! > 1) return null;
  if (!isColorValue(color) || checkedValue("width", width) === null) return null;
  if (
    checkedValue("kind", kind) === null ||
    checkedValue("smoothing", smoothing) === null
  )
    return null;
  return args as unknown as InsertStrokeArgs;
}

/**
 * Makes a stroke: InsertStrokeArgs (the tools give them). Into the root or
 * a container the user sees that is not locked. Leaves the selection empty,
 * so that drawing one stroke after another shows no handles.
 */
const insert = defineCommand<unknown, ElementId>({
  name: "insert",
  label: freehandLabel("insert"),
  undoLabel: freehandLabel("insert.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) => {
    const a = readInsert(args);
    return a !== null && isOpenContainer(resolve(ctx), a.parent);
  },
  execute(ctx, args) {
    const a = readInsert(args);
    if (a === null || !isOpenContainer(resolve(ctx), a.parent))
      throw new Error("Invalid stroke insert arguments");
    const id = insertElement(ctx, {
      type: STROKE_TYPE,
      parent: a.parent,
      x: a.x,
      y: a.y,
      size: { w: a.w, h: a.h },
      data: {
        points: [...a.points],
        color: a.color.toLowerCase(),
        width: a.width,
        kind: a.kind,
        smoothing: a.smoothing,
      },
    });
    ctx.services.selection.set([]);
    return id;
  },
});

/** Strokes the user may change: seen, not locked, of this version's type or older. */
function editableStrokes(ctx: CommandContext, ids: unknown): ElementId[] | null {
  if (!Array.isArray(ids) || ids.length === 0) return null;
  if (!ids.every((id) => typeof id === "string")) return null;
  const r = resolve(ctx);
  try {
    for (const id of ids as ElementId[])
      if (
        !canTarget(ctx, r, id) ||
        elementFacts(ctx, id).type !== STROKE_TYPE ||
        !capabilitiesOf(ctx, id).editContent
      )
        return null;
  } catch {
    return null;
  }
  return [...new Set(ids as ElementId[])];
}

/** Removes strokes (`{ ids }`): what the eraser touched. One undo step. */
const erase = defineCommand<unknown, void>({
  name: "erase",
  label: freehandLabel("erase"),
  undoLabel: freehandLabel("erase.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) => isRecord(args) && editableStrokes(ctx, args.ids) !== null,
  execute(ctx, args) {
    const ids = isRecord(args) ? editableStrokes(ctx, args.ids) : null;
    if (ids === null) throw new Error("Invalid erase arguments");
    deleteElements(ctx.doc, ids);
    const r = resolve(ctx);
    ctx.services.selection.set(
      ctx.services.selection.get().filter((id) => !r.isGone(id)),
    );
  },
});

/** Changes one key of strokes: a FieldChange. Every field of a stroke runs it. */
const set = defineCommand<unknown, void>({
  name: "set",
  label: freehandLabel("set"),
  undoLabel: freehandLabel("set.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) =>
    isRecord(args) &&
    typeof args.key === "string" &&
    checkedValue(args.key, args.value) !== null &&
    editableStrokes(ctx, args.ids) !== null,
  execute(ctx, args) {
    const change = args as FieldChange;
    const value = checkedValue(change.key, change.value);
    const ids = editableStrokes(ctx, change.ids);
    if (value === null || ids === null) throw new Error("Invalid stroke change");
    for (const id of ids) updateElementData(ctx, id, { [change.key]: value });
  },
});

/** The drawing tool that is the current tool, or null. */
export function currentDrawingTool(
  ctx: Pick<CommandContext, "services">,
): DrawingTool | null {
  const current = ctx.services.tools.current();
  return DRAWING_TOOLS.find((t) => FREEHAND_TOOLS[t] === current) ?? null;
}

/**
 * Changes a choice of the current drawing tool (a FieldChange of the
 * panel; `ids` are not read): a user setting, not an undo step.
 */
const setToolOption = defineCommand<unknown, void>({
  name: "set-tool-option",
  label: freehandLabel("set-tool-option"),
  quick: true,
  internal: true,
  undoable: false,
  enabled: (ctx, args) => {
    const tool = currentDrawingTool(ctx);
    return (
      tool !== null &&
      isRecord(args) &&
      typeof args.key === "string" &&
      optionWrite(tool, args.key, args.value) !== null
    );
  },
  execute(ctx, args) {
    const tool = currentDrawingTool(ctx);
    const write =
      tool !== null && isRecord(args) && typeof args.key === "string"
        ? optionWrite(tool, args.key, args.value)
        : null;
    if (write === null) throw new Error("Invalid drawing tool choice");
    ctx.services.settings.set(write.key, write.value);
  },
});

/** The properties of a selected stroke. */
const FIELDS: readonly FieldDefinition<StrokeModel>[] = [
  {
    key: "color",
    label: freehandLabel("color"),
    quick: true,
    control: { kind: "color" },
    get: (m) => m.color,
    command: FREEHAND_COMMANDS.set,
  },
  {
    key: "width",
    label: freehandLabel("stroke-width"),
    quick: true,
    control: { kind: "number", min: 0, max: MAX_WIDTH, step: 1 },
    get: (m) => m.width,
    command: FREEHAND_COMMANDS.set,
  },
  {
    key: "smoothing",
    label: freehandLabel("smoothing"),
    control: { kind: "range", min: 0, max: 1, step: 0.05, percent: true },
    get: (m) => m.smoothing,
    command: FREEHAND_COMMANDS.set,
  },
  {
    key: "kind",
    label: freehandLabel("kind"),
    control: {
      kind: "select",
      options: KINDS.map((value) => ({ value, label: freehandLabel(`kind.${value}`) })),
    },
    get: (m) => m.kind,
    command: FREEHAND_COMMANDS.set,
  },
];

export const strokeEditing = defineElementEditing(strokeView, {
  points: strokePoints,
  properties: FIELDS,
});

const SIZE_LABELS = ["size.thin", "size.medium", "size.thick"] as const;

/** The choices of the drawing tool, in the panel shown while it is the tool. */
const TOOL_FIELDS: readonly FieldDefinition<CommandContext>[] = [
  {
    key: "color",
    label: freehandLabel("color"),
    quick: true,
    control: { kind: "color" },
    get: (ctx) =>
      toolOptions(ctx.services.settings, currentDrawingTool(ctx) ?? "pen").color,
    applies: (ctx) => currentDrawingTool(ctx) !== "eraser",
    command: FREEHAND_COMMANDS.setToolOption,
  },
  // Each tool's own three widths.
  ...DRAWING_TOOLS.map((tool): FieldDefinition<CommandContext> => ({
    key: `size.${tool}`,
    label: freehandLabel("size"),
    quick: true,
    control: {
      kind: "select",
      options: SIZES[tool].map((value, i) => ({
        value,
        label: freehandLabel(SIZE_LABELS[i]!),
      })),
    },
    get: (ctx) => toolOptions(ctx.services.settings, tool).width,
    applies: (ctx) => currentDrawingTool(ctx) === tool,
    command: FREEHAND_COMMANDS.setToolOption,
  })),
  {
    key: "width",
    label: freehandLabel("width"),
    control: {
      kind: "number",
      min: MIN_WIDTH_PX,
      max: MAX_WIDTH_PX,
      step: 0.5,
      unit: freehandLabel("width.unit"),
    },
    get: (ctx) =>
      toolOptions(ctx.services.settings, currentDrawingTool(ctx) ?? "pen").width,
    command: FREEHAND_COMMANDS.setToolOption,
  },
  {
    key: "smoothing",
    label: freehandLabel("smoothing"),
    control: { kind: "range", min: 0, max: 1, step: 0.05, percent: true },
    get: (ctx) =>
      toolOptions(ctx.services.settings, currentDrawingTool(ctx) ?? "pen").smoothing,
    applies: (ctx) => currentDrawingTool(ctx) !== "eraser",
    command: FREEHAND_COMMANDS.setToolOption,
  },
  {
    key: "pressure",
    label: freehandLabel("pressure"),
    control: { kind: "toggle" },
    get: (ctx) => toolOptions(ctx.services.settings, "pen").pressure,
    applies: (ctx) => currentDrawingTool(ctx) === "pen",
    command: FREEHAND_COMMANDS.setToolOption,
  },
];

export const freehandExtension: EditExtension = defineEditExtension({
  view: freehandViewExtension,
  contributes: {
    elementTypes: [strokeEditing],
    commands: [insert, erase, set, setToolOption],
    tools: [
      drawingTool("pen", FREEHAND_COMMANDS.insert, "n"),
      drawingTool("highlighter", FREEHAND_COMMANDS.insert, "h"),
      eraserTool(FREEHAND_COMMANDS.erase, "x"),
    ],
    panels: [
      {
        // The drawing tool's choices, under the properties while it is the tool.
        name: "drawing",
        label: freehandLabel("panel"),
        quick: true,
        location: "side",
        side: "end",
        visible: (ctx) => currentDrawingTool(ctx) !== null,
        content: { kind: "fields", fields: TOOL_FIELDS },
      },
    ],
  },
});
