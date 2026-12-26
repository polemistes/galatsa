// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Drafts of maps: coarse cuts in memory, by the view they show
// (docs/adr/0074-inserting-a-map.md). While the user chooses what a map
// shows, and until its data is made, the editing part puts one here for every
// view, and the drawing takes it where the map has nothing better. Never
// stored, and never there in a player.

import type { MapCut } from "./cut.ts";

/** A draft of a view. */
export interface Draft {
  readonly cut: MapCut;
  /**
   * The map only got more of the world at its sides: the data it has is drawn
   * over the draft, where it reaches. Else the draft is all there is to see,
   * since the coarse and the fine side by side would look like a patch.
   */
  readonly beside: boolean;
}

/** How many are kept: the views of the last moments, on a few maps. */
const KEPT = 8;

const drafts = new Map<string, Draft>();

/** The draft of a view, by its id. */
export function draftOf(view: string): Draft | undefined {
  return drafts.get(view);
}

/** Keeps a draft of a view until others have taken its place. */
export function keepDraft(view: string, draft: Draft): void {
  drafts.delete(view);
  drafts.set(view, draft);
  for (const oldest of drafts.keys()) {
    if (drafts.size <= KEPT) break;
    drafts.delete(oldest);
  }
}
