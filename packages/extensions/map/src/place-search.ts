// SPDX-License-Identifier: GPL-3.0-or-later

// What the panel of the tool that puts places on a map does, without Svelte
// (docs/adr/0082-places-and-pins.md): which map it is for, the towns found while a
// name is written, coordinates in advanced mode, and putting one on the map.

import type { ElementId } from "@galatsa/core";
import type { Label } from "@galatsa/extension-api";
import type { CommandContext } from "@galatsa/extension-api/editing";
import { MAP_COMMANDS, mapOf } from "./commands.ts";
import { FOUND_PLACES } from "./chooser.ts";
import { readCoordinates } from "./coordinates.ts";
import type { FoundPlace } from "./make/search.ts";
import { elementsNow, mapFrameAround, mapIn } from "./on-map.ts";
import { type Geo } from "./pin.ts";
import { pointOnMap, type AddPlaceArgs } from "./place-commands.ts";
import { nextSymbol } from "./symbol-choice.ts";
import { mapLabel } from "./view.ts";
import { mapMaker } from "./workshop.ts";
import { EMPTY_SEARCH, type SearchState } from "./view-panel.ts";

/** How many are asked for, to have enough towns among them. */
const ASKED_FOR = 40;

/** The coordinates that were written. */
export interface FoundPoint {
  readonly id: "coordinates";
  readonly name: string;
  readonly at: Geo;
}
export type FoundTown = FoundPlace | FoundPoint;

/**
 * The frame whose map a place that is looked up goes on: the one that is selected, or
 * that what is selected lies on; else the one that is seen the most of. Null for none.
 */
export function placeTarget(ctx: CommandContext): ElementId | null {
  const { selection, scene, camera } = ctx.services;
  const now = elementsNow(ctx);
  const [first] = selection.get();
  const own = mapOf(ctx, selection.get())?.frame;
  if (own != null) return own;
  if (first !== undefined) {
    const under = mapFrameAround(now, first);
    if (under !== null) return under;
  }
  const seen = camera.viewport();
  let best: { readonly id: ElementId; readonly area: number } | null = null;
  for (const id of scene.elementsIn(seen, "touching")) {
    if (mapIn(now, id) === null) continue;
    const at = scene.bounds(id);
    if (at === null) continue;
    const w = Math.min(at.x + at.w, seen.x + seen.w) - Math.max(at.x, seen.x);
    const h = Math.min(at.y + at.h, seen.y + seen.h) - Math.max(at.y, seen.y);
    if (w > 0 && h > 0 && w * h > (best?.area ?? 0)) best = { id, area: w * h };
  }
  return best?.id ?? null;
}

/** What happened to the place that was chosen last. */
export interface PlaceNews {
  readonly what: "added" | "outside" | "failed";
  readonly name: string;
}

export class PlaceFinder {
  readonly #context: () => CommandContext;
  readonly #t: (key: Label, values?: { readonly [key: string]: string }) => string;
  readonly #changed: () => void;
  #state: SearchState<FoundTown> = EMPTY_SEARCH;
  #news: PlaceNews | null = null;
  #answer: Promise<void> = Promise.resolve();
  #asked = 0;

  constructor(
    context: () => CommandContext,
    t: (key: Label, values?: { readonly [key: string]: string }) => string,
    changed: () => void,
  ) {
    this.#context = context;
    this.#t = t;
    this.#changed = changed;
    // Read now, so that the first letter finds them.
    mapMaker()
      // i18n-ignore: a search nobody sees, that has the names read and ready
      .search({ text: "a", language: this.#language, limit: 1 })
      .catch(() => {});
  }

  get state(): SearchState<FoundTown> {
    return this.#state;
  }

  get news(): PlaceNews | null {
    return this.#news;
  }

  get #language(): string {
    return this.#context().services.language.locale();
  }

  #set(change: Partial<SearchState<FoundTown>>): void {
    this.#state = { ...this.#state, ...change };
    this.#changed();
  }

  /** Coordinates in words, as the program's language writes numbers. */
  #inWords([longitude, latitude]: Geo): string {
    const { format } = new Intl.NumberFormat(this.#language, {
      maximumFractionDigits: 4,
    });
    return this.#t(mapLabel("place.coordinates"), {
      latitude: format(Math.abs(latitude)),
      longitude: format(Math.abs(longitude)),
      ns: this.#t(mapLabel(latitude < 0 ? "compass.s" : "compass.n")),
      ew: this.#t(mapLabel(longitude < 0 ? "compass.w" : "compass.e")),
    });
  }

  /** The text in the field was changed by the user. */
  write(text: string): void {
    const asked = ++this.#asked;
    this.#news = null;
    if (text.trim() === "") {
      this.#set({ ...EMPTY_SEARCH, text });
      return;
    }
    const at = this.#context().mode === "advanced" ? readCoordinates(text) : null;
    if (at !== null) {
      this.#answer = Promise.resolve();
      const point: FoundPoint = { id: "coordinates", name: this.#inWords(at), at };
      this.#set({ ...EMPTY_SEARCH, text, isOpen: true, places: [point] });
      return;
    }
    // The list stays as it was until the answer comes: it would flicker.
    this.#set({ text, isOpen: true, isMissing: false, hasFailed: false });
    this.#answer = mapMaker()
      .search({ text, language: this.#language, limit: ASKED_FOR })
      .then(
        ({ found }) => {
          if (asked !== this.#asked) return;
          const towns = this.#nearestFirst(found.filter(({ kind }) => kind === "town"));
          this.#set({
            places: towns.slice(0, FOUND_PLACES),
            active: 0,
            isMissing: towns.length === 0,
          });
        },
        () => {
          if (asked === this.#asked) this.#set({ places: [], hasFailed: true });
        },
      );
  }

  /** Those that are on the map come before the others: York is in England on a map of it. */
  #nearestFirst(towns: readonly FoundPlace[]): FoundPlace[] {
    const ctx = this.#context();
    const frame = placeTarget(ctx);
    const isOn = ({ box: [x, y] }: FoundPlace): boolean =>
      frame !== null && pointOnMap(ctx, frame, [x, y]) !== null;
    const on = new Set(towns.filter(isOn));
    return [...on, ...towns.filter((town) => !on.has(town))];
  }

  /** An arrow key in the list. */
  step(by: number): void {
    const { places, active } = this.#state;
    if (places.length > 0)
      this.#set({ active: (active + by + places.length) % places.length });
  }

  /** Puts one on the map, where it is. The field is then empty, for the next. */
  choose(place: FoundTown): void {
    this.#asked++;
    const ctx = this.#context();
    const frame = placeTarget(ctx);
    if (frame === null) return;
    const isPoint = "at" in place;
    const at: Geo = isPoint ? place.at : [place.box[0], place.box[1]];
    if (pointOnMap(ctx, frame, at) === null) {
      this.#news = { what: "outside", name: place.name };
      this.#set({ isOpen: false });
      return;
    }
    const args: AddPlaceArgs = {
      frame,
      at,
      ...nextSymbol(ctx.doc),
      ...(isPoint ? {} : { name: place.name, town: place.id }),
    };
    try {
      ctx.run(MAP_COMMANDS.addPlace, args);
      this.#news = { what: "added", name: place.name };
    } catch {
      this.#news = { what: "failed", name: place.name };
    }
    this.#set(EMPTY_SEARCH);
  }

  /** Enter in the field, which may come before the answer to what is written: it is waited for. */
  async enter(): Promise<void> {
    if (!this.#state.isOpen) return;
    const { text } = this.#state;
    await this.#answer;
    if (this.#state.text !== text) return;
    const place = this.#state.places[this.#state.active];
    if (place !== undefined) this.choose(place);
  }
}
