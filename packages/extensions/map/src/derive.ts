// SPDX-License-Identifier: GPL-3.0-or-later

// What the program makes for a map, by the editor when its view or its shape
// changed (`ElementTypeEditing.derived`): its own piece of the map data
// (docs/adr/0074-inserting-a-map.md), and its relief and height bands where
// those layers are on (docs/adr/0079-map-topography.md).

import type { AssetId } from "@galatsa/core";
import {
  CancelledError,
  type Cancellation,
  type DerivedAsset,
  type DerivedMade,
  type EditorServices,
} from "@galatsa/extension-api/editing";
import { coarserText, languageText, type Coarser } from "./coarser.ts";
import { isSmallArea, nameIn, type CutSource } from "./cut.ts";
import { wronglyShown } from "./disputes.ts";
import { layersOf } from "./draw.ts";
import type { CutRequest } from "./make/cut.ts";
import type { TerrainRequest } from "./make/relief.ts";
import type { MissingData } from "./make/source.ts";
import {
  CUT_MEDIA_TYPE,
  OWN_LANGUAGES,
  RELIEF_MEDIA_TYPE,
  isMadeFor,
  isOwnLanguage,
  type FetchedFrom,
  type MapModel,
  type MapView,
} from "./model.ts";
import { MORE_LANGUAGES } from "./languages.ts";
import { themeOf } from "./theme.ts";
import { cellWanted, detailLevel, isWorth } from "./tiles/level.ts";
import { mapLabel } from "./view.ts";
import { betterDraft, ensureDraft, mapMaker, shelvedCut } from "./workshop.ts";

/** The languages of the names in the cut of a map in `language`. */
export function cutLanguages(language: string): string[] {
  return [...new Set<string>([...OWN_LANGUAGES, language])];
}

/** The details a map is to be made of; null where it shows too much for them. */
const detailsOf = ({
  detailsFrom,
  view,
}: Pick<MapModel, "detailsFrom" | "view">): FetchedFrom | null =>
  isSmallArea(view) ? detailsFrom : null;

/** What is asked of the maker of maps for a map that shows `view`. */
export function cutRequest(
  { language, detailsFrom }: Pick<MapModel, "language" | "detailsFrom">,
  view: MapView,
  aspect: number,
): CutRequest & { readonly view: MapView } {
  const details = detailsOf({ detailsFrom, view });
  if (details === null) return { view, aspect, languages: cutLanguages(language) };
  return {
    view,
    aspect,
    // In every language there is: whoever gets the presentation cannot make it again in
    // another, without the tiles.
    languages: [...new Set([...cutLanguages(language), ...MORE_LANGUAGES])],
    details: details.service,
    fetching: details.id,
  };
}

/**
 * What a map's relief and height bands are made for beside its view: heights that were
 * fetched, and the land of its own details, whose shore is another. Undefined for the
 * program's own of both.
 */
export function terrainOf(
  model: Pick<MapModel, "heightsFrom" | "detailsFrom" | "view">,
): string | undefined {
  const details = detailsOf(model);
  const heights = model.heightsFrom?.id;
  return details === null ? heights : `${heights ?? ""}_${details.id}`;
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

/** The fetched details of which it has been said that there are disputed areas in view. */
const saidDisputed = new Set<string>();

/** Whether a map's cut has names in its language. */
const speaks = ({ cut, language }: MapModel): boolean =>
  isOwnLanguage(language) || cut?.language === language || cut?.level !== undefined;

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

/**
 * The map was given another view than the finer data was fetched for. Nothing is fetched
 * that the user has not asked for, so they are told, once for each view
 * (docs/adr/0088-finer-heights.md, docs/adr/0089-details-for-a-map.md).
 */
function sayNotFetched(
  { notices }: EditorServices,
  view: string,
  what: "heights.gone.notice" | "details.gone.notice" | "details.fewer.notice",
): void {
  if (saidCoarser.has(view)) return;
  saidCoarser.add(view);
  notices.show(mapLabel(what));
}

/** What is stored of something made for a view: the asset, what it is for, and whether it could be better. */
const madeFor =
  (view: string, aspect: number, coarser: MissingData | false) => (asset: AssetId) => ({
    asset,
    for: view,
    aspect,
    ...(coarser === false ? {} : { coarse: true }),
  });

export const cutAsset: DerivedAsset<MapModel> = {
  key: "cut",
  wanted(model, box) {
    const word = shown(model, box);
    const { language } = model;
    if (word === null) return null;
    const details = detailsOf(model);
    if (details !== null) return `${word} details ${details.id}`;
    return isOwnLanguage(language) ? word : `${word} ${language}`;
  },
  isCurrent: (model, box) =>
    isMadeFor(model.cut, model.view, box) &&
    model.cut.fetch === detailsOf(model)?.id &&
    speaks(model),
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

const makeCutAsset: Make = async (model, { w, h }, { cancellation, services }) => {
  const { cut, view, language } = model;
  const aspect = h / w;
  const details = detailsOf(model);
  // It is seen as it is meanwhile.
  const isThere = isMadeFor(cut, view, { w, h });
  // Only its names are to be had in another language.
  const isRenamed = isThere && cut.fetch === details?.id;
  const drawAgain = (): void => services.overlays.invalidate();
  if (!isThere) ensureDraft(view, aspect, { beside: true, drawAgain });
  const request = cutRequest(model, view, aspect);
  const signal = signalOf(cancellation);
  // Something finer to look at meanwhile; the map's own data does without it.
  if (!isThere && (await betterDraft(request, signal).catch(() => false))) drawAgain();
  if (cancellation.cancelled) throw new CancelledError();
  const {
    bytes,
    coarser,
    level,
    undrawn = { areas: [], hasCountries: true },
  } = await shelvedCut(request, signal).catch((error: unknown) => {
    if (cancellation.cancelled) throw new CancelledError();
    throw error;
  });
  if (coarser !== false && isRenamed && cut.coarse !== true) {
    // Not coarser lines for the sake of the names: tried again when there is a network.
    const { message, values } = languageText((key) => services.language.t(key), coarser);
    services.notices.show(message, values);
    throw new CancelledError();
  }
  if (coarser !== false) sayCoarser(services, view.id, "coarser", coarser);
  else if (details !== null && level === undefined)
    sayNotFetched(services, view.id, "details.gone.notice");
  else if (details !== null && level! < detailLevel(view))
    sayNotFetched(services, view.id, "details.fewer.notice");
  const { language: own, notices } = services;
  const disputed = wronglyShown(model, undrawn.areas, undrawn.hasCountries);
  // Once for each time it was fetched: the panel says it for as long as it is so.
  if (disputed.length > 0 && !saidDisputed.has(details!.id)) {
    saidDisputed.add(details!.id);
    const names = disputed.map((one) =>
      nameIn(one.names, request.languages, own.locale()),
    );
    const { hasCountries } = undrawn;
    notices.show(mapLabel(hasCountries ? "details.unlined" : "details.disputed.notice"), {
      areas: new Intl.ListFormat(own.locale()).format(names),
    });
  }
  return {
    content: new Blob([bytes], { type: CUT_MEDIA_TYPE }),
    info: { mediaType: CUT_MEDIA_TYPE },
    value: (asset) => ({
      ...madeFor(view.id, aspect, coarser)(asset),
      ...(isOwnLanguage(language) ? {} : { language }),
      ...(details === null ? {} : { fetch: details.id }),
      ...(level === undefined ? {} : { level }),
    }),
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
    request: TerrainRequest,
    signal: AbortSignal,
  ) => Promise<
    Pick<DerivedMade, "content" | "info"> & {
      readonly coarser: MissingData | false;
      readonly sources: readonly CutSource[];
      readonly cell?: number;
    }
  >,
): DerivedAsset<MapModel> {
  return {
    key,
    wanted(model, box) {
      const word = showsTerrain(model, key) ? shown(model, box) : null;
      const from = terrainOf(model);
      return word === null || from === undefined ? word : `${word} ${from}`;
    },
    isCurrent: ({ [key]: made, ...model }, box) =>
      isMadeFor(made, model.view, box) && made.fetch === terrainOf(model),
    async make(model, { w, h }, { cancellation, services }) {
      const { view, heightsFrom } = model;
      const details = detailsOf(model);
      const from = terrainOf(model);
      const aspect = h / w;
      // The map's lines first: they are what is looked for.
      await cutsOnTheirWay.get(view.id)?.catch(() => {});
      if (cancellation.cancelled) throw new CancelledError();
      const request: TerrainRequest = {
        view,
        aspect,
        ...(heightsFrom === null ? {} : { service: heightsFrom.service }),
        ...(details === null ? {} : { details: details.service }),
      };
      const { content, info, coarser, sources, cell } = await make(
        request,
        signalOf(cancellation),
      ).catch((error: unknown) => {
        if (cancellation.cancelled) throw new CancelledError();
        throw error;
      });
      if (coarser !== false) sayCoarser(services, view.id, "terrain.coarser", coarser);
      else if (
        heightsFrom !== null &&
        cell === undefined &&
        isWorth(cellWanted(view, aspect))
      )
        sayNotFetched(services, view.id, "heights.gone.notice");
      return {
        content,
        info,
        value: (asset) => ({
          ...madeFor(view.id, aspect, coarser)(asset),
          ...(sources.length === 0
            ? {}
            : { sources: sources.map((one) => ({ ...one })) }),
          ...(from === undefined ? {} : { fetch: from }),
          ...(cell === undefined ? {} : { cell }),
        }),
      };
    },
  };
}

export const reliefAsset = terrainAsset("relief", async (request, signal) => {
  const { bytes, width, height, ...found } = await mapMaker().relief(request, signal);
  return {
    ...found,
    content: new Blob([bytes], { type: RELIEF_MEDIA_TYPE }),
    info: { mediaType: RELIEF_MEDIA_TYPE, width, height },
  };
});

export const heightsAsset = terrainAsset("heights", async (request, signal) => {
  const { bytes, sources = [], ...found } = await mapMaker().bands(request, signal);
  return {
    ...found,
    content: new Blob([bytes], { type: CUT_MEDIA_TYPE }),
    info: { mediaType: CUT_MEDIA_TYPE },
    sources,
  };
});
