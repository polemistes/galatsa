// SPDX-License-Identifier: GPL-3.0-or-later

// What the disputed areas of a map can be shown as, and which sets of borders
// disagree about what is on it (docs/adr/0078-layers-colours-and-disputed-areas.md).
// All of it is read from the map's own data (cut.ts), so a receiver can choose
// without the world's. Nothing here says who is right: each choice is named by
// who has it so.

import { GRID, nameIn, type CutItem, type MapCut } from "./cut.ts";
import { isDisputed, placingOf, shownAs, type Shown } from "./draw.ts";
import { DEFAULT_RECOGNITION, type MapModel, type Placing } from "./model.ts";

/** The sets offered first where they differ: the users asked for these by name. */
const FIRST = ["eu", "c:USA", "c:NOR"] as const;

/** A map that follows a set and has no choices of its own. */
const following = (recognition: string): Pick<MapModel, "disputed" | "recognition"> => ({
  recognition,
  disputed: new Map(),
});

/** Whether any of an area is within the map (its data goes on a little outside). */
export function isSeen(
  { box }: Pick<CutItem, "box">,
  cut: Pick<MapCut, "aspect">,
): boolean {
  if (box === null) return false;
  const [x0, y0, x1, y1] = box;
  return x1 > 0 && y1 > 0 && x0 < GRID && y0 < GRID * cut.aspect;
}

/** The disputed areas on a map. */
export function disputedOn(cut: MapCut): CutItem[] {
  return (cut.layers.get("land") ?? []).filter(
    (item) =>
      isDisputed(item) &&
      item.id !== undefined &&
      item.placements !== undefined &&
      isSeen(item, cut),
  );
}

const same = (a: Shown, b: Shown): boolean => a.as === b.as && a.marked === b.marked;

/** Whether a source was found for how a set has an area. */
export function isKnown(item: Pick<CutItem, "placements">, set: string): boolean {
  return Object.hasOwn(item.placements ?? {}, set);
}

function differs(item: CutItem, set: string): boolean {
  return !same(
    shownAs(following(set), item),
    shownAs(following(DEFAULT_RECOGNITION), item),
  );
}

/** What the sets of borders say of a map. */
export interface SetsOnMap {
  /** The areas they do not agree on; empty: there is no choice to make. */
  readonly areas: readonly CutItem[];
  /**
   * The sets that have some of them otherwise than the United Nations, which
   * is first: the EU's, the USA's and Norway's, the parties to these very
   * conflicts, and the others.
   */
  readonly offered: readonly string[];
  /** Those that are known to have them as the United Nations do, as far as sources were found. */
  readonly same: readonly string[];
  /** Those no source was found for on any of these areas: they are shown as the United Nations have them. */
  readonly unknown: readonly string[];
}

export function setsOn(cut: MapCut): SetsOnMap {
  const sets = cut.recognitions.map(({ id }) => id);
  const others = sets.filter((id) => id !== DEFAULT_RECOGNITION);
  const areas = disputedOn(cut).filter((item) =>
    others.some((set) => differs(item, set)),
  );
  if (areas.length === 0) return { areas, offered: [], same: [], unknown: [] };
  const parties = new Set(
    areas.flatMap(({ controlledBy = [], claimedBy = [] }) => [
      ...controlledBy,
      ...claimedBy,
    ]),
  );
  const order = [...new Set<string>([...FIRST, ...parties, ...others])].filter((set) =>
    others.includes(set),
  );
  const offered = order.filter((set) => areas.some((item) => differs(item, set)));
  const rest = order.filter((set) => !offered.includes(set));
  const isSourced = (set: string): boolean => areas.some((item) => isKnown(item, set));
  return {
    areas,
    offered: [DEFAULT_RECOGNITION, ...offered],
    same: rest.filter(isSourced),
    unknown: rest.filter((set) => !isSourced(set)),
  };
}

/** One way to show a disputed area, and the sets known to have it so. */
export interface PlacingChoice {
  readonly placing: Placing;
  /** The sets of borders that have it so, those the users asked for first. */
  readonly sets: readonly string[];
}

/**
 * The ways to show an area: as part of the country the United Nations have it
 * in, of those that hold it, of those that claim it, and of any other a set
 * has it in; as an area of its own; and marked as disputed. Where it is a
 * country when it stands alone (the West Bank is Palestine), that is once.
 */
export function placingsOf(cut: MapCut, item: CutItem): PlacingChoice[] {
  const { placements = {}, controlledBy = [], claimedBy = [], country } = item;
  const held = [
    placements[DEFAULT_RECOGNITION],
    ...[...controlledBy, ...claimedBy]
      .filter((id) => id.startsWith("c:"))
      .map((id): Placing => `of:${id}`),
    ...Object.values(placements),
  ].filter((placing): placing is `of:${string}` => placing?.startsWith("of:") === true);
  const isCountry = country !== undefined && held.includes(`of:${country}`);
  const all: Placing[] = [
    ...new Set<Placing>([...held, ...(isCountry ? [] : (["own"] as const)), "marked"]),
  ];
  const order = [DEFAULT_RECOGNITION, ...FIRST, ...cut.recognitions.map(({ id }) => id)];
  const sets = [...new Set<string>(order)].filter((set) => isKnown(item, set));
  const shows = (placing: Placing): Shown =>
    shownAs(
      { ...following(DEFAULT_RECOGNITION), disputed: new Map([[item.id!, placing]]) },
      item,
    );
  return all.map((placing) => ({
    placing,
    sets: sets.filter((set) => same(shownAs(following(set), item), shows(placing))),
  }));
}

/** Which of the choices is the one an area is shown by now. */
export function choiceNow(
  model: Pick<MapModel, "disputed" | "recognition">,
  item: CutItem,
  choices: readonly PlacingChoice[],
): Placing | undefined {
  const now = shownAs(model, item);
  return choices.find(({ placing }) =>
    same(now, shownAs({ ...model, disputed: new Map([[item.id!, placing]]) }, item)),
  )?.placing;
}

/** Whether a choice for an area is what it is shown as without one. */
export function isAsSet(
  model: Pick<MapModel, "disputed" | "recognition">,
  item: CutItem,
  placing: Placing,
): boolean {
  const without = { ...model, disputed: new Map<string, Placing>() };
  return same(
    shownAs(without, item),
    shownAs({ ...without, disputed: new Map([[item.id!, placing]]) }, item),
  );
}

/**
 * The area no source was found for: the map follows a set, and shows this as
 * the United Nations have it.
 */
export function isWithoutSource(
  model: Pick<MapModel, "disputed" | "recognition">,
  cut: Pick<MapCut, "recognitions">,
  item: CutItem,
): boolean {
  const { recognition, disputed } = model;
  return (
    placingOf(model, item) !== undefined &&
    !disputed.has(item.id ?? "") &&
    cut.recognitions.some(({ id }) => id === recognition) &&
    !isKnown(item, recognition)
  );
}

/** Finds names of countries, areas and sets in a map's data. */
export class NamesOn {
  readonly #cut: MapCut;
  readonly #language: string;
  readonly #byId: ReadonlyMap<string, CutItem>;

  constructor(cut: MapCut, language: string) {
    this.#cut = cut;
    this.#language = language;
    this.#byId = new Map(
      [...(cut.layers.get("provinces") ?? []), ...(cut.layers.get("land") ?? [])].flatMap(
        (item) =>
          item.id === undefined || item.kind !== "area" ? [] : [[item.id, item]],
      ),
    );
  }

  /** The item of an area, a country or a province. */
  item(id: string): CutItem | undefined {
    return this.#byId.get(id);
  }

  /** What an area is called; its id where the data has no name. */
  area(id: string): string {
    return nameIn(this.item(id)?.names, this.#cut.languages, this.#language) || id;
  }

  /** What a set of borders is called. */
  set(id: string): string {
    const set = this.#cut.recognitions.find((one) => one.id === id);
    return nameIn(set?.names, this.#cut.languages, this.#language) || id;
  }

  /** Names after each other as the language has it: "A, B and C". */
  list(names: readonly string[]): string {
    return new Intl.ListFormat(this.#language, { type: "conjunction" }).format(names);
  }

  /** In the order of the alphabet. */
  sorted(ids: readonly string[]): string[] {
    const { compare } = new Intl.Collator(this.#language);
    return [...ids].sort((a, b) => compare(this.area(a), this.area(b)));
  }
}
