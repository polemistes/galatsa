// SPDX-License-Identifier: GPL-3.0-or-later

// The PDF export (docs/adr/0038-pdf-export.md): a path as pages, in the
// presentation's screen format. First an overview with the path drawn and
// numbered, each number a link to its slide; then one page per slide (or
// per step of a slide shown one at a time, where chosen), each with a small
// map of where it is; pages between slides far apart (a rule that can be
// turned off); the notes under the picture, where chosen. The pages are
// pictures at the chosen quality (docs/adr/0037-file-size.md levels), with
// an invisible text layer to search and copy. The PDF writer is our own
// (pdf.ts): no library is loaded.

import {
  EXTENSION_API_VERSION,
  defineViewExtension,
  messageKey,
} from "@galatsa/extension-api";
import {
  IMAGE_QUALITY_LEVELS,
  defineEditExtension,
  throwIfCancelled,
  type EditExtension,
  type ExporterDefinition,
  type ExportOptionValues,
  type ImageQuality,
  type Notice,
} from "@galatsa/extension-api/editing";
import type { DocumentSnapshot, RouteId } from "@galatsa/core";
import type { BundleKey } from "@galatsa/i18n";
import { hereMap, overviewDrawing, plainText, textLayer } from "./layer.ts";
import { exportPdfMessages } from "./messages/index.ts";
import { buildPdf, type PdfPage, type TextRun } from "./pdf.ts";
import { planPages } from "./plan.ts";

export { buildPdf, type PdfPage, type TextRun } from "./pdf.ts";
export { farApart, planPages, DEEP_ZOOM, FAR_APART, type PagePlan } from "./plan.ts";
export { plainText, textLayer } from "./layer.ts";
export { exportPdfMessages };

export const EXPORT_PDF_EXTENSION = "galatsa.export-pdf";

function label(key: BundleKey<typeof exportPdfMessages>) {
  return messageKey(exportPdfMessages, key);
}

/** The page's width in points (a screen of 960 by 540 points at 16:9). */
export const PAGE_WIDTH = 960;

/** The pictures' width in pixels and their JPEG quality, by level. */
export const PICTURE: Readonly<Record<ImageQuality, { width: number; quality: number }>> =
  {
    // Full: a 4K screen's width, at the canvas encoders' default quality.
    full: { width: 3840, quality: 0.92 },
    optimized: {
      width: IMAGE_QUALITY_LEVELS.optimized.longSide,
      quality: IMAGE_QUALITY_LEVELS.optimized.quality,
    },
    small: {
      width: IMAGE_QUALITY_LEVELS.small.longSide,
      quality: IMAGE_QUALITY_LEVELS.small.quality,
    },
  };

/** The notes' band under the picture, as a part of the picture's height. */
const NOTES_BAND = 0.35;

export function chosenQuality(options: ExportOptionValues): ImageQuality {
  const value = options["images"];
  return value === "full" || value === "small" ? value : "optimized";
}

const on = (options: ExportOptionValues, key: string, fallback: boolean): boolean =>
  typeof options[key] === "boolean" ? (options[key] as boolean) : fallback;

/** The presentation's screen format, width over height (16:9 unless set). */
export function aspectOf(snapshot: DocumentSnapshot): number {
  const format = (snapshot.settings as Record<string, unknown>)[
    "galatsa.routes.screenFormat"
  ];
  if (typeof format === "string") {
    const m = /^(\d+):(\d+)$/.exec(format);
    if (m !== null && Number(m[2]) > 0) return Number(m[1]) / Number(m[2]);
  }
  return 16 / 9;
}

/** A JPEG's size from its frame header (SOF0 to SOF2). */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } {
  for (let at = 2; at + 9 < bytes.length;) {
    if (bytes[at] !== 0xff) break;
    const marker = bytes[at + 1]!;
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
    if (marker >= 0xc0 && marker <= 0xc2)
      return {
        height: (bytes[at + 5]! << 8) | bytes[at + 6]!,
        width: (bytes[at + 7]! << 8) | bytes[at + 8]!,
      };
    at += 2 + length;
  }
  throw new Error("Not a JPEG the PDF can carry");
}

/** The picture with the notes written under it, as one JPEG (the browser's canvas). */
async function withNotes(
  jpeg: Uint8Array,
  notes: string,
  quality: number,
): Promise<{
  jpeg: Uint8Array;
  lines: { text: string; y: number; size: number; width: number }[];
  band: number;
}> {
  const bitmap = await createImageBitmap(
    new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }),
  );
  // Read before close(): a closed bitmap's size is 0.
  const { width, height } = bitmap;
  const band = Math.round(height * NOTES_BAND);
  const canvas = new OffscreenCanvas(width, height + band);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const size = Math.round(width / 60);
  const margin = size * 1.5;
  ctx.fillStyle = "#1e293b";
  ctx.font = `${size}px "Noto Sans", sans-serif`;
  ctx.textBaseline = "alphabetic";
  const lines: { text: string; y: number; size: number; width: number }[] = [];
  let y = height + margin + size;
  for (const paragraph of notes.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const next = line === "" ? word : `${line} ${word}`;
      if (ctx.measureText(next).width > canvas.width - 2 * margin && line !== "") {
        lines.push({ text: line, y, size, width: ctx.measureText(line).width });
        y += size * 1.35;
        line = word;
      } else line = next;
    }
    lines.push({ text: line, y, size, width: ctx.measureText(line).width });
    y += size * 1.35;
  }
  for (const l of lines)
    if (l.y < canvas.height - size / 2) ctx.fillText(l.text, margin, l.y);
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), lines, band };
}

export const pdfExporter: ExporterDefinition = {
  name: "pdf",
  label: label("pdf"),
  description: label("pdf.description"),
  quick: true,
  fileType: {
    label: label("file-type"),
    mediaTypes: ["application/pdf"],
    extensions: ["pdf"],
  },
  scopes: ["route"],
  options: [
    {
      key: "images",
      label: label("images"),
      quick: true,
      control: {
        kind: "select",
        options: [
          { value: "full", label: label("images.full") },
          { value: "optimized", label: label("images.optimized") },
          { value: "small", label: label("images.small") },
        ],
      },
      default: "optimized",
    },
    {
      key: "overview",
      label: label("overview"),
      quick: true,
      control: { kind: "toggle" },
      default: true,
    },
    {
      key: "map",
      label: label("map"),
      quick: true,
      control: { kind: "toggle" },
      default: true,
    },
    {
      key: "between",
      label: label("between"),
      quick: true,
      control: { kind: "toggle" },
      default: true,
    },
    {
      key: "notes",
      label: label("notes"),
      quick: true,
      control: { kind: "toggle" },
      default: false,
    },
    {
      key: "steps",
      label: label("steps"),
      quick: true,
      control: {
        kind: "select",
        options: [
          { value: "all", label: label("steps.all") },
          { value: "each", label: label("steps.each") },
        ],
      },
      default: "all",
    },
  ],
  sizeBeforeSave: true,
  async write(input, output, context) {
    if (input.scope.kind !== "route")
      return { notices: [{ message: label("notice.nothing") }] };
    const render = context.render;
    if (render === undefined) throw new Error("The PDF export needs the host's renderer");
    const { snapshot, options } = input;
    const aspect = aspectOf(snapshot);
    const level = PICTURE[chosenQuality(options)];
    const notesOn = on(options, "notes", false);
    const mapOn = on(options, "map", true);
    const plan = planPages(snapshot, input.scope.route as RouteId, aspect, {
      overview: on(options, "overview", true),
      between: on(options, "between", true),
      eachStep: options["steps"] === "each",
    });
    if (plan.pages.length === 0)
      return { notices: [{ message: label("notice.nothing") }] };
    const pixelsHigh = Math.round(level.width / aspect);
    const height = PAGE_WIDTH / aspect;
    const pages: PdfPage[] = [];
    for (let i = 0; i < plan.pages.length; i++) {
      throwIfCancelled(context.cancellation);
      context.progress(i / plan.pages.length);
      const planned = plan.pages[i]!;
      let jpeg = await render(planned.request, {
        width: level.width,
        height: pixelsHigh,
        mediaType: "image/jpeg",
        quality: level.quality,
      });
      const stop = planned.stop === undefined ? undefined : snapshot.stops[planned.stop];
      const notes =
        notesOn && planned.kind === "slide" ? plainText(stop?.notes).trim() : "";
      let pageHeight = height;
      let notesRuns: TextRun[] = [];
      if (notes !== "") {
        const made = await withNotes(jpeg, notes, level.quality);
        jpeg = made.jpeg;
        pageHeight = height * (1 + NOTES_BAND);
        const s = PAGE_WIDTH / level.width;
        notesRuns = made.lines
          .filter((l) => l.text.trim() !== "")
          .map((l) => ({
            text: l.text,
            x: l.size * 1.5 * s,
            y: pageHeight - l.y * s,
            size: l.size * s,
            width: l.width * s,
          }));
      }
      const size = jpegSize(jpeg);
      const frame = { rect: planned.request.rect, width: PAGE_WIDTH, height: pageHeight };
      const text: TextRun[] = [
        ...textLayer(snapshot, planned.request, frame),
        ...notesRuns,
      ];
      let drawing = "";
      const links = [];
      if (planned.kind === "overview" && plan.canvas !== null) {
        const over = overviewDrawing(plan.slides, plan.canvas, frame);
        drawing += over.drawing;
        links.push(...over.links);
        text.push(...over.text);
      } else if (mapOn && plan.canvas !== null && plan.slides.length > 0)
        drawing += hereMap(plan.slides, plan.canvas, planned.root, {
          width: PAGE_WIDTH,
          height: pageHeight,
          bottom: pageHeight - height,
        });
      pages.push({
        width: PAGE_WIDTH,
        height: pageHeight,
        jpeg,
        jpegWidth: size.width,
        jpegHeight: size.height,
        drawing,
        text,
        links,
      });
    }
    throwIfCancelled(context.cancellation);
    await output.write(buildPdf(pages, { title: snapshot.title }));
    context.progress(1);
    const notices: Notice[] = [];
    if (plan.skipped > 0)
      notices.push({ message: label("notice.skipped"), values: { count: plan.skipped } });
    return { notices };
  },
};

export const exportPdfViewExtension = defineViewExtension({
  id: EXPORT_PDF_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [exportPdfMessages],
});

export const exportPdfExtension: EditExtension = defineEditExtension({
  view: exportPdfViewExtension,
  contributes: { exporters: [pdfExporter] },
});
