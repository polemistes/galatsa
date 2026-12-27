// SPDX-License-Identifier: GPL-3.0-or-later

// What the map's panel shows and does, without Svelte
// (docs/adr/0078-layers-colours-and-disputed-areas.md), so it can be tested in
// Node: the maps that are selected, their layers, the borders they follow, and
// the areas that are picked.

import type { ElementId, Json } from "@galatsa/core";
import type { Label } from "@galatsa/extension-api";
import type { MessageValues } from "@galatsa/i18n";
import {
  DEFAULT_PALETTE,
  documentSettings,
  isFillColor,
  paletteColor,
  paletteSetting,
  pickPart,
  pickableIn,
  readData,
  type CommandContext,
} from "@galatsa/extension-api/editing";
import { MAP_COMMANDS, PLACE_TOOL, mapOf } from "./commands.ts";
import { cutDecoder, nameIn, type CutItem, type MapCut } from "./cut.ts";
import {
  NO_SETS,
  NamesOn,
  choiceNow,
  disputedOn,
  hasCountries,
  wronglyShown,
  isAsSet,
  isWithoutSource,
  placingsOf,
  setsOn,
  type SetsOnMap,
} from "./disputes.ts";
import { isDisputed, layersOf, shownAs } from "./draw.ts";
import { finerRequest } from "./finer.ts";
import type { FinerPlan, FinerWanted } from "./make/worker.ts";
import { creditText, evenScale, isCreditOn, sourcesOf } from "./notes.ts";
import { ownColours } from "./style.ts";
import {
  ALL_MARKED,
  DEFAULT_RECOGNITION,
  readMap,
  type LayerName,
  type MapModel,
  type Placing,
} from "./model.ts";
import { themeOf } from "./theme.ts";
import { outdated } from "./update.ts";
import { mapLabel } from "./view.ts";
import { mapMaker } from "./workshop.ts";

/** The maps that are selected, by themselves or as what their frames show; none where anything else is too. */
export function selectedMaps(ctx: CommandContext): ElementId[] {
  const found = ctx.services.selection.get().map((id) => mapOf(ctx, [id]));
  return found.some((map) => map === null) ? [] : found.map((map) => map!.id);
}

/** A disputed area among those picked. */
export interface PickedDispute {
  /** Who holds it and who claims it: names, and "self" where it is ruled by itself. */
  readonly controlledBy: readonly string[];
  readonly claimedBy: readonly string[];
  /** The map follows a set that no source was found for here. */
  readonly isWithoutSource: boolean;
}

export interface PlacingRow {
  readonly placing: Placing;
  /** The country it is then a part of; null for the others. */
  readonly country: string | null;
  /** The names of the sets that have it so. */
  readonly sets: readonly string[];
}

/** The areas that are picked, and what they have in common. */
export interface Picked {
  readonly parts: readonly string[];
  readonly names: readonly string[];
  /** The colour they have now: their own, or the one the map gives them. */
  readonly fill: Json;
  /** They do not all have the same. */
  readonly isMixed: boolean;
  /** Some of them have a colour of their own. */
  readonly hasOwn: boolean;
  /** The country a single province lies in, or a single disputed area is shown as part of. */
  readonly whole: { readonly id: string; readonly name: string } | null;
  /** Of a single disputed area. */
  readonly dispute: PickedDispute | null;
  /** The ways to show them, where all are disputed areas; those they have in common. */
  readonly placings: readonly PlacingRow[];
  readonly placing: Placing | null;
}

export interface MapPanelState {
  /** The maps that are selected. What is shown is the first's. */
  readonly ids: readonly ElementId[];
  readonly models: readonly MapModel[];
  readonly model: MapModel;
  /** The first map's data; null until it is there, and for several maps. */
  readonly cut: MapCut | null;
  /** Every map's data; null until it is there. */
  readonly cuts: readonly (MapCut | null)[];
  /** That data is being read; when it has been, or cannot be, the panel is to look again. */
  readonly isReading: boolean;
  readonly names: NamesOn | null;
  readonly sets: SetsOnMap;
  /** How many disputed areas are on the map. */
  readonly disputed: readonly CutItem[];
  /** The names of those a map with details does not show as it is to, for want of fine lines. */
  readonly undecided: readonly string[];
  /** Whether the map knows whose its land is: one with details can be without. */
  readonly hasCountries: boolean;
  /** The disputed areas on the map that are shown otherwise than the set has them. */
  readonly ownPlacings: readonly string[];
  readonly picked: Picked | null;
  readonly palette: readonly { readonly value: string; readonly colour: string }[];
  /** Why the map can get better data; null for several maps. */
  readonly outdated: "coarse" | "older" | null;
}

/** What does not change with the map's look: worked out once for its data. */
const known = new WeakMap<MapCut, { sets: SetsOnMap; disputed: CutItem[] }>();

function knownOf(cut: MapCut): { sets: SetsOnMap; disputed: CutItem[] } {
  let found = known.get(cut);
  if (found === undefined)
    known.set(cut, (found = { sets: setsOn(cut), disputed: disputedOn(cut) }));
  return found;
}

/** The colour an area has without one of its own. */
function colourOf(model: MapModel, names: NamesOn, item: CutItem): Json {
  const theme = themeOf(model.theme);
  const { land } = layersOf(model, theme);
  if (item.id?.startsWith("l:")) return layersOf(model, theme).lakes.fill as Json;
  if (item.id?.startsWith("s:")) {
    const country = item.in === undefined ? undefined : names.item(item.in);
    if (country !== undefined) return colourOf(model, names, country);
  }
  const { as } = shownAs(model, item);
  const whole = names.item(as);
  const own = as === item.id ? undefined : model.areas.get(as)?.fill;
  if (own !== undefined) return own as Json;
  const tint = whole?.tint ?? item.tint;
  return land.by === "country" && tint !== undefined
    ? theme.tints[tint % theme.tints.length]!
    : (land.fill as Json);
}

function pickedOf(
  model: MapModel,
  cut: MapCut,
  names: NamesOn,
  parts: readonly string[],
): Picked | null {
  const items = parts.flatMap((id) => names.item(id) ?? []);
  if (items.length === 0) return null;
  const fills = items.map((item) => {
    const own = model.areas.get(item.id!)?.fill;
    return (own as Json | undefined) ?? colourOf(model, names, item);
  });
  const only = items.length === 1 ? items[0]! : null;
  const isPlaceable = items.every(
    (item) => isDisputed(item) && item.placements !== undefined,
  );
  const nameOf = (id: string): string => (id === "self" ? id : names.area(id));
  const wholeId =
    only === null
      ? undefined
      : only.id!.startsWith("s:")
        ? only.in
        : only.id!.startsWith("l:")
          ? only.id
          : shownAs(model, only).as;
  const lists = isPlaceable ? items.map((item) => placingsOf(cut, item)) : [];
  const nows = isPlaceable
    ? items.map((item, i) => choiceNow(model, item, lists[i]!))
    : [];
  return {
    parts: items.map((item) => item.id!),
    names: items.map((item) => names.area(item.id!)),
    fill: fills[0]!,
    isMixed: fills.some((fill) => JSON.stringify(fill) !== JSON.stringify(fills[0])),
    hasOwn: items.some((item) => model.areas.has(item.id!)),
    whole:
      wholeId === undefined || wholeId === only!.id || names.item(wholeId)?.box == null
        ? null
        : { id: wholeId, name: names.area(wholeId) },
    dispute:
      only === null || !isPlaceable
        ? null
        : {
            controlledBy: (only.controlledBy ?? []).map(nameOf),
            claimedBy: (only.claimedBy ?? []).map(nameOf),
            isWithoutSource: isWithoutSource(model, cut, only),
          },
    placings: (lists[0] ?? [])
      .filter(({ placing }) =>
        lists.every((list) => list.some((choice) => choice.placing === placing)),
      )
      .map(({ placing, sets }) => ({
        placing,
        country: placing.startsWith("of:") ? names.area(placing.slice(3)) : null,
        sets: only === null ? [] : sets.map((set) => names.set(set)),
      })),
    placing: nows.every((now) => now === nows[0]) ? (nows[0] ?? null) : null,
  };
}

/** What the panel shows now; null where no map is selected. */
export function panelState(ctx: CommandContext): MapPanelState | null {
  const ids = selectedMaps(ctx);
  if (ids.length === 0) return null;
  const { services } = ctx;
  const models = ids.map((id) =>
    readMap(services.scene.shown(id) ?? readData(ctx, id), () => {}),
  );
  const model = models[0]!;
  const reads = models.map(({ cut }) =>
    cut === null ? null : services.decoded.get(cut.asset, cutDecoder),
  );
  const cuts = reads.map((read) => (read?.state === "ready" ? read.value : null));
  const cut = ids.length > 1 ? null : cuts[0]!;
  const names = cut === null ? null : new NamesOn(cut, services.language.locale());
  const { sets, disputed } =
    cut === null ? { sets: NO_SETS, disputed: [] } : knownOf(cut);
  const picked = services.parts.get();
  const setting = documentSettings(ctx);
  return {
    ids,
    models,
    model,
    cut,
    cuts,
    outdated: ids.length > 1 ? null : outdated(model, cut),
    isReading: reads.some((read) => read?.state === "loading"),
    names,
    sets,
    disputed,
    undecided:
      cut === null
        ? []
        : wronglyShown(
            model,
            cut.layers.get("disputed") ?? [],
            hasCountries(cut),
          ).flatMap(
            ({ names: own }) =>
              nameIn(own, cut.languages, services.language.locale()) || [],
          ),
    hasCountries: cut === null || hasCountries(cut),
    ownPlacings: disputed
      .filter(({ id }) => model.disputed.has(id!))
      .filter((item) => !isAsSet(model, item, model.disputed.get(item.id!)!))
      .map(({ id }) => id!),
    picked:
      cut === null || names === null || picked?.id !== ids[0]
        ? null
        : pickedOf(model, cut, names, picked!.parts ?? []),
    palette: DEFAULT_PALETTE.map((fallback, i) => {
      const own = setting(paletteSetting(i));
      return { value: paletteColor(i), colour: isFillColor(own) ? own : fallback };
    }),
  };
}

/** A property of a layer over the maps selected: the first's, and whether they differ. */
export function layerValue(
  { models, cuts }: Pick<MapPanelState, "models"> & Partial<Pick<MapPanelState, "cuts">>,
  layer: LayerName,
  property: string,
): { readonly value: Json; readonly isMixed: boolean } {
  const values = models.map((model, i) => {
    // The sources say whether they are named, and not the colour set.
    if (layer === "credit" && property === "on")
      return isCreditOn(model, cuts?.[i] ?? { sources: [] });
    const values = layersOf(model, themeOf(model.theme))[layer] as unknown as Record<
      string,
      Json
    >;
    return values[property] ?? null;
  });
  return {
    value: values[0]!,
    isMixed: values.some((value) => JSON.stringify(value) !== JSON.stringify(values[0])),
  };
}

/**
 * What is to be known of a note on the map (notes.ts): the credit a source asks for
 * where it is turned off; and that no scale is drawn, since the map has none that is
 * right all over. Null: nothing.
 */
export function noteAbout(
  { model, cut }: Pick<MapPanelState, "model" | "cut">,
  layer: LayerName,
): { readonly message: Label; readonly values?: MessageValues } | null {
  if (cut === null) return null;
  if (layer === "credit" && !isCreditOn(model, cut)) {
    const asking = sourcesOf(model, cut).filter(({ required }) => required);
    if (asking.length === 0) return null;
    return {
      message: mapLabel("credit.elsewhere"),
      values: { credit: creditText(asking) },
    };
  }
  if (layer === "scale" && layersOf(model, themeOf(model.theme)).scale.on)
    return evenScale(cut) === null ? { message: mapLabel("scale.uneven") } : null;
  return null;
}

/** Whether the user has changed something of a layer. */
export const isOwnLayer = (
  { models }: Pick<MapPanelState, "models">,
  layer: LayerName,
): boolean => models.some((model) => model.layers[layer] !== undefined);

/** Whether some layer has a colour of the user's own. */
export const hasOwnColours = ({ models }: Pick<MapPanelState, "models">): boolean =>
  models.some((model) => ownColours(model).length > 0);

/** The set of borders before every disputed area was marked, by map: where the box goes back to. */
const setsBefore = new Map<ElementId, string>();

/** The layers that have letters, or the symbols beside them. */
const SIZED = [
  "countryNames",
  "seaNames",
  "placeNames",
  "places",
  "regionNames",
  "provinceNames",
  "lakeNames",
  "riverNames",
] as const satisfies readonly LayerName[];

const sizesOf = (size: number): Record<string, number> =>
  Object.fromEntries(SIZED.map((layer) => [`${layer}/size`, size]));

/** What the panel does. Each change is one command, one undo step. */
export class MapPanelActions {
  readonly #context: () => CommandContext;

  constructor(context: () => CommandContext) {
    this.#context = context;
  }

  #run(command: string, args: unknown): boolean {
    this.clearPreview();
    try {
      this.#context().run(command, args);
      return true;
    } catch {
      // Refused: the map was locked or taken away meanwhile. The panel shows what is.
      return false;
    }
  }

  changeView(ids: readonly ElementId[]): void {
    this.#run(MAP_COMMANDS.changeView, { ids });
  }

  /** The map gets the data there is now. */
  updateData(ids: readonly ElementId[]): void {
    this.#run(MAP_COMMANDS.updateData, { ids });
  }

  /** What there is to fetch for a map; null where that cannot be told. */
  async planFiner(id: ElementId, about: FinerWanted): Promise<FinerPlan | null> {
    const request = finerRequest(this.#context(), id, about);
    if (request === null) return null;
    try {
      return await mapMaker().planFiner(request);
    } catch (error) {
      console.error(error);
      return null;
    }
  }

  /** The user has read what is fetched and from whom, and said yes. */
  fetchFiner(id: ElementId, what: FinerWanted): boolean {
    return this.#run(MAP_COMMANDS.fetchFiner, { ids: [id], ...what });
  }

  /** The map gets the data, or the heights, that come with the program again. */
  useOwn(id: ElementId, what: "detailsFrom" | "heightsFrom"): boolean {
    return this.#run(MAP_COMMANDS.useFiner, { id, [what]: null });
  }

  /** The tool that puts places on the map. */
  addPlaces(): void {
    this.#context().services.tools.pick(PLACE_TOOL);
  }

  /** Towns of the map as places of their own. */
  ownPlaces(id: ElementId, parts: readonly string[]): boolean {
    return this.#run(MAP_COMMANDS.ownPlaces, { id, parts });
  }

  pickAreas(ids: readonly ElementId[]): void {
    this.#run(MAP_COMMANDS.pickAreas, { ids });
  }

  setTheme(ids: readonly ElementId[], theme: string): boolean {
    return this.#run(MAP_COMMANDS.setTheme, { ids, theme });
  }

  setLayer(
    ids: readonly ElementId[],
    layer: LayerName,
    values: { readonly [property: string]: Json },
  ): boolean {
    return this.#run(MAP_COMMANDS.setLayer, { ids, layer, values });
  }

  /** One shape of what is picked. */
  makeArea(ids: readonly ElementId[]): boolean {
    return this.#run(MAP_COMMANDS.makeArea, { ids });
  }

  /** The tool that draws a shape on the map. */
  drawArea(ids: readonly ElementId[]): void {
    this.#run(MAP_COMMANDS.drawArea, { ids });
  }

  /** Takes away all the user has changed of a layer. */
  resetLayer(state: MapPanelState, layer: LayerName): boolean {
    const own = new Set(
      state.models.flatMap((model) => Object.keys(model.layers[layer] ?? {})),
    );
    return this.setLayer(
      state.ids,
      layer,
      Object.fromEntries([...own].map((property) => [property, null])),
    );
  }

  /** Takes away all the user has changed of some layers. */
  resetLayers({ ids, models }: MapPanelState, layers: readonly LayerName[]): boolean {
    const own = models.flatMap((model) =>
      layers.flatMap((layer) =>
        Object.keys(model.layers[layer] ?? {}).map((key) => [`${layer}/${key}`, null]),
      ),
    );
    return this.#run(MAP_COMMANDS.setLayers, { ids, entries: Object.fromEntries(own) });
  }

  /** How large the names are written: all of them, where they are alike. */
  nameSize({ models }: MapPanelState): {
    readonly value: number;
    readonly isMixed: boolean;
  } {
    const sizes = models.flatMap((model) => {
      const look = layersOf(model, themeOf(model.theme));
      return SIZED.map((layer) => look[layer].size);
    });
    return { value: sizes[0]!, isMixed: sizes.some((size) => size !== sizes[0]) };
  }

  /** Writes all names, and the towns' symbols, larger or smaller. */
  sizeNames(ids: readonly ElementId[], size: number): boolean {
    return this.#run(MAP_COMMANDS.setLayers, { ids, entries: sizesOf(size) });
  }

  setLanguage(ids: readonly ElementId[], language: string): boolean {
    return this.#run(MAP_COMMANDS.setLanguage, { ids, language });
  }

  rename(id: ElementId, part: string, text: string | null): boolean {
    return this.#run(MAP_COMMANDS.rename, { id, part, text });
  }

  hideNames(id: ElementId, parts: readonly string[]): boolean {
    return this.#run(MAP_COMMANDS.hideNames, { id, parts });
  }

  /** Names as the map has them. */
  resetNames(ids: readonly ElementId[], parts: readonly string[]): boolean {
    return this.#run(MAP_COMMANDS.resetNames, { ids, parts });
  }

  /** Shows all that is hidden again. */
  showNames(ids: readonly ElementId[]): boolean {
    return this.#run(MAP_COMMANDS.resetNames, { ids, onlyHidden: true });
  }

  colour(id: ElementId, parts: readonly string[], fill: Json): boolean {
    return this.#run(MAP_COMMANDS.colourAreas, { id, parts, fill });
  }

  /**
   * Shows areas in one way. What is chosen is taken away again where it is
   * what the set has, so that the area follows the set from then on.
   */
  place(state: MapPanelState, parts: readonly string[], placing: Placing): boolean {
    const { model, names } = state;
    const isSets = parts.every((id) => {
      const item = names?.item(id);
      return item !== undefined && isAsSet(model, item, placing);
    });
    return this.#run(MAP_COMMANDS.placeAreas, {
      id: state.ids[0],
      parts,
      placing: isSets ? null : placing,
    });
  }

  /** Every area as the set has it. */
  dropPlacings({ ids, model }: MapPanelState): boolean {
    return this.#run(MAP_COMMANDS.placeAreas, {
      id: ids[0],
      parts: [...model.disputed.keys()],
      placing: null,
    });
  }

  follow(ids: readonly ElementId[], recognition: string): boolean {
    return this.#run(MAP_COMMANDS.setRecognition, { ids, recognition });
  }

  /** Marks every disputed area, or goes back to the set there was. */
  markAll({ ids, model }: MapPanelState, isMarked: boolean): boolean {
    const [id] = ids;
    if (isMarked) setsBefore.set(id!, model.recognition);
    return this.follow(
      ids,
      isMarked ? ALL_MARKED : (setsBefore.get(id!) ?? DEFAULT_RECOGNITION),
    );
  }

  /** Picks an area by its id, as a click on it does; null lets go of those there are. */
  pick(state: MapPanelState, part: string | null): void {
    const ctx = this.#context();
    const [selected] = ctx.services.selection.get();
    const element = selected === undefined ? null : pickableIn(ctx, selected);
    if (element !== null && element.id === state.ids[0]) pickPart(ctx, element, part);
  }

  // -------------------------------------------------------------------------
  // A colour or a slider being dragged: shown, and written when it is let go
  // -------------------------------------------------------------------------

  /** Shows a layer's properties without writing them. */
  previewLayer(
    state: MapPanelState,
    layer: LayerName,
    property: string,
    value: Json,
  ): void {
    this.#preview(state.ids, "layers", { [`${layer}/${property}`]: value });
  }

  previewNameSize(state: MapPanelState, size: number): void {
    this.#preview(state.ids, "layers", sizesOf(size));
  }

  previewAreas(state: MapPanelState, parts: readonly string[], fill: Json): void {
    this.#preview(
      state.ids,
      "areas",
      Object.fromEntries(parts.map((part) => [part, { fill }])),
    );
  }

  #preview(
    ids: readonly ElementId[],
    key: string,
    entries: { readonly [entry: string]: Json },
  ): void {
    const ctx = this.#context();
    ctx.services.preview.show(
      Object.fromEntries(
        ids.map((id) => {
          const shared = readData(ctx, id)[key] as { entries?: object } | undefined;
          const all = { ...shared?.entries, ...entries };
          return [id, { data: { [key]: { $y: "map", entries: all } } as never }];
        }),
      ),
    );
    this.#isPreviewing = true;
  }

  #isPreviewing = false;

  /** Nothing is dragged any more. */
  clearPreview(): void {
    if (!this.#isPreviewing) return;
    this.#isPreviewing = false;
    this.#context().services.preview.clear();
  }
}
