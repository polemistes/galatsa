// SPDX-License-Identifier: GPL-3.0-or-later

// The map measurement page (map.html), of the development server only: one of the test maps, made in the
// page as the program makes it, drawn by the real renderer, and how long a frame
// takes while the camera flies over it. docs/adr/0073-the-map-element.md says
// what it is held to; tests/e2e/bench-map.spec.ts measures it, and
// tests/e2e/map-visual.spec.ts compares its pictures.
//
// Query parameters: `map`, one of MAPS (default "europe"); `view`, JSON with what
// is to be otherwise in its view ({"projection": "mercator"}); `width`, the canvas's
// width in pixels (default 1280, 16:9); `layers=all` turns every layer on that a
// new map has off; `set` gives the map's own `layers` as JSON
// ({"coast/on": false}), to find out what a layer costs; `theme`, the colour set;
// `recognition`, the set of borders; `language`, that of the names ("nb"). The
// relief and the height bands are made where their layers are on
// (docs/adr/0079-map-topography.md). `cut`, the address of a map's data made
// elsewhere, is drawn in place of a test map (docs/adr/0087-drawing-fine-maps.md).

import type { DocumentSnapshot, ElementData, ElementId } from "@galatsa/core";
import { ViewHost } from "@galatsa/extension-api";
import { CutMaker, newMapData } from "@galatsa/extension-map/make";
import {
  DEFAULT_THEME,
  LAYERS,
  MAP_TYPE,
  WORLD_VIEW,
  layersOf,
  mapViewExtension,
  namesOn,
  readCut,
  readMap,
  themeOf,
  type MapView,
  type NamePlan,
} from "@galatsa/extension-map/view";
import {
  CanvasRenderer,
  makeImagePreviews,
  sceneFromSnapshot,
  type ImageSource,
} from "@galatsa/renderer";
import { frameStats, type FrameStats } from "@galatsa/bench";
// The program's own fonts, as main.ts has them: without them names are drawn in
// whatever the system has, which is Noto Sans on some machines and not on others.
import "@galatsa/renderer/fonts.css";

const near = (longitude: number, latitude: number, kilometres: number): MapView => ({
  ...WORLD_VIEW,
  id: "bench",
  projection: "equal-area",
  center: [longitude, latitude],
  width: kilometres / 6371,
});

/**
 * The test maps: a continent; the size of map the users asked for, parts of
 * several countries; islands across the date line; the world; an area whose
 * borders the United Nations leave open; the ice round the South Pole, where
 * some states have claims; a coast with thousands of islands, with ice and large
 * lakes; a country of islands; mountains that rise from the sea; and the roads of one
 * region.
 */
const MAPS: { readonly [name: string]: MapView } = {
  europe: near(15, 54, 4600),
  caucasus: near(44, 41.8, 1000),
  fiji: near(179.5, -17.5, 900),
  world: WORLD_VIEW,
  kashmir: near(76, 34, 1500),
  antarctica: near(0, -90, 10_500),
  nordic: near(17, 64, 2900),
  philippines: near(122, 11.5, 2300),
  norway: near(9, 61, 900),
  oslo: near(10.6, 59.7, 200),
};

export interface MapMeasurement {
  /** Milliseconds from asking for the cut until it is there: the first time, and once the data is read. */
  readonly made: { readonly first: number; readonly again: number };
  /** The bytes of the cut. */
  readonly bytes: number;
  /** The same for the relief and the height bands, where the map shows them. */
  readonly terrain: {
    readonly [key: string]: {
      readonly first: number;
      readonly again: number;
      readonly bytes: number;
    };
  };
  /** Milliseconds in `render()` for each movement, without the first five frames. */
  readonly frames: { readonly [movement: string]: FrameStats };
}

declare global {
  interface Window {
    galatsaMap?: {
      /** Resolves when the map has been made, read and drawn once. */
      readonly ready: Promise<void>;
      /** Resolves when all of what is shown is on the canvas. */
      settled(): Promise<void>;
      /** Draws the map with a point of it (0 to 1 both ways) in the middle, `zoom` times as large as it fits. */
      show(x: number, y: number, zoom: number): void;
      measure(): Promise<MapMeasurement>;
      /** What is written on the map, and where, on a map of 1 920 by 1 080. */
      names(): Promise<NamePlan>;
    };
  }
}

const query = new URLSearchParams(location.search);
const canvas = document.querySelector("canvas")!;
canvas.width = Number(query.get("width") ?? 1280);
canvas.height = Math.round((canvas.width * 9) / 16);
const screen_ = { width: canvas.width, height: canvas.height, devicePixelRatio: 1 };
const size = { w: 1920, h: 1080 };

/** The data that was made elsewhere, and the view it is of. */
async function given(address: string) {
  const answer = await fetch(address);
  const bytes = new Uint8Array(await answer.arrayBuffer());
  const cut = answer.ok ? await readCut(bytes) : null;
  if (cut === null) throw new Error("No such data");
  return {
    bytes,
    view: { ...cut.projection, id: "bench", auto: false } satisfies MapView,
  };
}
const elsewhere = query.has("cut") ? await given(query.get("cut")!) : null;
const named = elsewhere?.view ?? MAPS[query.get("map") ?? "europe"];
if (named === undefined) throw new Error("No such test map");
const view: MapView = {
  ...named,
  ...(JSON.parse(query.get("view") ?? "{}") as Partial<MapView>),
};
const maker = new CutMaker();
const aspect = size.h / size.w;
interface Made {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly time: number;
}
async function timed<T extends { readonly bytes: Uint8Array<ArrayBuffer> }>(
  work: () => Promise<T>,
): Promise<T & Made> {
  const start = performance.now();
  return { ...(await work()), time: performance.now() - start };
}
const make = (): Promise<Made> =>
  timed((): Promise<Pick<Made, "bytes">> =>
    elsewhere === null
      ? maker.make({ view, aspect, languages: ["nb", "nn", "en"] })
      : Promise.resolve(elsewhere),
  );

const layers = {
  ...(query.get("layers") === "all"
    ? Object.fromEntries(
        Object.entries(LAYERS)
          .filter(([, properties]) => (properties as readonly string[]).includes("on"))
          .map(([layer]) => [`${layer}/on`, true]),
      )
    : {}),
  ...(JSON.parse(query.get("set") ?? "{}") as object),
};

const data = {
  ...newMapData({
    view,
    cut: { asset: `sha256-${"0".repeat(64)}`, aspect },
    language: query.get("language") ?? "nb",
    recognition: query.get("recognition") ?? undefined,
  }),
  layers: { $y: "map", entries: layers },
  theme: query.get("theme") ?? DEFAULT_THEME,
} as unknown as ElementData;

const host = new ViewHost();
const problems = host.load([mapViewExtension]);
if (problems.length > 0) throw new Error(problems.map((p) => p.detail).join("; "));

const first = make();
const RELIEF = `sha256-${"1".repeat(64)}`;
const HEIGHTS = `sha256-${"2".repeat(64)}`;
const model = readMap(data, () => {});
const look = layersOf(model, themeOf(model.theme));
/** One after the other, as the program does it: the map's own data first. */
const makeRelief = () => timed(() => maker.relief({ view, aspect }));
const makeHeights = () => timed(() => maker.bands({ view, aspect }));
const relief = look.relief.on ? first.then(makeRelief) : null;
const heights = look.heights.on ? first.then(() => relief).then(makeHeights) : null;

/** The relief as the program keeps it: with reduced versions, once they are made. */
type Version = { readonly width: number; readonly height: number; readonly blob: Blob };
let versions: Version[] | null = null;
const images: ImageSource = {
  busy: () => relief !== null && versions === null,
  levels: (asset) => (asset === RELIEF ? (versions ?? undefined) : undefined),
  blob: (_asset, level) => versions![level]!.blob,
};
const reduced = relief?.then(async ({ bytes, width, height }) => {
  const blob = new Blob([bytes], { type: "image/png" });
  const smaller = await makeImagePreviews(blob, { width, height });
  versions = [
    ...smaller.map((made) => ({
      ...made,
      blob: new Blob([made.bytes as Uint8Array<ArrayBuffer>], { type: made.mediaType }),
    })),
    { width, height, blob },
  ];
  renderer.imagesChanged([RELIEF]);
});

const renderer = new CanvasRenderer({
  host,
  background: "#ffffff",
  images,
  assetBytes: async (asset) => (await (asset === HEIGHTS ? heights! : first)).bytes,
  onInvalidate: () => renderer.render(),
});
renderer.attach(canvas.getContext("2d")!, screen_);
renderer.setScene(
  sceneFromSnapshot({
    elements: {
      ["map" as ElementId]: {
        type: MAP_TYPE,
        typeVersion: 1,
        parent: null,
        order: "a0",
        pos: { x: 0, y: 0, space: null },
        locked: false,
        size,
        rot: 0,
        data: {
          ...data,
          ...(relief === null ? {} : { relief: { asset: RELIEF, for: view.id, aspect } }),
          ...(heights === null
            ? {}
            : { heights: { asset: HEIGHTS, for: view.id, aspect } }),
        },
      },
    },
  } as unknown as DocumentSnapshot),
);

const fit = Math.min(screen_.width / size.w, screen_.height / size.h);
function frame(x: number, y: number, zoom: number): number {
  const start = performance.now();
  renderer.setCamera({ space: null, cx: x * size.w, cy: y * size.h, zoom: fit * zoom });
  renderer.render();
  return performance.now() - start;
}
frame(0.5, 0.5, 1);

/** The camera's place at `t`, 0 to 1. */
const MOVEMENTS: { readonly [name: string]: (t: number) => [number, number, number] } = {
  whole: (t) => [0.5 + 0.002 * t, 0.5, 1],
  "in, 1 to 30 times": (t) => [0.5 + 0.05 * t, 0.5, 30 ** t],
  "across at 4 times": (t) => [0.2 + 0.6 * t, 0.5, 4],
  "across at 16 times": (t) => [0.4 + 0.2 * t, 0.5, 16],
};
const FRAMES = 150;
const WARM_UP = 5;

/**
 * Draws again until all of it is there: a version of a picture is decoded when it
 * is drawn, data that took too long is asked for again when it is drawn, and a
 * font is loaded when something is first written with it.
 */
async function settled(): Promise<void> {
  do {
    await new Promise((next) => setTimeout(next, 50));
    renderer.render();
  } while (renderer.stats.imagesIncomplete || document.fonts.status === "loading");
}
const ready = Promise.all([first, reduced, heights]).then(settled);
window.galatsaMap = {
  ready,
  settled,
  show: (x, y, zoom) => void frame(x, y, zoom),
  async names() {
    const cut = await readCut((await first).bytes);
    if (cut === null) throw new Error("Not a cut");
    const { names, towns } = namesOn(model, cut, size);
    return { names, towns };
  },
  async measure() {
    await ready;
    const { bytes, time } = await first;
    const again = await make();
    const terrain: Record<string, { first: number; again: number; bytes: number }> = {};
    for (const [name, asked, repeat] of [
      ["relief", relief, makeRelief],
      ["heights", heights, makeHeights],
    ] as const) {
      const made: Made | null = await asked;
      if (made === null) continue;
      terrain[name] = {
        first: made.time,
        again: (await repeat()).time,
        bytes: made.bytes.length,
      };
    }
    const frames: Record<string, FrameStats> = {};
    for (const [name, pose] of Object.entries(MOVEMENTS)) {
      const times: number[] = [];
      for (let i = 0; i < FRAMES; i++) {
        times.push(frame(...pose(i / (FRAMES - 1))));
        await new Promise((next) => requestAnimationFrame(next));
      }
      frames[name] = frameStats(times.slice(WARM_UP));
    }
    return {
      made: { first: time, again: again.time },
      bytes: bytes.length,
      terrain,
      frames,
    };
  },
};
