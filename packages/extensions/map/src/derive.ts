// SPDX-License-Identifier: GPL-3.0-or-later

// A map's own piece of the map data, made by the editor when its view or its
// shape changed (`ElementTypeEditing.derived`, docs/adr/0074-inserting-a-map.md).

import type { DataValue } from "@galatsa/core";
import {
  CancelledError,
  type Cancellation,
  type DerivedAsset,
} from "@galatsa/extension-api/editing";
import { CUT_MEDIA_TYPE, isMadeFor, type MapModel } from "./model.ts";
import { mapLabel } from "./view.ts";
import { betterDraft, ensureDraft, shelvedCut } from "./workshop.ts";

/** The languages a cut's names are kept in, beside the map's own. */
const CUT_LANGUAGES = ["nb", "nn", "en"] as const;

/** The languages of the names in the cut of a map in `language`. */
export function cutLanguages(language: string): string[] {
  return [...new Set<string>([...CUT_LANGUAGES, language])];
}

export function signalOf(cancellation: Cancellation): AbortSignal {
  const stop = new AbortController();
  if (cancellation.cancelled) stop.abort();
  else cancellation.onCancel(() => stop.abort());
  return stop.signal;
}

export const cutAsset: DerivedAsset<MapModel> = {
  key: "cut",
  wanted: ({ view }, { w, h }) =>
    w > 0 && h > 0 ? `${view.id} ${(h / w).toPrecision(6)}` : null,
  isCurrent: ({ cut, view }, box) => isMadeFor(cut, view, box),
  async make({ view, language }, { w, h }, { cancellation, services }) {
    const aspect = h / w;
    const drawAgain = (): void => services.overlays.invalidate();
    ensureDraft(view, aspect, { beside: true, drawAgain });
    const request = { view, aspect, languages: cutLanguages(language) };
    const signal = signalOf(cancellation);
    // Something finer to look at meanwhile; the map's own data does without it.
    if (await betterDraft(request, signal).catch(() => false)) drawAgain();
    if (cancellation.cancelled) throw new CancelledError();
    const { bytes, coarser } = await shelvedCut(request, signal).catch(
      (error: unknown) => {
        if (cancellation.cancelled) throw new CancelledError();
        throw error;
      },
    );
    if (coarser) services.notices.show(mapLabel("coarser"));
    return {
      content: new Blob([bytes], { type: CUT_MEDIA_TYPE }),
      info: { mediaType: CUT_MEDIA_TYPE },
      value: (asset): DataValue => ({ asset, for: view.id, aspect }),
    };
  },
};
