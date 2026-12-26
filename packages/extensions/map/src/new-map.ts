// SPDX-License-Identifier: GPL-3.0-or-later

import type { AssetId, ElementData } from "@galatsa/core";
import type { MapView } from "./model.ts";

/**
 * A new map's data. Its shared maps are there from the start: made only when
 * the first colour is chosen, two users who choose at the same time would each
 * make one, and one of them would be lost.
 */
export function newMapData(options: {
  readonly view: MapView;
  /** The cut made for the view, and the shape it was made for; null: to be made. */
  readonly cut: { readonly asset: AssetId; readonly aspect: number } | null;
  readonly language: string;
  /** Default: the United Nations' borders, and the colours of `atlas`. */
  readonly recognition?: string | undefined;
  readonly theme?: string | undefined;
}): ElementData {
  const { view, cut, language, recognition, theme } = options;
  const map = { $y: "map", entries: {} };
  return {
    view,
    cut: cut === null ? null : { asset: cut.asset, for: view.id, aspect: cut.aspect },
    layers: map,
    areas: map,
    disputed: map,
    names: map,
    language,
    ...(recognition === undefined ? {} : { recognition }),
    ...(theme === undefined ? {} : { theme }),
  } as unknown as ElementData;
}
