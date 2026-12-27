// SPDX-License-Identifier: GPL-3.0-or-later

// The picture exports (docs/adr/0031-export.md, docs/adr/0034-export-to-pictures.md):
// PNG and JPG files of
//
// - one slide, as a screen of the presentation's format shows it at rest,
//   with what the path shows there;
// - every slide of a path, as numbered files;
// - what is selected (a frame, or several elements), with the air a slide
//   that followed it would give it;
// - the whole canvas, as one picture (a poster), as an overview shows it;
//
// at a width the user chooses, the height following the region. A slide
// that shows elements one at a time is one picture with all of them shown,
// or, by choice, one picture per step. A picture that fits in one canvas is
// drawn and encoded by the browser; a larger one is drawn in bands and
// encoded here (png.ts, jpeg.ts), so its size is limited only by the
// program's largest side. A PNG may leave out the canvas's background.
//
// One exporter per format, in one extension that the editor's export menu,
// dialog and command search offer without a change to the editor. Each
// writes its pictures as files of a set (`output: "files"`): the editor
// saves one as that file, several in a folder or a ZIP file.

import {
  ELEMENT_PADDING,
  FRAME_TYPE,
  OVERVIEW_PADDING,
  Resolver,
  buildsAt,
  fitToAspect,
  hiddenAt,
  lookupFromRecord,
  routeSteps,
  stopRegion,
  unionRect,
  viewRegion,
  type DocumentSnapshot,
  type ElementId,
  type Rect,
} from "@galatsa/core";
import {
  EXTENSION_API_VERSION,
  backgroundOf,
  defineViewExtension,
  messageKey,
  readPalette,
  resolveFill,
} from "@galatsa/extension-api";
import {
  defineEditExtension,
  fitsInOnePiece,
  throwIfCancelled,
  type EditExtension,
  type ExportContext,
  type ExporterDefinition,
  type ExportInput,
  type ExportOptionValues,
  type ExportOutput,
  type ExportScopeKind,
  type Notice,
  type RegionRequest,
} from "@galatsa/extension-api/editing";
import {
  DEFAULT_SCREEN_FORMAT,
  SCREEN_FORMAT_SETTING,
  aspectOf,
  isScreenFormat,
} from "@galatsa/extension-routes/format";
import type { BundleKey } from "@galatsa/i18n";
import { JpegWriter } from "./jpeg.ts";
import { exportImageMessages } from "./messages/index.ts";
import { PngWriter } from "./png.ts";

export { JpegWriter, scaledTable, type JpegOptions } from "./jpeg.ts";
export { PngWriter, chunk, crc32, type PngOptions } from "./png.ts";
export { exportImageMessages };

export const EXPORT_IMAGE_EXTENSION = "galatsa.export-image";

/** The exporters' ids. */
export const PNG_EXPORTER = `${EXPORT_IMAGE_EXTENSION}/png`;
export const JPG_EXPORTER = `${EXPORT_IMAGE_EXTENSION}/jpg`;
/** Vectors (docs/adr/0045-export-to-svg.md). */
export const SVG_EXPORTER = `${EXPORT_IMAGE_EXTENSION}/svg`;

/**
 * The width a picture is exported at unless the user chooses another: 1920
 * pixels, the width of a full HD screen, the most common screen a
 * presentation is shown on.
 */
export const DEFAULT_WIDTH = 1920;
/** The narrowest: 16 pixels, below which a slide is not a picture of anything. */
export const MIN_WIDTH = 16;
/**
 * The widest the option offers: 65535, the program's largest side of an
 * exported picture (the editor's `EXPORT_MAX_SIDE`), and the largest a JPEG
 * can record. The host's `limits.maxSide` is what counts; a wider choice is
 * cut to it.
 */
export const MAX_WIDTH = 65535;
/**
 * The JPEG quality: 0.92, the default of Chromium's and Firefox's canvas
 * encoders, given to every engine so that they agree, and the same (92)
 * for pictures encoded here. A choice of quality is F2-06's.
 */
export const JPEG_QUALITY = 0.92;

/** The choices of the "steps" option. */
export const STEPS_ALL = "all";
export const STEPS_EACH = "each";

type Format = "png" | "jpg" | "svg";

function label(key: BundleKey<typeof exportImageMessages>) {
  return messageKey(exportImageMessages, key);
}

/** Width over height of the presentation's screen (docs/adr/0018). */
export function screenAspect(snapshot: Pick<DocumentSnapshot, "settings">): number {
  const value = Object.hasOwn(snapshot.settings, SCREEN_FORMAT_SETTING)
    ? snapshot.settings[SCREEN_FORMAT_SETTING]
    : undefined;
  return aspectOf(isScreenFormat(value) ? value : DEFAULT_SCREEN_FORMAT);
}

/** The chosen width, as a whole number of pixels within the limits. */
export function chosenWidth(options: ExportOptionValues, maxSide: number): number {
  const value = options["width"];
  const width =
    typeof value === "number" && Number.isFinite(value)
      ? Math.round(value)
      : DEFAULT_WIDTH;
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, maxSide, width));
}

/**
 * The size of a picture of a region of `aspect` (width over height) at the
 * chosen width: the height follows, and where it would be higher than
 * `maxSide`, the height is `maxSide` and the width follows instead.
 */
export function pictureSize(
  width: number,
  aspect: number,
  maxSide: number,
): { width: number; height: number } {
  let w = width;
  let h = Math.max(1, Math.round(w / aspect));
  if (h > maxSide) {
    h = maxSide;
    w = Math.max(1, Math.min(maxSide, Math.round(h * aspect)));
  }
  return { width: w, height: h };
}

function opaqueColor(color: string): boolean {
  return color.length === 7 || color.slice(7).toLowerCase() === "ff";
}

/**
 * Whether the canvas's background covers everything: then every pixel of a
 * picture with the background is opaque, and a PNG drawn in bands needs no
 * alpha channel.
 */
export function backgroundIsOpaque(settings: DocumentSnapshot["settings"]): boolean {
  const stored = backgroundOf(settings);
  if (stored === null) return true;
  const palette = readPalette((key) =>
    Object.hasOwn(settings, key) ? settings[key] : undefined,
  );
  const fill = resolveFill(stored, palette);
  if (typeof fill === "string") return opaqueColor(fill);
  if (fill.kind === "pattern")
    return (
      fill.background !== null && opaqueColor(fill.color) && opaqueColor(fill.background)
    );
  return opaqueColor(fill.from) && opaqueColor(fill.to);
}

/** A rectangle grown on every side by `padding` times its larger side. */
function padded(rect: Rect, padding: number): Rect {
  const margin = Math.max(rect.w, rect.h) * padding;
  return {
    x: rect.x - margin,
    y: rect.y - margin,
    w: rect.w + 2 * margin,
    h: rect.h + 2 * margin,
  };
}

/**
 * The region of the selection: the box around the elements, in their
 * container's space when they share one (else the root's), with the air a
 * slide that follows such an element gives it (none for frames only).
 */
export function selectionRegion(
  resolver: Resolver,
  ids: readonly ElementId[],
): { space: ElementId | null; rect: Rect } | null {
  const there = ids.filter((id) => resolver.get(id) !== undefined);
  if (there.length === 0) return null;
  const first = resolver.parentOf(there[0]!);
  const space = there.every((id) => resolver.parentOf(id) === first) ? first : null;
  let box: Rect | null = null;
  for (const id of there) {
    const b = resolver.boundsIn(id, space);
    if (b !== null) box = box === null ? b : unionRect(box, b);
  }
  if (box === null || !(box.w > 0 || box.h > 0)) return null;
  const frames = there.every((id) => resolver.get(id)?.type === FRAME_TYPE);
  return { space, rect: padded(box, frames ? 0 : ELEMENT_PADDING) };
}

/** One picture to draw, and the file it goes into. */
export interface PlannedPicture {
  readonly file: string;
  readonly request: RegionRequest;
  readonly width: number;
  readonly height: number;
}

/** The pictures of an export, and how many slides showed nothing and were left out. */
export interface PicturePlan {
  readonly pictures: readonly PlannedPicture[];
  readonly skipped: number;
}

/** A number with leading zeros to `digits`. */
function padNumber(n: number, digits: number): string {
  return String(n).padStart(digits, "0");
}

/**
 * The pictures an export makes, named after `name` with the format's
 * extension: one per slide of a path (numbered by place: "name 03.png"),
 * one per step of a slide shown one at a time where that is chosen
 * ("name 03-1.png" on arrival, then one per element shown), else one.
 */
export function planPictures(
  input: Pick<ExportInput, "snapshot" | "scope" | "options">,
  name: string,
  extension: string,
  maxSide: number,
): PicturePlan {
  const { snapshot, scope, options } = input;
  const resolver = new Resolver(lookupFromRecord(snapshot.elements));
  const width = chosenWidth(options, maxSide);
  const eachStep = options["steps"] === STEPS_EACH;
  const pictures: PlannedPicture[] = [];
  let skipped = 0;

  const region = (
    space: ElementId | null,
    rect: Rect,
    file: string,
    more: Pick<RegionRequest, "hidden" | "pickedOut"> = {},
  ): void => {
    const size = pictureSize(width, rect.w / rect.h, maxSide);
    pictures.push({
      file: `${file}.${extension}`,
      request: { space, rect, ...more },
      ...size,
    });
  };

  /** One slide of a path: one picture, or one per step. */
  const slide = (route: string, position: number, stop: string, file: string): void => {
    const shown = stopRegion(snapshot, resolver, stop);
    if (shown === null) {
      skipped++;
      return;
    }
    const rect = fitToAspect(shown.rect, screenAspect(snapshot));
    const builds = eachStep ? buildsAt(snapshot, route, position).length : 0;
    if (builds === 0) {
      region(shown.space, rect, file, { hidden: hiddenAt(snapshot, route, position) });
      return;
    }
    const digits = String(builds + 1).length;
    for (let built = 0; built <= builds; built++)
      region(
        shown.space,
        rect,
        `${file}${scope.kind === "route" ? "-" : " "}${padNumber(built + 1, digits)}`,
        { hidden: hiddenAt(snapshot, route, position, built) },
      );
  };

  switch (scope.kind) {
    case "stop":
      slide(scope.route, scope.position, scope.stop, name);
      break;
    case "route": {
      const steps = routeSteps(snapshot, scope.route);
      const digits = Math.max(2, String(steps.length).length);
      steps.forEach((step, position) =>
        slide(
          scope.route,
          position,
          step.stop,
          `${name} ${padNumber(position + 1, digits)}`,
        ),
      );
      break;
    }
    case "selection": {
      const shown = selectionRegion(resolver, scope.elements);
      if (shown === null) break;
      const { elements } = scope;
      // One frame is what a slide of it shows; anything else is elements by themselves.
      const isFrame =
        elements.length === 1 && resolver.get(elements[0]!)?.type === FRAME_TYPE;
      region(shown.space, shown.rect, name, isFrame ? {} : { pickedOut: true });
      break;
    }
    case "canvas": {
      const shown = viewRegion(resolver, { kind: "overview", padding: OVERVIEW_PADDING });
      if (shown !== null) region(shown.space, shown.rect, name);
      break;
    }
  }
  return { pictures, skipped };
}

/** Draws one picture into a file: in one piece by the browser, or in bands encoded here. */
async function drawPicture(
  picture: PlannedPicture,
  format: Format,
  transparent: boolean,
  alpha: boolean,
  out: ExportOutput,
  context: ExportContext,
  progress: (fraction: number) => void,
): Promise<void> {
  const render = context.render!;
  const bands = context.renderBands!;
  const limits = context.limits!;
  const { width, height, request } = picture;
  if (format === "svg") {
    const text = await context.renderSvg!(request, { width, height, transparent });
    await out.write(new TextEncoder().encode(text));
    progress(1);
    return;
  }
  if (fitsInOnePiece(limits, picture)) {
    const bytes = await render(request, {
      width,
      height,
      ...(format === "png"
        ? { mediaType: "image/png", transparent }
        : { mediaType: "image/jpeg", quality: JPEG_QUALITY }),
    });
    await out.write(bytes);
    progress(1);
    return;
  }
  // Larger than one canvas: drawn in bands, encoded as they come.
  const writer =
    format === "png"
      ? new PngWriter(width, height, out, { alpha })
      : new JpegWriter(width, height, out, { quality: Math.round(JPEG_QUALITY * 100) });
  try {
    await bands(
      request,
      { width, height, transparent: format === "png" && transparent },
      async (band) => {
        await writer.add(band);
        progress((band.y + band.height) / height);
      },
    );
    await writer.finish();
  } catch (error) {
    writer.abort(error);
    throw error;
  }
}

function pictureExporter(format: Format): ExporterDefinition {
  const extension = format;
  const slidesOnly = (scope: ExportScopeKind) => scope === "stop" || scope === "route";
  return {
    name: format,
    label: label(`${format}.label`),
    description: label(`${format}.description`),
    quick: true,
    fileType: {
      label: label(`${format}.file-type`),
      mediaTypes: [
        format === "png"
          ? "image/png"
          : format === "svg"
            ? "image/svg+xml"
            : "image/jpeg",
      ],
      extensions:
        format === "png" ? ["png"] : format === "svg" ? ["svg"] : ["jpg", "jpeg"],
    },
    scopes: ["stop", "route", "selection", "canvas"],
    output: "files",
    options: [
      {
        key: "width",
        label: label("width"),
        quick: true,
        control: {
          kind: "number",
          min: MIN_WIDTH,
          max: MAX_WIDTH,
          step: 1,
          unit: label("unit.px"),
        },
        default: DEFAULT_WIDTH,
      },
      {
        key: "steps",
        label: label("steps"),
        quick: true,
        control: {
          kind: "select",
          options: [
            { value: STEPS_ALL, label: label("steps.all") },
            { value: STEPS_EACH, label: label("steps.each") },
          ],
        },
        default: STEPS_ALL,
        applies: slidesOnly,
      },
      ...(format === "png" || format === "svg"
        ? [
            {
              key: "transparent",
              label: label("transparent"),
              control: { kind: "toggle" as const },
              default: false,
            },
          ]
        : []),
    ],
    async write(input, output, context) {
      const limits = context.limits;
      if (
        context.render === undefined ||
        context.renderBands === undefined ||
        limits === undefined
      )
        throw new Error("The picture export needs the editor's renderer");
      if (output.file === undefined)
        throw new Error("The picture export needs a host that saves several files");
      if (format === "svg" && context.renderSvg === undefined)
        throw new Error("The SVG export needs a renderer that draws vectors");
      const name = input.name?.trim() || "export";
      const plan = planPictures(input, name, extension, limits.maxSide);
      const notices: Notice[] = [];
      if (plan.pictures.length === 0)
        return { notices: [{ message: label("notice.nothing") }] };
      if (plan.skipped > 0)
        notices.push({
          message: label("notice.skipped"),
          values: { count: plan.skipped },
        });
      const transparent = format !== "jpg" && input.options["transparent"] === true;
      const alpha = transparent || !backgroundIsOpaque(input.snapshot.settings);
      const count = plan.pictures.length;
      context.progress(undefined);
      for (const [index, picture] of plan.pictures.entries()) {
        throwIfCancelled(context.cancellation);
        await drawPicture(
          picture,
          format,
          transparent,
          alpha,
          output.file(picture.file),
          context,
          (fraction) => context.progress((index + fraction) / count),
        );
      }
      context.progress(1);
      return { notices };
    },
  };
}

export const exportImageViewExtension = defineViewExtension({
  id: EXPORT_IMAGE_EXTENSION,
  version: "0.3.0",
  api: EXTENSION_API_VERSION,
  messages: [exportImageMessages],
});

export const exportImageExtension: EditExtension = defineEditExtension({
  view: exportImageViewExtension,
  contributes: {
    exporters: [pictureExporter("png"), pictureExporter("jpg"), pictureExporter("svg")],
  },
});
