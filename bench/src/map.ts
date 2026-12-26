// SPDX-License-Identifier: GPL-3.0-or-later

// The map measurement page (bench/map.html): one map, drawn by the real
// renderer, and how long a frame takes while the camera flies over it. See
// docs/adr/0073-the-map-element.md for what it is held to.
//
// Query parameters: `cut=<address>` a cut's file; `width` the canvas's width in
// pixels (default 1280, 16:9); `layers=all` turns every layer on that a new map
// has off; `set` the map's own `layers` as JSON ({"coast/on": false}), to find out
// what a layer costs.

import type { DocumentSnapshot, ElementId } from "@galatsa/core";
import { ViewHost } from "@galatsa/extension-api";
import { LAYERS, MAP_TYPE, mapViewExtension, readCut } from "@galatsa/extension-map/view";
import { CanvasRenderer, sceneFromSnapshot } from "@galatsa/renderer";
import { frameStats, type FrameStats } from "./stats.ts";

export interface MapMeasurement {
  /** Milliseconds in `render()`, per movement, without the first five frames. */
  readonly [movement: string]: FrameStats & { readonly first: number };
}

declare global {
  interface Window {
    galatsaMap?: {
      /** Resolves when the map's data has been read and drawn once. */
      readonly ready: Promise<void>;
      /** Draws the map with a point of it (0 to 1 both ways) in the middle, `zoom` times as large as it fits. */
      show(x: number, y: number, zoom: number): void;
      measure(): Promise<MapMeasurement>;
    };
  }
}

const query = new URLSearchParams(location.search);
const canvas = document.querySelector("canvas")!;
canvas.width = Number(query.get("width") ?? 1280);
canvas.height = Math.round((canvas.width * 9) / 16);
const view = { width: canvas.width, height: canvas.height, devicePixelRatio: 1 };

const response = await fetch(query.get("cut") ?? "");
if (!response.ok) throw new Error("No cut at the address given");
const bytes = new Uint8Array(await response.arrayBuffer());
const cut = await readCut(bytes);
if (cut === null) throw new Error("The file is not a map's cut");

const asset = `sha256-${"0".repeat(64)}`;
const size = { w: 1920, h: 1920 * cut.aspect };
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

const host = new ViewHost();
const problems = host.load([mapViewExtension]);
if (problems.length > 0) throw new Error(problems.map((p) => p.detail).join("; "));
let arrived = (): void => {};
const ready = new Promise<void>((resolve) => (arrived = resolve));
const renderer = new CanvasRenderer({
  host,
  background: "#ffffff",
  assetBytes: () => bytes,
  onInvalidate: () => {
    renderer.render();
    if (!renderer.stats.imagesIncomplete) arrived();
  },
});
renderer.attach(canvas.getContext("2d")!, view);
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
          view: { id: "bench", auto: true, ...cut.projection },
          cut: { asset, for: "bench" },
          layers: { $y: "map", entries: layers },
        },
      },
    },
  } as unknown as DocumentSnapshot),
);

const fit = Math.min(view.width / size.w, view.height / size.h);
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

window.galatsaMap = {
  ready,
  show: (x, y, zoom) => void frame(x, y, zoom),
  async measure() {
    await ready;
    const result: Record<string, FrameStats & { first: number }> = {};
    for (const [name, pose] of Object.entries(MOVEMENTS)) {
      const times: number[] = [];
      for (let i = 0; i < FRAMES; i++) {
        times.push(frame(...pose(i / (FRAMES - 1))));
        await new Promise((next) => requestAnimationFrame(next));
      }
      result[name] = { ...frameStats(times.slice(WARM_UP)), first: times[0]! };
    }
    return result;
  },
};
