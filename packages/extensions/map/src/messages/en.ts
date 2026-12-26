// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Text of the map extension (namespace "galatsa.map"). Keys ending in ".step"
// name the undo step a command makes, as in "Undo new map".

import type nb from "./nb.ts";

export default {
  name: "Map",
  insert: "Insert map",
  "insert.step": "new map",
  data: "Map data for {name}",
  missing: "The data of this map is missing",
} satisfies Record<keyof typeof nb, string>;
