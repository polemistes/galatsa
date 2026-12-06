// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-svg: "Convert to shapes" (docs/adr/0054-import-svg-and-pdf.md).
// An SVG file is inserted as an image, as ever; this command replaces such
// an image with a group of shapes, text boxes and images that can each be
// edited, where the image was, in one undo step. Reading the file is work
// the editor's imports run (with progress, a way to cancel and a report of
// what could not be kept); the reader is loaded only then. Putting the
// drawing in the document is a second, internal command.

import {
  isRemoved,
  Resolver,
  type AssetId,
  type ElementId,
  type Rect,
} from "@galatsa/core";
import {
  deleteElements,
  pasteFragment,
  removeBuild,
  reparent,
  roots,
  setBuild,
  setStopView,
  setVisibility,
  slotsOf,
  stopsAndRoutesOf,
  yLookup,
} from "@galatsa/core/ydoc";
import { defineViewExtension, EXTENSION_API_VERSION } from "@galatsa/extension-api";
import {
  buildFragment,
  capabilitiesOf,
  defineCommand,
  defineEditExtension,
  elementFacts,
  fitElementSize,
  isBackground,
  readData,
  type CommandContext,
  type EditExtension,
  type ImportWork,
} from "@galatsa/extension-api/editing";
import { canTarget } from "@galatsa/extension-basics";
import { IMAGE_TYPE, readImage, type ImageModel } from "@galatsa/extension-image/view";
import { TEXT_TYPE } from "@galatsa/extension-text";
import * as Y from "yjs";
import type { ConvertTarget } from "./convert.ts";
import { SVG_EXTENSION, svgLabel } from "./labels.ts";
import { svgMessages } from "./messages/index.ts";
import type { Drawing } from "./model.ts";
import type { ImagePlace } from "./place.ts";

export { SVG_EXTENSION, svgLabel, svgMessages };
export { MAX_ELEMENTS, countItems, type Drawing, type DrawingItem } from "./model.ts";
export type { ImagePlace, PlaceNotice } from "./place.ts";

/** Converts the selected SVG image (`{ ids }`, one image) into shapes. */
export const SVG_TO_SHAPES = `${SVG_EXTENSION}/to-shapes`;
/** Internal: replaces an image with a drawing read from it (`{ id, asset, drawing }`). */
export const SVG_REPLACE = `${SVG_EXTENSION}/replace`;

const SVG_MEDIA_TYPE = "image/svg+xml";

/** An asset's description, as far as the conversion needs it. */
function assetFacts(
  ctx: Pick<CommandContext, "doc">,
  asset: AssetId,
): { mediaType: string; name: string; width: number; height: number } | null {
  const value = roots(ctx.doc).assets.get(asset) as unknown;
  if (value === null || typeof value !== "object") return null;
  const get = (key: string): unknown =>
    value instanceof Y.Map ? value.get(key) : (value as Record<string, unknown>)[key];
  const mediaType = get("mediaType");
  const name = get("name");
  const width = get("width");
  const height = get("height");
  if (
    typeof mediaType !== "string" ||
    typeof width !== "number" ||
    typeof height !== "number"
  )
    return null;
  if (!(width > 0) || !(height > 0)) return null;
  return { mediaType, name: typeof name === "string" ? name : "", width, height };
}

/** An SVG image that can be converted, with what the conversion needs of it. */
interface SvgImage {
  readonly id: ElementId;
  readonly parent: ElementId | null;
  readonly model: ImageModel;
  readonly asset: AssetId;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly place: ImagePlace;
}

function svgImage(ctx: CommandContext, id: unknown): SvgImage | undefined {
  if (typeof id !== "string") return undefined;
  try {
    const r = new Resolver(yLookup(ctx.doc));
    if (!canTarget(ctx, r, id)) return undefined;
    if (elementFacts(ctx, id).type !== IMAGE_TYPE || !capabilitiesOf(ctx, id).editContent)
      return undefined;
    if (isBackground(ctx, id)) return undefined;
    // Inside a group that is gone, the image is not where it is written; left alone.
    const parent = r.parentOf(id);
    if (parent !== r.logicalParentOf(id)) return undefined;
    const model = readImage(readData(ctx, id), () => {});
    if (model.asset === null) return undefined;
    const facts = assetFacts(ctx, model.asset);
    if (facts === null || facts.mediaType !== SVG_MEDIA_TYPE) return undefined;
    const element = r.get(id);
    if (element?.size === undefined) return undefined;
    const at = r.localPosition(id);
    const crop: Rect = model.crop ?? { x: 0, y: 0, w: facts.width, h: facts.height };
    const own = (roots(ctx.doc).elements.get(id) as Y.Map<unknown> | undefined)?.get(
      "name",
    );
    const name = typeof own === "string" && own.trim() !== "" ? own : facts.name;
    return {
      id,
      parent,
      model,
      asset: model.asset,
      name: name !== "" ? name : "SVG",
      width: facts.width,
      height: facts.height,
      place: {
        box: {
          x: at.x,
          y: at.y,
          w: element.size.w,
          h: element.size.h,
          rot: element.rot ?? 0,
        },
        crop,
        opacity: model.opacity,
      },
    };
  } catch {
    return undefined;
  }
}

function selectedImage(ctx: CommandContext, args: unknown): SvgImage | undefined {
  if (args === null || typeof args !== "object") return undefined;
  const ids = (args as { ids?: unknown }).ids;
  if (!Array.isArray(ids) || ids.length !== 1) return undefined;
  return svgImage(ctx, ids[0]);
}

function hasLook(model: ImageModel): boolean {
  return (
    model.brightness !== 0 ||
    model.contrast !== 0 ||
    model.saturation !== 0 ||
    model.filter !== "none" ||
    model.tint !== null ||
    model.mask !== null
  );
}

const toShapes = defineCommand<{ readonly ids: readonly ElementId[] }, boolean>({
  name: "to-shapes",
  label: svgLabel("to-shapes"),
  description: svgLabel("to-shapes.description"),
  quick: true,
  undoable: false,
  selectionMenu: { group: "svg" },
  visible: (ctx) =>
    selectedImage(ctx, { ids: ctx.services.selection.get() }) !== undefined,
  enabled: (ctx, args) =>
    !ctx.services.imports.running() && selectedImage(ctx, args) !== undefined,
  execute(ctx, args) {
    const image = selectedImage(ctx, args);
    if (image === undefined) throw new Error("Not an SVG image to convert");
    const target: ConvertTarget = {
      id: image.id,
      asset: image.asset,
      name: image.name,
      width: image.width,
      height: image.height,
      place: image.place,
      hasLook: hasLook(image.model),
    };
    const work: ImportWork = {
      async read(context) {
        const [{ convertSvg }, loaded] = await Promise.all([
          import("./convert.ts"),
          import("./place.ts"),
        ]);
        placing = loaded;
        return convertSvg(target, context, SVG_REPLACE);
      },
    };
    return ctx.services.imports.start(work);
  },
});

/**
 * The code that places a drawing, loaded with the reader (it is not needed
 * before an image has been read), so that neither is in the program's start.
 */
let placing: typeof import("./place.ts") | null = null;

/** The arguments of the replace command, checked as far as their form. */
interface ReplaceArgs {
  readonly id: ElementId;
  readonly asset: AssetId;
  readonly drawing: Drawing;
}

function readReplace(
  ctx: CommandContext,
  args: unknown,
): (ReplaceArgs & { image: SvgImage }) | undefined {
  if (args === null || typeof args !== "object") return undefined;
  const a = args as Partial<ReplaceArgs>;
  if (placing === null) return undefined;
  if (typeof a.asset !== "string" || !isDrawing(a.drawing)) return undefined;
  const image = svgImage(ctx, a.id);
  if (image === undefined || image.asset !== a.asset) return undefined;
  return { id: image.id, asset: a.asset, drawing: a.drawing, image };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Whether a value has the form of a drawing (its numbers are checked where they are placed). */
function isDrawing(value: unknown): value is Drawing {
  if (!isRecord(value) || !Array.isArray(value["items"]) || !isRecord(value["assets"]))
    return false;
  const items = (list: unknown[], depth: number): boolean =>
    depth < 128 &&
    list.every((item) => {
      if (!isRecord(item)) return false;
      switch (item["kind"]) {
        case "shape":
          return Array.isArray(item["runs"]);
        case "text":
          return Array.isArray(item["lines"]) && Array.isArray(item["matrix"]);
        case "image":
          return (
            typeof item["asset"] === "string" &&
            isRecord(item["rect"]) &&
            Array.isArray(item["matrix"])
          );
        case "group":
          return Array.isArray(item["children"]) && items(item["children"], depth + 1);
        default:
          return false;
      }
    });
  return items(value["items"], 0);
}

const replace = defineCommand<ReplaceArgs, ElementId>({
  name: "replace",
  label: svgLabel("to-shapes"),
  undoLabel: svgLabel("to-shapes.step"),
  quick: true,
  internal: true,
  enabled: (ctx, args) => readReplace(ctx, args) !== undefined,
  execute(ctx, args) {
    const a = readReplace(ctx, args);
    if (a === undefined) throw new Error("Not an SVG image to replace");
    const { image } = a;
    const placed = placing!.placeDrawing(a.drawing, image.place, image.name);
    if (placed === null) throw new Error("The drawing makes no element");
    const fragment = buildFragment([placed.node], a.drawing.assets);
    const pasted = pasteFragment(ctx.doc, fragment, { parent: image.parent });
    const root = pasted.ids.get(fragment.roots[0]!)!;
    // Where the image was among its siblings.
    const r = new Resolver(yLookup(ctx.doc));
    const index = slotsOf(r, image.parent, root).findIndex((s) => s.id === image.id);
    if (index >= 0) reparent(ctx.doc, root, image.parent, { index });
    // Slides that showed the image show the drawing.
    const { stops } = stopsAndRoutesOf(ctx.doc);
    for (const [stopId, stop] of Object.entries(stops)) {
      if (isRemoved(stopId, stop)) continue;
      if (stop.view.kind === "element" && stop.view.element === image.id)
        setStopView(ctx.doc, stopId, { ...stop.view, element: root });
      const visibility = stop.visibility[image.id];
      if (visibility !== undefined) {
        setVisibility(ctx.doc, stopId, root, visibility.action, {
          ...(visibility.ext !== undefined ? { ext: visibility.ext } : {}),
        });
        setVisibility(ctx.doc, stopId, image.id, null);
      }
      const build = stop.builds[image.id];
      if (build !== undefined) {
        const order = Object.entries(stop.builds)
          .sort(([, x], [, y]) => (x.order < y.order ? -1 : x.order > y.order ? 1 : 0))
          .map(([id]) => id);
        setBuild(ctx.doc, stopId, root, {
          index: order.indexOf(image.id),
          ...(build.ext !== undefined ? { ext: build.ext } : {}),
        });
        removeBuild(ctx.doc, stopId, image.id);
      }
    }
    deleteElements(ctx.doc, [image.id]);
    // Text boxes take the height their lines need.
    for (const [from, to] of pasted.ids)
      if (fragment.elements[from]?.type === TEXT_TYPE) fitElementSize(ctx, to);
    ctx.services.selection.set([root]);
    return root;
  },
});

export const svgViewExtension = defineViewExtension({
  id: SVG_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [svgMessages],
});

export const svgExtension: EditExtension = defineEditExtension({
  view: svgViewExtension,
  contributes: { commands: [toShapes, replace] },
});
