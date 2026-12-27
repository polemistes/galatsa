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

/** How much of the map an area's rectangle takes, in squares of the grid's steps. */
function sizeOn({ box }: CutItem, { aspect }: Pick<MapCut, "aspect">): number {
  if (box === null) return 0;
  const [x0, y0, x1, y1] = box;
  return (
    (Math.min(x1, GRID) - Math.max(x0, 0)) *
    (Math.min(y1, GRID * aspect) - Math.max(y0, 0))
  );
}

/** The disputed areas on a map, those that take most of it first. */
export function disputedOn(cut: MapCut): CutItem[] {
  return (cut.layers.get("land") ?? [])
    .filter(
      (item) =>
        isDisputed(item) &&
        item.id !== undefined &&
        item.placements !== undefined &&
        isSeen(item, cut),
    )
    .sort((a, b) => sizeOn(b, cut) - sizeOn(a, cut));
}

/**
 * Whether a map knows whose its land is. One of details does, but for one whose borders
 * could not be told apart, or were not to be had (docs/adr/0090-fine-borders.md).
 */
export const hasCountries = (cut: Pick<MapCut, "layers">): boolean =>
  (cut.layers.get("land") ?? []).some(({ id, box }) => id !== undefined && box !== null);

const same = (a: Shown, b: Shown): boolean => a.as === b.as && a.marked === b.marked;

/**
 * Those of the disputed areas a map of details has no fine lines for that it does not show
 * as it is to: it has them as part of the country the United Nations do. Where it has no
 * countries at all, that is every disputed area in view.
 */
export function wronglyShown<T extends Pick<CutItem, "id" | "placements" | "class">>(
  model: Pick<MapModel, "disputed" | "recognition">,
  areas: readonly T[],
  isWithCountries: boolean,
): T[] {
  if (!isWithCountries) return [...areas];
  return areas.filter(
    (item) =>
      !same(shownAs(model, item), shownAs(following(DEFAULT_RECOGNITION), item)),
  );
}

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
   * The sets to choose between: the United Nations', and those that have some
   * of these areas otherwise. In three groups: the ones the users asked for by
   * name, the parties to these very conflicts, and the others.
   */
  readonly offered: readonly (readonly string[])[];
  /** Those that are known to have every one of these areas as the United Nations do. */
  readonly same: readonly string[];
  /**
   * Those that have them so as far as sources were found, which is not for all
   * of them, or for none: nothing can be said of what they hold.
   */
  readonly unknown: readonly string[];
}

export const NO_SETS: SetsOnMap = { areas: [], offered: [], same: [], unknown: [] };

export function setsOn(cut: MapCut): SetsOnMap {
  const sets = cut.recognitions
    .map(({ id }) => id)
    .filter((id) => id !== DEFAULT_RECOGNITION);
  const areas = disputedOn(cut).filter((item) => sets.some((set) => differs(item, set)));
  if (areas.length === 0) return NO_SETS;
  const parties = new Set(
    areas.flatMap(({ controlledBy = [], claimedBy = [] }) => [
      ...controlledBy,
      ...claimedBy,
    ]),
  );
  const first: readonly string[] = FIRST.filter((set) => sets.includes(set));
  const other = sets.filter((set) => !first.includes(set));
  const groups = [
    first,
    other.filter((set) => parties.has(set)),
    other.filter((set) => !parties.has(set)),
  ];
  const isOffered = (set: string): boolean => areas.some((item) => differs(item, set));
  const [asked = [], ...more] = groups.map((group) => group.filter(isOffered));
  const rest = groups.flat().filter((set) => !isOffered(set));
  const isSourced = (set: string): boolean => areas.every((item) => isKnown(item, set));
  return {
    areas,
    offered: [[DEFAULT_RECOGNITION, ...asked], ...more],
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
      ["lakes", "provinces", "land"]
        .flatMap((layer) => cut.layers.get(layer) ?? [])
        .flatMap((item) =>
          item.id === undefined || item.kind !== "area" ? [] : [[item.id, item]],
        ),
    );
  }

  /** The item of an area, a country, a province or a lake. */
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

  /** Areas in the order of the alphabet. */
  sorted(ids: readonly string[]): string[] {
    const { compare } = new Intl.Collator(this.#language);
    return [...ids].sort((a, b) => compare(this.area(a), this.area(b)));
  }

  /** Sets in the order of the alphabet, after those the users asked for by name. */
  sortedSets(ids: readonly string[]): string[] {
    const { compare } = new Intl.Collator(this.#language);
    const first: readonly string[] = [DEFAULT_RECOGNITION, ...FIRST];
    return [
      ...first.filter((id) => ids.includes(id)),
      ...ids
        .filter((id) => !first.includes(id))
        .sort((a, b) => compare(this.set(a), this.set(b))),
    ];
  }
}
