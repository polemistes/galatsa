// SPDX-License-Identifier: GPL-3.0-or-later

// A map's own piece of the map data, made by the editor when its view or its
// shape changed (`ElementTypeEditing.derived`, docs/adr/0074-inserting-a-map.md).

import type { DataValue } from "@galatsa/core";
import {
  CancelledError,
  type Cancellation,
  type DerivedAsset,
} from "@galatsa/extension-api/editing";
import {
  CUT_MEDIA_TYPE,
  OWN_LANGUAGES,
  isMadeFor,
  isOwnLanguage,
  type MapModel,
} from "./model.ts";
import { mapLabel } from "./view.ts";
import { betterDraft, ensureDraft, shelvedCut } from "./workshop.ts";

/** The languages of the names in the cut of a map in `language`. */
export function cutLanguages(language: string): string[] {
  return [...new Set<string>([...OWN_LANGUAGES, language])];
}

export function signalOf(cancellation: Cancellation): AbortSignal {
  const stop = new AbortController();
  if (cancellation.cancelled) stop.abort();
  else cancellation.onCancel(() => stop.abort());
  return stop.signal;
}

/** A language that is not in every cut, as the last word of what is wanted. */
const more = (language: string): string =>
  isOwnLanguage(language) ? "" : ` ${language}`;

/** Whether a map's cut has names in its language. */
const speaks = ({ cut, language }: MapModel): boolean =>
  isOwnLanguage(language) || cut?.language === language;

export const cutAsset: DerivedAsset<MapModel> = {
  key: "cut",
  wanted: ({ view, language }, { w, h }) =>
    w > 0 && h > 0 ? `${view.id} ${(h / w).toPrecision(6)}${more(language)}` : null,
  isCurrent: (model, box) => isMadeFor(model.cut, model.view, box) && speaks(model),
  async make({ cut, view, language }, { w, h }, { cancellation, services }) {
    const aspect = h / w;
    // Only its names are to be had in another language: it is seen as it is meanwhile.
    const isThere = isMadeFor(cut, view, { w, h });
    const drawAgain = (): void => services.overlays.invalidate();
    if (!isThere) ensureDraft(view, aspect, { beside: true, drawAgain });
    const request = { view, aspect, languages: cutLanguages(language) };
    const signal = signalOf(cancellation);
    // Something finer to look at meanwhile; the map's own data does without it.
    if (!isThere && (await betterDraft(request, signal).catch(() => false))) drawAgain();
    if (cancellation.cancelled) throw new CancelledError();
    const { bytes, coarser } = await shelvedCut(request, signal).catch(
      (error: unknown) => {
        if (cancellation.cancelled) throw new CancelledError();
        throw error;
      },
    );
    if (coarser && isThere) {
      // Not coarser lines for the sake of the names: tried again when there is a network.
      services.notices.show(mapLabel("language.offline"));
      throw new CancelledError();
    }
    if (coarser) services.notices.show(mapLabel("coarser"));
    return {
      content: new Blob([bytes], { type: CUT_MEDIA_TYPE }),
      info: { mediaType: CUT_MEDIA_TYPE },
      value: (asset): DataValue => ({
        asset,
        for: view.id,
        aspect,
        ...(isOwnLanguage(language) ? {} : { language }),
      }),
    };
  },
};
