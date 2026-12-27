// SPDX-License-Identifier: GPL-3.0-or-later

// Reusables and taking from another presentation (docs/adr/0044-library-part-2.md):
// elements and frames kept in the library to be put into any presentation
// (dragged from their panel or inserted), and frames and elements copied
// from another stored presentation without opening it. Both go in as a
// paste does: as the clipboard's fragment, through the paste command, so
// they are one undo step and their images are brought into this
// presentation's store (from the reusable or the other presentation), once.

import {
  FRAME_TYPE,
  Resolver,
  copyFragment,
  elementBox,
  lookupFromRecord,
  type AssetId,
  type DocumentSnapshot,
  type ElementId,
  type Fragment,
  type Rect,
} from "@galatsa/core";
import type { Editor } from "./editor.ts";
import { encodeFragment, readClipboardText } from "./clipboard.ts";
import { BASICS } from "@galatsa/extension-basics";

/** The reusables' panel, opened through the panel service. */
export const REUSABLES_PANEL = "editor.shell/reusables";
/** The dialog that takes frames and elements from another presentation. */
export const TAKE_FROM_DIALOG = "editor.shell/take-from";

/** The size of a reusable's picture (Claude's choice: the panel shows it at half). */
export const REUSABLE_PICTURE = { width: 240, height: 160 } as const;

/** The selection as a fragment, as copy makes it; null when nothing can be copied. */
export function selectionFragment(editor: Editor): Fragment | null {
  const ids = editor.selection;
  if (ids.length === 0) return null;
  const outcome = editor.run(BASICS.copy, { ids: [...ids] });
  if (!outcome.ok) return null;
  const fragment = outcome.value as Fragment;
  return fragment.roots.length > 0 ? fragment : null;
}

/** A small picture of the selection, as a JPEG; null if it cannot be drawn. */
export async function selectionPicture(editor: Editor): Promise<Uint8Array | null> {
  let box: Rect | null = null;
  for (const id of editor.selection) {
    const b = elementBox(editor.live, id);
    if (b === null) continue;
    box =
      box === null
        ? b
        : {
            x: Math.min(box.x, b.x),
            y: Math.min(box.y, b.y),
            w: Math.max(box.x + box.w, b.x + b.w) - Math.min(box.x, b.x),
            h: Math.max(box.y + box.h, b.y + b.h) - Math.min(box.y, b.y),
          };
  }
  if (box === null) return null;
  const air = Math.max(box.w, box.h, 1) * 0.06;
  const [first] = editor.selection;
  const isOneFrame =
    editor.selection.length === 1 && editor.live.get(first!)?.type === FRAME_TYPE;
  try {
    const bytes = await editor.renderer.renderRegion(
      {
        space: null,
        rect: { x: box.x - air, y: box.y - air, w: box.w + 2 * air, h: box.h + 2 * air },
        // The elements by themselves: what keeps its size on the screen is as large as
        // it gets, but for what is in the one frame that is kept.
        pickedOut: !isOneFrame,
      },
      { ...REUSABLE_PICTURE, mediaType: "image/jpeg" },
    );
    return bytes.length > 0 ? bytes : null;
  } catch {
    return null;
  }
}

/** The text the clipboard would carry for a fragment, for a drag. */
export function fragmentText(fragment: unknown): string {
  return encodeFragment(fragment as Fragment);
}

/**
 * Puts a fragment into the presentation as a paste does: at `at` (a point on
 * the canvas, in pixels from its corner), or where a paste would go.
 */
export function insertFragment(
  editor: Editor,
  fragment: unknown,
  at?: { x: number; y: number },
): boolean {
  return editor.clipboardPaste(readClipboardText(fragmentText(fragment)), at);
}

/** The assets a fragment's elements use. */
export function fragmentAssets(fragment: Fragment): AssetId[] {
  return Object.keys(fragment.assets) as AssetId[];
}

/** One frame or element at the top of another presentation, to choose from. */
export interface TopItem {
  readonly id: ElementId;
  readonly name: string;
  readonly type: string;
  readonly frame: boolean;
}

/** What is at the top of a presentation (what the user sees there, back to front). */
export function topItems(snapshot: DocumentSnapshot): TopItem[] {
  const r = new Resolver(lookupFromRecord(snapshot.elements));
  return r.logicalChildren(null).map((id) => {
    const element = snapshot.elements[id]!;
    return {
      id,
      name: element.name,
      type: element.type,
      frame: element.type === FRAME_TYPE,
    };
  });
}

/** The chosen frames and elements of another presentation, with everything in them. */
export function fragmentFrom(
  snapshot: DocumentSnapshot,
  ids: readonly ElementId[],
): Fragment {
  return copyFragment(snapshot, ids);
}
