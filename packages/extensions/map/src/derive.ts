// SPDX-License-Identifier: GPL-3.0-or-later

// What the program makes for a map, by the editor when its view or its shape
// changed (`ElementTypeEditing.derived`): its own piece of the map data
// (docs/adr/0074-inserting-a-map.md), and its relief and height bands where
// those layers are on (docs/adr/0079-map-topography.md).

import type { AssetId, DataValue } from "@galatsa/core";
import {
  CancelledError,
  type Cancellation,
  type DerivedAsset,
  type DerivedMade,
  type EditorServices,
} from "@galatsa/extension-api/editing";
import { coarserText, type Coarser } from "./coarser.ts";
import { layersOf } from "./draw.ts";
import type { MissingData } from "./make/source.ts";
import { CUT_MEDIA_TYPE, RELIEF_MEDIA_TYPE, isMadeFor, type MapModel } from "./model.ts";
import { themeOf } from "./theme.ts";
import { betterDraft, ensureDraft, mapMaker, shelvedCut } from "./workshop.ts";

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

/** A view and the shape of its box, in a word. */
function shown({ view }: MapModel, { w, h }: { readonly w: number; readonly h: number }) {
  return w > 0 && h > 0 ? `${view.id} ${(h / w).toPrecision(6)}` : null;
}

/** The cuts being made, by their view: what else a map needs waits its turn behind them. */
const cutsOnTheirWay = new Map<string, Promise<unknown>>();
/** The views the user has been told are coarser than they should be. */
const saidCoarser = new Set<string>();

function sayCoarser(
  { notices, language }: EditorServices,
  view: string,
  what: Coarser,
  why: MissingData,
): void {
  if (saidCoarser.has(view)) return;
  saidCoarser.add(view);
  const { message, values } = coarserText((key) => language.t(key), what, why);
  notices.show(message, values);
}

/** What is stored of something made for a view: the asset, what it is for, and whether it could be better. */
const madeFor =
  (view: string, aspect: number, coarser: MissingData | false) =>
  (asset: AssetId): DataValue => ({
    asset,
    for: view,
    aspect,
    ...(coarser === false ? {} : { coarse: true }),
  });

export const cutAsset: DerivedAsset<MapModel> = {
  key: "cut",
  wanted: shown,
  isCurrent: ({ cut, view }, box) => isMadeFor(cut, view, box),
  make(model, box, work) {
    const { id } = model.view;
    const made = makeCutAsset(model, box, work);
    cutsOnTheirWay.set(id, made);
    const done = (): void => {
      if (cutsOnTheirWay.get(id) === made) cutsOnTheirWay.delete(id);
    };
    made.then(done, done);
    return made;
  },
};

type Make = DerivedAsset<MapModel>["make"];

const makeCutAsset: Make = async (
  { view, language },
  { w, h },
  { cancellation, services },
) => {
  const aspect = h / w;
  const drawAgain = (): void => services.overlays.invalidate();
  ensureDraft(view, aspect, { beside: true, drawAgain });
  const request = { view, aspect, languages: cutLanguages(language) };
  const signal = signalOf(cancellation);
  // Something finer to look at meanwhile; the map's own data does without it.
  if (await betterDraft(request, signal).catch(() => false)) drawAgain();
  if (cancellation.cancelled) throw new CancelledError();
  const { bytes, coarser } = await shelvedCut(request, signal).catch((error: unknown) => {
    if (cancellation.cancelled) throw new CancelledError();
    throw error;
  });
  if (coarser !== false) sayCoarser(services, view.id, "coarser", coarser);
  return {
    content: new Blob([bytes], { type: CUT_MEDIA_TYPE }),
    info: { mediaType: CUT_MEDIA_TYPE },
    value: madeFor(view.id, aspect, coarser),
  };
};

// ---------------------------------------------------------------------------
// Relief and height bands
// ---------------------------------------------------------------------------

/** The layers that are made for a map only while they are shown. */
export const TERRAIN = ["relief", "heights"] as const;

/** Whether a map shows its relief, or its height bands. */
export function showsTerrain(
  model: Pick<MapModel, "theme" | "layers">,
  layer: (typeof TERRAIN)[number],
): boolean {
  return layersOf(model, themeOf(model.theme))[layer].on;
}

function terrainAsset(
  key: (typeof TERRAIN)[number],
  make: (
    view: MapModel["view"],
    aspect: number,
    signal: AbortSignal,
  ) => Promise<
    Pick<DerivedMade, "content" | "info"> & { readonly coarser: MissingData | false }
  >,
): DerivedAsset<MapModel> {
  return {
    key,
    wanted: (model, box) => (showsTerrain(model, key) ? shown(model, box) : null),
    isCurrent: (model, box) => isMadeFor(model[key], model.view, box),
    async make({ view }, { w, h }, { cancellation, services }) {
      const aspect = h / w;
      // The map's lines first: they are what is looked for.
      await cutsOnTheirWay.get(view.id)?.catch(() => {});
      if (cancellation.cancelled) throw new CancelledError();
      const { content, info, coarser } = await make(
        view,
        aspect,
        signalOf(cancellation),
      ).catch((error: unknown) => {
        if (cancellation.cancelled) throw new CancelledError();
        throw error;
      });
      if (coarser !== false) sayCoarser(services, view.id, "terrain.coarser", coarser);
      return {
        content,
        info,
        value: madeFor(view.id, aspect, coarser),
      };
    },
  };
}

export const reliefAsset = terrainAsset("relief", async (view, aspect, signal) => {
  const { bytes, width, height, coarser } = await mapMaker().relief(
    { view, aspect },
    signal,
  );
  return {
    content: new Blob([bytes], { type: RELIEF_MEDIA_TYPE }),
    info: { mediaType: RELIEF_MEDIA_TYPE, width, height },
    coarser,
  };
});

export const heightsAsset = terrainAsset("heights", async (view, aspect, signal) => {
  const { bytes, coarser } = await mapMaker().bands({ view, aspect }, signal);
  return {
    content: new Blob([bytes], { type: CUT_MEDIA_TYPE }),
    info: { mediaType: CUT_MEDIA_TYPE },
    coarser,
  };
});
