// SPDX-License-Identifier: GPL-3.0-or-later

// Where a PDF's pages go on the canvas, and the fragment they make
// (docs/adr/0054-import-svg-and-pdf.md): each page is a frame the size of
// the page with the page as an image filling it, the frames in rows, and a
// path through them in the pages' order.

import type { AssetId, AssetInfo, Rect } from "@galatsa/core";
import {
  buildFragment,
  type FragmentContainer,
  type FragmentRoute,
} from "@galatsa/extension-api/editing";
import { IMAGE_TYPE, imageView } from "@galatsa/extension-image";
import type { Fragment } from "@galatsa/core";

/** A page that was drawn: its size in PDF units, and the stored picture of it. */
export interface DrawnPage {
  /** The page's number in the file, from 1. */
  readonly number: number;
  /** The page's label in the file, if it has one ("iv", "A-3"). */
  readonly label?: string;
  /** The page's size as it is shown (turned pages turned), in PDF units. */
  readonly width: number;
  readonly height: number;
  readonly asset: AssetId;
  readonly info: AssetInfo;
}

/** The first page fills this part of the view across or down. */
export const PAGE_FIT = 0.8;
/** The space between pages, as a part of the widest page. */
export const PAGE_GAP = 0.1;
/** World units per PDF unit where there is no view. */
const NO_VIEW_SCALE = 1;

/** World units per PDF unit: the first page fitted to part of the view; the same for every page. */
export function pageScale(first: { width: number; height: number }, view?: Rect): number {
  if (view === undefined || !(view.w > 0) || !(view.h > 0)) return NO_VIEW_SCALE;
  if (!(first.width > 0) || !(first.height > 0)) return NO_VIEW_SCALE;
  return Math.min((view.w * PAGE_FIT) / first.width, (view.h * PAGE_FIT) / first.height);
}

/** The places of the pages, in rows of about the square root of their number, each centred in its cell. */
export function pagePlaces(
  pages: readonly { readonly width: number; readonly height: number }[],
  scale: number,
): Rect[] {
  if (pages.length === 0) return [];
  const columns = Math.ceil(Math.sqrt(pages.length));
  const sizes = pages.map((p) => ({ w: p.width * scale, h: p.height * scale }));
  const cell = Math.max(...sizes.map((s) => s.w));
  const gap = cell * PAGE_GAP;
  const places: Rect[] = [];
  let y = 0;
  for (let row = 0; row * columns < sizes.length; row++) {
    const inRow = sizes.slice(row * columns, (row + 1) * columns);
    const height = Math.max(...inRow.map((s) => s.h));
    inRow.forEach((s, i) => {
      places.push({
        x: i * (cell + gap) + (cell - s.w) / 2,
        y: y + (height - s.h) / 2,
        w: s.w,
        h: s.h,
      });
    });
    y += height + gap;
  }
  return places;
}

/** The fragment of the drawn pages: frames with their page, and a path named `name` through them. */
export function pagesFragment(
  pages: readonly DrawnPage[],
  name: string,
  view?: Rect,
): Fragment {
  if (pages.length === 0) return buildFragment([]);
  const scale = pageScale(pages[0]!, view);
  const places = pagePlaces(pages, scale);
  const frames: FragmentContainer[] = pages.map((page, i) => {
    const at = places[i]!;
    return {
      container: "frame",
      x: at.x,
      y: at.y,
      w: at.w,
      h: at.h,
      name: page.label ?? String(page.number),
      key: `page-${page.number}`,
      children: [
        {
          type: IMAGE_TYPE,
          view: imageView,
          x: 0,
          y: 0,
          w: at.w,
          h: at.h,
          name: page.info.name ?? "",
          data: { asset: page.asset, crop: null, opacity: 1 },
        },
      ],
    };
  });
  const route: FragmentRoute = {
    name,
    stops: pages.map((page) => ({ element: `page-${page.number}` })),
  };
  const assets: { [id: AssetId]: AssetInfo } = {};
  for (const page of pages) assets[page.asset] = page.info;
  return buildFragment(frames, assets, [route]);
}

/** A file's name without its extension: the path's name. */
export function baseName(fileName: string): string {
  const name = fileName.replace(/^.*[\\/]/, "");
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}
