// SPDX-License-Identifier: GPL-3.0-or-later

// What the panel for choosing a map's view does, without Svelte
// (docs/adr/0074-inserting-a-map.md), so it can be tested in Node: the search
// as it is typed, and Enter, which may come before the answer does.

import type { Label } from "@galatsa/extension-api";
import type { CommandContext } from "@galatsa/extension-api/editing";
import type { I18n, MessageValues } from "@galatsa/i18n";
import { createSubscriber } from "svelte/reactivity";
import type * as Y from "yjs";
import { chooserOf } from "./chooser.ts";
import type { FoundPlace } from "./make/search.ts";
import type { QuickKey } from "./make/quick.ts";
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

/** A translation that follows the user's choice of language in a Svelte component. */
export function translator(
  i18n: I18n,
): (key: Label, values?: MessageValues) => string {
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

export interface SearchState {
  /** What is written in the field. */
  readonly text: string;
  readonly places: readonly FoundPlace[];
  /** The place the arrow keys have come to. */
  readonly active: number;
  /** The list is shown: something was written since a place was chosen. */
  readonly isOpen: boolean;
  /** What was written is no place's name. */
  readonly isMissing: boolean;
  /** The map data could not be read. */
  readonly hasFailed: boolean;
}

const NOTHING: SearchState = {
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
  readonly #changed: () => void;
  #state = NOTHING;
  /** The answer to what is written now. */
  #answer: Promise<void> = Promise.resolve();
  #asked = 0;

  constructor(doc: Y.Doc, changed: () => void) {
    this.#doc = doc;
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
      this.#set({ ...NOTHING, text });
      return;
    }
    // The list stays as it was until the answer comes: it would flicker.
    this.#set({ text, isOpen: true, isMissing: false, hasFailed: false });
    const chooser = chooserOf(this.#doc);
    this.#answer = (chooser?.search(text) ?? Promise.resolve([])).then(
      (places) => {
        if (asked === this.#asked)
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
  async choose(place: FoundPlace): Promise<void> {
    this.#asked++;
    this.#set({ ...NOTHING, text: place.name });
    try {
      await chooserOf(this.#doc)?.choose(place);
    } catch {
      this.#set({ hasFailed: true });
    }
  }

  async chooseQuick(key: QuickKey, name: string): Promise<void> {
    this.#asked++;
    this.#set(NOTHING);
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
    this.#set(NOTHING);
  }
}

/** What a place is, in words: "town in Georgia". */
export function placeText(
  t: (key: Label, values?: MessageValues) => string,
  { kind, in: where }: FoundPlace,
): string {
  const what = t(mapLabel(`kind.${kind}`));
  return where === undefined ? what : t(mapLabel("kind.in"), { kind: what, place: where });
}
