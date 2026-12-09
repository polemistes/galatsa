// SPDX-License-Identifier: GPL-3.0-or-later

// The reading half of "Convert to shapes" (docs/adr/0054), loaded when an
// image is first converted: the SVG file is read into a drawing, the images
// it holds are stored, and what could not be kept is gathered in notices.
// The command that puts the drawing in the document (index.ts) runs after.

import type { AssetId, AssetInfo } from "@galatsa/core";
import {
  throwIfCancelled,
  type ImportContext,
  type ImportWorkResult,
  type Notice,
} from "@galatsa/extension-api/editing";
import { svgLabel } from "./labels.ts";
import { MAX_ELEMENTS, type Drawing, type DrawingItem } from "./model.ts";
import { placeDrawing, type ImagePlace } from "./place.ts";
import { EMBEDDED, readSvg } from "./read.ts";

/** The image being converted, as it was when the conversion began. */
export interface ConvertTarget {
  readonly id: string;
  readonly asset: AssetId;
  readonly name: string;
  /** The natural size of the image (its file's description). */
  readonly width: number;
  readonly height: number;
  readonly place: ImagePlace;
  /** Whether the image has adjustments or a mask the shapes cannot keep. */
  readonly hasLook: boolean;
}

function baseName(name: string): string {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name) || "image";
}

/** Replaces the placeholders of embedded images by their asset ids. */
function withAssets(
  items: readonly DrawingItem[],
  ids: readonly AssetId[],
): DrawingItem[] {
  return items.map((item) => {
    if (item.kind === "group")
      return { ...item, children: withAssets(item.children, ids) };
    if (item.kind === "image" && item.asset.startsWith(EMBEDDED))
      return { ...item, asset: ids[Number(item.asset.slice(EMBEDDED.length))]! };
    return item;
  });
}

/** Reads the image's SVG into a drawing for the replace command `command`. */
export async function convertSvg(
  target: ConvertTarget,
  context: ImportContext,
  command: string,
): Promise<ImportWorkResult> {
  const name = target.name;
  const fail = (
    key: Parameters<typeof svgLabel>[0],
    values: Notice["values"] = { name },
  ) => ({
    command: null,
    notices: [{ message: svgLabel(key), values }],
  });
  context.progress(undefined);
  const content = await context.assets.get(target.asset);
  throwIfCancelled(context.cancellation);
  if (content === undefined) return fail("notice.missing");
  const bytes = new Uint8Array(await content.arrayBuffer());
  const text = new TextDecoder("utf-8").decode(bytes);
  const read = readSvg(text, { width: target.width, height: target.height });
  throwIfCancelled(context.cancellation);
  if (read.items === null) return fail("notice.not-svg");
  if (!read.withinLimit) return fail("notice.too-many", { name, limit: MAX_ELEMENTS });
  const notices: Notice[] = read.notices.map((n) => ({
    message: svgLabel(n.key),
    ...(n.values !== undefined ? { values: n.values } : {}),
  }));
  // The images in the file, stored.
  const ids: AssetId[] = [];
  const assets: Record<AssetId, AssetInfo> = {};
  const base = baseName(name);
  for (const [i, image] of read.images.entries()) {
    context.progress(read.images.length > 0 ? i / read.images.length : undefined);
    const extension = image.mediaType.slice("image/".length).replace("jpeg", "jpg");
    const { id, info } = await context.assets.put(
      new Blob([image.bytes as Uint8Array<ArrayBuffer>]),
      {
        mediaType: image.mediaType,
        name: `${base}-${i + 1}.${extension}`,
        width: image.width,
        height: image.height,
      },
    );
    throwIfCancelled(context.cancellation);
    ids.push(id);
    assets[id] = info;
  }
  const drawing: Drawing = { items: withAssets(read.items, ids), assets };
  const placed = placeDrawing(drawing, target.place, name);
  if (placed === null) return fail("notice.nothing");
  for (const key of placed.notices) notices.push({ message: svgLabel(key) });
  if (target.hasLook) notices.push({ message: svgLabel("notice.image-look") });
  context.progress(1);
  return { command, args: { id: target.id, asset: target.asset, drawing }, notices };
}
