// SPDX-License-Identifier: GPL-3.0-or-later

// What the panel for choosing a map's view does, without Svelte
// (docs/adr/0074-inserting-a-map.md), so it can be tested in Node: the search
// as it is typed, and Enter, which may come before the answer does.

import type { Json } from "@galatsa/core";
import type { Label } from "@galatsa/extension-api";
import type { CommandContext, Control } from "@galatsa/extension-api/editing";
import type { I18n, MessageValues } from "@galatsa/i18n";
import type { Component } from "svelte";
import { createSubscriber } from "svelte/reactivity";
import type * as Y from "yjs";
import { FOUND_PLACES, chooserOf } from "./chooser.ts";
import type { FoundPlace } from "./make/search.ts";
import type { QuickKey } from "./make/quick.ts";
import en from "./messages/en.ts";
import nb from "./messages/nb.ts";
import { PROJECTIONS } from "./model.ts";
import { mapLabel } from "./view.ts";

/**
 * What the editor gives a Svelte panel (`PanelProps` of @galatsa/editor),
 * written out here: this package cannot depend on the editor, since the
 * player draws maps and the editor depends on the player.
 */
export interface ViewPanelProps {
  readonly context: CommandContext;
  readonly i18n: I18n;
  focusCanvas(): void;
}

/** The same for the map's own panel, which has the program's controls in it. */
export interface MapPanelProps extends ViewPanelProps {
  readonly Control: Component<{
    readonly id: string;
    readonly control: Control;
    readonly value: Json;
    readonly mixed?: boolean;
    readonly label: string;
    onchange(value: Json): boolean | void;
    onpreview?(value: Json): void;
    oncancel?(): void;
  }>;
}

/** A translation that follows the user's choice of language in a Svelte component. */
export function translator(i18n: I18n): (key: Label, values?: MessageValues) => string {
  const subscribe = createSubscriber((update) => i18n.subscribe(() => update()));
  return (key, values) => {
    subscribe();
    return i18n.t(key, values);
  };
}

export const QUICK_KEYS: readonly QuickKey[] = [
  "world",
  "europe",
  "nordic",
  "africa",
  "asia",
  "north-america",
  "south-america",
  "oceania",
  "antarctica",
];

/** The choices of projection in advanced mode, the program's own first. */
export const PROJECTION_CHOICES = ["auto", ...PROJECTIONS] as const;

/** One of the quick choices, found by its name: the map data has no Nordic countries, nor Africa. */
export interface FoundPart {
  readonly id: string;
  readonly name: string;
  readonly quick: QuickKey;
}
export type Found = FoundPlace | FoundPart;

/** As names are compared: without accents, capitals and signs. */
const plain = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .replaceAll("ø", "o")
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();

/**
 * The places found, with the parts of the world whose names fit in either
 * language: first where it is the very name, else after the likeliest place.
 */
export function withParts(
  text: string,
  places: readonly FoundPlace[],
  t: (key: Label) => string,
): Found[] {
  const written = plain(text);
  const namesOf = (key: QuickKey): string[] => [nb[`quick.${key}`], en[`quick.${key}`]];
  const fits = (key: QuickKey, is: (name: string) => boolean): boolean =>
    namesOf(key).some((name) => is(plain(name)));
  const part = (key: QuickKey): FoundPart => ({
    id: `quick:${key}`,
    name: t(mapLabel(`quick.${key}`)),
    quick: key,
  });
  const exact = QUICK_KEYS.filter((key) => fits(key, (name) => name === written));
  const begun = QUICK_KEYS.filter(
    (key) => !exact.includes(key) && fits(key, (name) => name.startsWith(written)),
  );
  // The data has some of them as well, as landscapes: once is enough.
  const others = places.filter(
    ({ kind, name }) =>
      kind !== "region" ||
      ![...exact, ...begun].some((key) => fits(key, (own) => own === plain(name))),
  );
  return [
    ...exact.map(part),
    ...others.slice(0, 1),
    ...begun.map(part),
    ...others.slice(1),
  ].slice(0, FOUND_PLACES);
}

export interface SearchState<Place = Found> {
  /** What is written in the field. */
  readonly text: string;
  readonly places: readonly Place[];
  /** The place the arrow keys have come to. */
  readonly active: number;
  /** The list is shown: something was written since a place was chosen. */
  readonly isOpen: boolean;
  /** What was written is no place's name. */
  readonly isMissing: boolean;
  /** The map data could not be read. */
  readonly hasFailed: boolean;
}

/** Nothing is written. */
export const EMPTY_SEARCH: SearchState<never> = {
  text: "",
  places: [],
  active: 0,
  isOpen: false,
  isMissing: false,
  hasFailed: false,
};

/** The search field of the panel, for the chooser that is open in a document. */
export class PlaceSearch {
  readonly #doc: Y.Doc;
  readonly #t: (key: Label) => string;
  readonly #changed: () => void;
  #state: SearchState = EMPTY_SEARCH;
  /** The answer to what is written now. */
  #answer: Promise<void> = Promise.resolve();
  #asked = 0;

  constructor(doc: Y.Doc, t: (key: Label) => string, changed: () => void) {
    this.#doc = doc;
    this.#t = t;
    this.#changed = changed;
  }

  get state(): SearchState {
    return this.#state;
  }

  #set(change: Partial<SearchState>): void {
    this.#state = { ...this.#state, ...change };
    this.#changed();
  }

  /** The text in the field was changed by the user. */
  write(text: string): void {
    const asked = ++this.#asked;
    if (text.trim() === "") {
      this.#set({ ...EMPTY_SEARCH, text });
      return;
    }
    // The list stays as it was until the answer comes: it would flicker.
    this.#set({ text, isOpen: true, isMissing: false, hasFailed: false });
    const chooser = chooserOf(this.#doc);
    this.#answer = (chooser?.search(text) ?? Promise.resolve([])).then(
      (found) => {
        if (asked !== this.#asked) return;
        const places = withParts(text, found, this.#t);
        this.#set({ places, active: 0, isMissing: places.length === 0 });
      },
      () => {
        if (asked === this.#asked) this.#set({ places: [], hasFailed: true });
      },
    );
  }

  /** An arrow key in the list. */
  step(by: number): void {
    const { places, active } = this.#state;
    if (places.length === 0) return;
    this.#set({ active: (active + by + places.length) % places.length });
  }

  /**
   * Shows a place on the map, or makes a map with it. The field then has the
   * place's name, and Enter in it is the end.
   */
  async choose(place: Found): Promise<void> {
    this.#asked++;
    this.#set({ ...EMPTY_SEARCH, text: place.name });
    try {
      const chooser = chooserOf(this.#doc);
      if ("quick" in place) await chooser?.chooseQuick(place.quick, place.name);
      else await chooser?.choose(place);
    } catch {
      this.#set({ hasFailed: true });
    }
  }

  async chooseQuick(key: QuickKey, name: string): Promise<void> {
    this.#asked++;
    this.#set(EMPTY_SEARCH);
    try {
      await chooserOf(this.#doc)?.chooseQuick(key, name);
    } catch {
      this.#set({ hasFailed: true });
    }
  }

  /**
   * Enter in the field: the place the list has come to, and done. It may come
   * before the answer to what is written: it is waited for, and it is the
   * place that is taken, not one of the list before it. With nothing written
   * since the last place was chosen, only done. Whether it is.
   */
  async enter(): Promise<boolean> {
    if (this.#state.isOpen) {
      const { text } = this.#state;
      await this.#answer;
      // More was written meanwhile: that Enter was for something else.
      if (this.#state.text !== text) return false;
      const { places, active } = this.#state;
      const place = places[active];
      if (place === undefined) return false;
      await this.choose(place);
      if (this.#state.hasFailed) return false;
    }
    const chooser = chooserOf(this.#doc);
    if (chooser === null) return false;
    // A map that is not there yet, and no place to show: the world.
    if (chooser.map === null) {
      await this.chooseQuick("world", "");
      return false;
    }
    chooser.finish();
    return true;
  }

  /** Another map's view is chosen: nothing is written yet. */
  clear(): void {
    this.#asked++;
    this.#set(EMPTY_SEARCH);
  }
}

/** What a place is, in words: "town in Georgia". */
export function placeText(
  t: (key: Label, values?: MessageValues) => string,
  place: Found | { readonly at: unknown },
): string {
  // Coordinates say it themselves.
  if ("at" in place) return "";
  if ("quick" in place) return t(mapLabel("kind.part"));
  const { kind, in: where } = place;
  const what = t(mapLabel(`kind.${kind}`));
  return where === undefined
    ? what
    : t(mapLabel("kind.in"), { kind: what, place: where });
}
