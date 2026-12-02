// SPDX-License-Identifier: GPL-3.0-or-later

// The presentation's image files (docs/adr/XXXX-file-size.md): what takes
// room in the file, per file its size and how many elements show it, and
// "Tidy up" (D2): deleted content and the files nothing uses any more are
// removed for good (`tidyUp`, docs/adr/0001 section 5.8). It cannot be
// undone, so the dialog asks first, and the undo history is cleared after it
// (an undo step could otherwise point at what was removed).

import { ASSET_ID_PATTERN, type AssetId } from "@galatsa/core";
import { roots, tidyUp, type TidySummary } from "@galatsa/core/ydoc";
import type { Editor } from "./editor.ts";

/** The dialog, opened through the panel service. */
export const ASSETS_DIALOG = "editor.shell/assets-panel";

/** One file of the presentation. */
export interface AssetRow {
  readonly id: AssetId;
  readonly name: string;
  readonly mediaType: string;
  readonly byteLength: number;
  readonly width: number | null;
  readonly height: number | null;
  /** How many elements the user sees show it. */
  readonly used: number;
}

/** Asset ids in a value, at any depth (an element's data). */
function idsIn(value: unknown, out: Map<string, number>): void {
  if (typeof value === "string") {
    if (ASSET_ID_PATTERN.test(value)) out.set(value, (out.get(value) ?? 0) + 1);
  } else if (Array.isArray(value)) for (const v of value) idsIn(v, out);
  else if (value !== null && typeof value === "object")
    for (const v of Object.values(value)) idsIn(v, out);
}

/** The presentation's files, largest first. */
export function assetRows(editor: Pick<Editor, "doc" | "live" | "scene">): AssetRow[] {
  const used = new Map<string, number>();
  for (const id of editor.live.ids()) {
    if (editor.live.isGone(id)) continue;
    const element = editor.scene.element(id);
    if (element !== undefined) idsIn(element.data, used);
  }
  const rows: AssetRow[] = [];
  for (const [id, raw] of roots(editor.doc).assets.entries()) {
    if (!ASSET_ID_PATTERN.test(id)) continue;
    // Descriptions are plain JSON in the document (core's addAsset).
    const info = (raw !== null && typeof raw === "object" ? raw : {}) as Record<
      string,
      unknown
    >;
    const get = (key: string): unknown => info[key];
    const number = (key: string): number | null => {
      const v = get(key);
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    };
    const name = get("name");
    const mediaType = get("mediaType");
    rows.push({
      id: id as AssetId,
      name: typeof name === "string" ? name : "",
      mediaType: typeof mediaType === "string" ? mediaType : "",
      byteLength: number("byteLength") ?? 0,
      width: number("width"),
      height: number("height"),
      used: used.get(id) ?? 0,
    });
  }
  return rows.sort((a, b) => b.byteLength - a.byteLength || a.id.localeCompare(b.id));
}

/**
 * Removes deleted content and the files nothing refers to, for good, and
 * clears the undo history. Returns what was removed.
 */
export function tidyAssets(editor: Pick<Editor, "doc" | "undo">): TidySummary {
  const summary = tidyUp(editor.doc);
  editor.undo.clear();
  return summary;
}
