// SPDX-License-Identifier: GPL-3.0-or-later

// For tests of maps in the whole program in Node (apps/web): a maker of maps
// without a worker, from a small world drawn by hand, and the state of the tool
// that chooses a view. Not part of the program.

import { PlaceSearch } from "./view-panel.ts";
import { chooserOf } from "./chooser.ts";
import { showsTerrain } from "./derive.ts";
import type { MadeCut } from "./make/client.ts";
import { makeArea } from "./make/area.ts";
import { makeBands } from "./make/bands.ts";
import { makeCut } from "./make/cut.ts";
import { makeLines, netOnMap } from "./make/lines.ts";
import { projectionOf } from "./make/project.ts";
import type { DetailsPlan, UndrawnAreas } from "./make/fetched-details.ts";
import type { HeightPlan } from "./make/fetched-heights.ts";
import { makeRelief, type TerrainRequest } from "./make/relief.ts";
import type { FoundPlace } from "./make/search.ts";
import type { MissingData } from "./make/source.ts";
import type { MapView } from "./model.ts";
import type { FetchFailure } from "./make/worker.ts";
import { detailLevel } from "./tiles/level.ts";
import { MAPTERHORN, OPENFREEMAP } from "./tiles/service.ts";
import { forgetLines } from "./lines-on-map.ts";
import { TEST_AREAS, TEST_LINES, TEST_SOURCE, testHeights } from "./test-world.ts";
import { equip, pageKit, type Maker } from "./workshop.ts";

export { MapFile } from "./files/file.ts";
export { fileChooserOf, type FileChooser } from "./files/choice.ts";
export { openWith as openFilesWith } from "./files/client.ts";
export { chooserOf, pageKit, PlaceSearch, showsTerrain };
export {
  detailsState,
  heightsState,
  type DetailsState,
  type HeightsState,
} from "./finer.ts";
export { MapPanelActions, layerValue, noteAbout, panelState } from "./map-panel.ts";
export { following } from "./following.ts";
export { namesPanelState } from "./names-panel.ts";
export { PlaceFinder } from "./place-search.ts";
export { nextSymbol, ownSymbols, setNextSymbol } from "./symbol-choice.ts";
export type { FoundPlace };

/** A maker the tests hold back, and look into. */
export interface TestMaker extends Maker {
  /** How many cuts it was asked for. */
  asked: number;
  /** How many reliefs. */
  reliefs: number;
  /** While true it answers nothing, as a worker that hangs. */
  isHung: boolean;
  /** Why the fine data is not to be had; false: it is. */
  missing: MissingData | false;
  /** The name of the data set, instead of the test world's. */
  data: string | undefined;
  /** What finer heights and details for a map would be. */
  plan: { heights: HeightPlan; details: DetailsPlan };
  /** Why they do not come, when they are fetched. */
  failure: FetchFailure | null;
  /** The views there are fetched heights for, and details, by their ids. */
  readonly fetchedFor: { readonly heights: Set<string>; readonly details: Set<string> };
  /** The level the details are of; default what the view asks for. */
  detailLevel: number | undefined;
  /** The disputed areas in view that a map with details has no fine lines for. */
  undrawn: UndrawnAreas;
  /** What a search finds, after `searchTakes` turns of the event loop. */
  places: readonly FoundPlace[];
  searchTakes: number;
}

/** Reads a file in Node. Its module by a name that is not written out: the web app's types have no Node. */
async function fromDisk(file: URL): Promise<Uint8Array> {
  const module = "node:fs/promises";
  const { readFile } = (await import(/* @vite-ignore */ module)) as {
    readFile(file: URL): Promise<Uint8Array>;
  };
  return new Uint8Array(await readFile(file));
}

/** What a worker that hangs gives: nothing, until it is stopped. */
function never(signal?: AbortSignal): Promise<never> {
  return new Promise((_, reject) =>
    signal?.addEventListener("abort", () => reject(new Error("Stopped"))),
  );
}

/** Few heights, so that a relief takes no time. */
const HEIGHTS = testHeights(1 / 6);

/** What the fetched heights are like: they are the same heights, but say that they are not. */
export const FETCHED_CELL = 1 / 6000;
export const FETCHED_SOURCE = {
  name: "Fetched",
  license: "Test",
  credit: "© Fetched",
  required: true,
} as const;

/** Puts a maker for tests in the place of the worker, and reads the map data from the disk. */
export function equipForTests(): TestMaker {
  /** What is told of what was made of fetched heights, where there are any for the view. */
  const fetchedBy = ({ view, service }: TerrainRequest) =>
    service !== undefined && maker.fetchedFor.heights.has((view as MapView).id)
      ? { cell: FETCHED_CELL, sources: [FETCHED_SOURCE] }
      : {};
  const maker: TestMaker = {
    asked: 0,
    reliefs: 0,
    isHung: false,
    missing: false,
    data: undefined,
    plan: {
      heights: { kind: "offer", missing: 4, bytes: 2_000_000, cell: FETCHED_CELL },
      details: { kind: "offer", missing: 9, bytes: 3_000_000, level: 9 },
    },
    failure: null,
    fetchedFor: { heights: new Set(), details: new Set() },
    detailLevel: undefined,
    undrawn: { areas: [], hasCountries: true },
    places: [],
    searchTakes: 0,
    async make(request, signal): Promise<MadeCut> {
      maker.asked++;
      if (maker.isHung) await never(signal);
      const source = { ...TEST_SOURCE, data: maker.data ?? TEST_SOURCE.data };
      const bytes = await makeCut(request, source, signal);
      const view = request.view as MapView;
      if (request.details !== undefined && maker.fetchedFor.details.has(view.id))
        return {
          bytes,
          coarser: false,
          level: maker.detailLevel ?? detailLevel(view),
          undrawn: maker.undrawn,
        };
      return { bytes, coarser: maker.missing };
    },
    async relief(request, signal) {
      maker.reliefs++;
      if (maker.isHung) await never(signal);
      const made = await makeRelief(request, HEIGHTS, signal);
      return { ...made, coarser: maker.missing, ...fetchedBy(request) };
    },
    async bands(request, signal) {
      if (maker.isHung) await never(signal);
      const made = await makeBands(request, HEIGHTS, signal);
      return { ...made, coarser: maker.missing, ...fetchedBy(request) };
    },
    async planFiner({ wanted }) {
      const { details, heights } = maker.plan;
      return {
        details: wanted.details ? details : null,
        heights: wanted.heights ? heights : null,
      };
    },
    async fetchFiner({ view, wanted }, signal, step) {
      if (maker.isHung) await never(signal);
      step(1, 2);
      if (maker.failure !== null) return maker.failure;
      const { id } = view as MapView;
      if (wanted.details) maker.fetchedFor.details.add(id);
      if (wanted.heights) maker.fetchedFor.heights.add(id);
      return null;
    },
    async forgetFetched(service) {
      if (service === MAPTERHORN.id) maker.fetchedFor.heights.clear();
      if (service === OPENFREEMAP.id) maker.fetchedFor.details.clear();
    },
    async area(request, signal) {
      if (maker.isHung) await never(signal);
      const made = await makeArea(request, TEST_AREAS);
      return made === null ? null : { ...made, coarser: maker.missing };
    },
    async lines(request) {
      if (maker.isHung) await never();
      if ("points" in request) return { ...netOnMap(request), coarser: false };
      return { ...(await makeLines(request, TEST_LINES)), coarser: maker.missing };
    },
    async search() {
      const { places } = maker;
      for (let i = 0; i < maker.searchTakes; i++)
        await new Promise((resolve) => setTimeout(resolve));
      return { found: places, coarser: maker.missing };
    },
  };
  equip({ maker, read: fromDisk });
  forgetLines();
  return maker;
}

/** Where a place is on a map `w` by `h` that shows `view`, from its top left corner. */
export function placeOnMap(
  view: MapView,
  { w, h }: { readonly w: number; readonly h: number },
  place: readonly [longitude: number, latitude: number],
): readonly [x: number, y: number] {
  const [x, y] = projectionOf(view, h / w, Infinity)([...place])!;
  return [x * w, y * w];
}

export {
  elementsNow,
  liesOn,
  mapFrameOf,
  mapIn,
  onMap,
  pinOn,
  type OnMap,
} from "./on-map.ts";
export { planeOf, readPin, writePin, type MapPlane, type Pin } from "./pin.ts";
