// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// A map in words, for those who cannot see it (`ElementTypeView.text`,
// docs/adr/0074-inserting-a-map.md): its name, the countries that take the most
// of it, and the largest towns, in the map's own language and as the user has
// written them; not those the user has hidden (docs/adr/0080-names-on-a-map.md).

import { messageKey, type TextAbout } from "@galatsa/extension-api";
import { GRID, cutDecoder, nameIn, type CutItem, type MapCut } from "./cut.ts";
import { shownAs } from "./draw.ts";
import { mapMessages } from "./messages/index.ts";
import type { MapModel } from "./model.ts";

/** How many countries and towns are named: as many as one listens to. */
const COUNTRIES = 8;
const TOWNS = 6;

/** How much of the map an area's rectangle takes, from 0 to 1. */
function shareOf(item: CutItem, cut: MapCut): number {
  if (item.box === null) return 0;
  const [x0, y0, x1, y1] = item.box;
  const height = GRID * cut.aspect;
  const w = Math.min(x1, GRID) - Math.max(x0, 0);
  const h = Math.min(y1, height) - Math.max(y0, 0);
  return w > 0 && h > 0 ? (w * h) / (GRID * height) : 0;
}

/** The names of what a map shows most of, the most important first. */
export function placesOn(model: MapModel, cut: MapCut): string[] {
  // As it is written on the map: in the user's words, and nothing for what is hidden.
  const name = ({ id = "", names }: CutItem): string => {
    const { hide, text } = model.names.get(id) ?? {};
    return hide ? "" : text?.trim() || nameIn(names, cut.languages, model.language);
  };
  const land = cut.layers.get("land") ?? [];
  const byId = new Map(land.map((item) => [item.id, item]));
  /** By the country each area is shown as part of. */
  const countries = new Map<string, number>();
  for (const item of land) {
    const share = shareOf(item, cut);
    const { as } = shownAs(model, item);
    const country = byId.get(as) ?? item;
    const called = name(country);
    if (share > 0 && called !== "")
      countries.set(called, (countries.get(called) ?? 0) + share);
  }
  const towns = (cut.layers.get("places") ?? [])
    .filter(
      (item) => shareOf({ ...item, box: grown(item) }, cut) > 0 && name(item) !== "",
    )
    .sort((a, b) => a.rank - b.rank);
  return [
    ...[...countries]
      .sort(([, a], [, b]) => b - a)
      .slice(0, COUNTRIES)
      .map(([called]) => called),
    ...towns.slice(0, TOWNS).map(name),
  ].filter((called, i, all) => all.indexOf(called) === i);
}

/** A point as a rectangle, so that it is asked for as areas are. */
function grown({ box }: CutItem): CutItem["box"] {
  return box === null ? null : [box[0], box[1], box[0] + 1, box[1] + 1];
}

export function mapText(model: MapModel, about?: TextAbout): string {
  if (about === undefined) return "";
  const { name, t } = about;
  const map =
    name === ""
      ? t(messageKey(mapMessages, "text"))
      : t(messageKey(mapMessages, "text.named"), { name });
  if (model.cut === null) return map;
  const read = about.decoded(model.cut.asset, cutDecoder);
  // Said when it is read: half of it first would be read out twice.
  if (read.state === "loading") return "";
  const places = read.state === "ready" ? placesOn(model, read.value) : [];
  return places.length === 0
    ? map
    : t(messageKey(mapMessages, "text.places"), { map, places: places.join(", ") });
}
