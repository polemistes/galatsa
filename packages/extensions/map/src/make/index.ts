// SPDX-License-Identifier: GPL-3.0-or-later

// @galatsa/extension-map/make: making a map's cut from the world's data. Only
// editing needs it: it is loaded with the first map that is made or changed,
// and runs in a worker (worker.ts).

export { CutMaker, type MadeCut } from "./client.ts";
export { makeCut, type CutRequest } from "./cut.ts";
export { newMapData } from "../new-map.ts";
export { boundsOf, kilometresAcross, projectionOf, type DegreeBox } from "./project.ts";
export type {
  LayerRequest,
  MapSource,
  Position,
  SourceGeometry,
  SourceItem,
} from "./source.ts";
