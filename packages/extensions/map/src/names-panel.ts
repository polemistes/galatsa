// SPDX-License-Identifier: GPL-3.0-or-later

// What the part of the map's panel about names shows (NamesSection.svelte,
// docs/adr/0080-names-on-a-map.md), without Svelte: the names that are picked, all
// that are on the map, how many are hidden, and the languages there are.

import type { CommandContext } from "@galatsa/extension-api/editing";
import { nameIn, type CutItem } from "./cut.ts";
import type { MapPanelState } from "./map-panel.ts";
import { OWN_LANGUAGES, type NameChoice } from "./model.ts";
import { namePart, namesIn } from "./name-parts.ts";
import { namesOn } from "./names-on-map.ts";
import type { NameLayer } from "./place-names.ts";

/**
 * The languages of the map data whose letters are in the program's fonts, and read
 * from left to right, beside those every map has. The data has Arabic, Bengali,
 * Chinese, Hebrew, Hindi, Japanese, Korean, Persian and Urdu too, which would be
 * drawn in whatever font each machine has.
 */
export const MORE_LANGUAGES = [
  "de",
  "el",
  "es",
  "fr",
  "hu",
  "id",
  "it",
  "nl",
  "pl",
  "pt",
  "ru",
  "sv",
  "tr",
  "uk",
  "vi",
] as const;

export type OfferedLanguage =
  (typeof OWN_LANGUAGES)[number] | (typeof MORE_LANGUAGES)[number];

/** The languages offered in a mode; the map's own always. */
export function languagesFor(isAdvanced: boolean, language: string): OfferedLanguage[] {
  const more = MORE_LANGUAGES.filter((one) => isAdvanced || one === language);
  return [...OWN_LANGUAGES, ...more];
}

export interface PickedName {
  readonly part: string;
  /** What is written on the map now. */
  readonly text: string;
  /** What the map calls it. */
  readonly known: string;
  readonly choice: NameChoice | undefined;
}

export interface NamesPanelState {
  /** The names that are picked. */
  readonly picked: readonly PickedName[];
  /** All that are on the map, by what they are the names of, in the order of the alphabet. */
  readonly listed: readonly {
    readonly layer: NameLayer;
    readonly names: readonly { readonly part: string; readonly text: string }[];
  }[];
  /** Those of the names that are picked that are towns on the map, and can be places of their own. */
  readonly towns: readonly string[];
  readonly hidden: number;
  /** The language of the maps; null where they differ. */
  readonly language: string | null;
}

/** The layers of a map's data that have names, by the first letter of their ids. */
const LAYER_OF: { readonly [letter: string]: string } = {
  c: "land",
  d: "land",
  s: "provinces",
  p: "places",
  l: "lakes",
  m: "seas",
  g: "regions",
  r: "rivers",
};

export function namesPanelState(
  { ids, models, model, cut }: MapPanelState,
  { services }: Pick<CommandContext, "services">,
): NamesPanelState {
  const hidden = models.reduce(
    (count, { names }) => count + [...names.values()].filter(({ hide }) => hide).length,
    0,
  );
  const language = models.every((one) => one.language === model.language)
    ? model.language
    : null;
  const at = cut === null ? null : services.scene.placement(ids[0]!);
  if (cut === null || at === null || !(at.w > 0 && at.h > 0))
    return { picked: [], listed: [], towns: [], hidden, language };
  const { names, towns: shown } = namesOn(model, cut, at);
  const parts = services.parts.get();
  const itemOf = (id: string): CutItem | undefined =>
    cut.layers.get(LAYER_OF[id[0]!] ?? "")?.find((item) => item.id === id);
  const picked = namesIn(parts?.id === ids[0] ? (parts?.parts ?? []) : []).map((id) => {
    const known = nameIn(itemOf(id)?.names, cut.languages, model.language);
    const choice = model.names.get(id);
    return { part: namePart(id), text: choice?.text ?? known, known, choice };
  });
  const byLayer = new Map<NameLayer, { part: string; text: string }[]>();
  for (const { id, layer, text } of names) {
    const list = byLayer.get(layer) ?? [];
    byLayer.set(layer, list);
    list.push({ part: namePart(id), text });
  }
  const { compare } = new Intl.Collator(services.language.locale());
  const listed = [...byLayer].map(([layer, list]) => ({
    layer,
    names: list.sort((a, b) => compare(a.text, b.text)),
  }));
  const isTown = new Set(shown.map(({ id }) => namePart(id)));
  const towns = picked.map(({ part }) => part).filter((part) => isTown.has(part));
  return { picked, listed, towns, hidden, language };
}
