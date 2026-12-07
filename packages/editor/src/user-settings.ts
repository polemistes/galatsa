// SPDX-License-Identifier: GPL-3.0-or-later

// The user's settings: choices that belong to the person using the program,
// not to the presentation (how the wheel navigates, whether the camera may
// move), remembered in the browser. A presentation's own settings are in the
// document; these are not.
//
// Every setting is declared once (`choiceSetting`, `booleanSetting`,
// `numberSetting`) with its key and its default, and read and written through
// `UserSettings`. A stored value that is not one the setting accepts reads as
// the default. All settings are kept together as one JSON object under one
// key of localStorage; where localStorage cannot be used, they last for the
// session. The language is remembered by the translations
// (@galatsa/i18n, `browserLocaleStorage`), not here.

import type { Json } from "@galatsa/core";
import type { Mode } from "@galatsa/extension-api";
import type { MotionPreference } from "@galatsa/extension-api/editing";
import { NAVIGATIONS, type Navigation } from "@galatsa/player";

/** One setting: its key in the store, its default, and what it accepts. */
export interface UserSetting<T> {
  readonly key: string;
  readonly fallback: T;
  /** The value, if `stored` is one this setting accepts; otherwise undefined. */
  read(stored: unknown): T | undefined;
}

/** A setting that is one of a list of strings. */
export function choiceSetting<T extends string>(
  key: string,
  choices: readonly T[],
  fallback: T,
): UserSetting<T> & { readonly choices: readonly T[] } {
  return {
    key,
    fallback,
    choices,
    read: (stored) => choices.find((choice) => choice === stored),
  };
}

/** A setting that is on or off. */
export function booleanSetting(key: string, fallback: boolean): UserSetting<boolean> {
  return {
    key,
    fallback,
    read: (stored) => (typeof stored === "boolean" ? stored : undefined),
  };
}

/** A number within bounds; a stored number outside them is brought within. */
export function numberSetting(
  key: string,
  fallback: number,
  min: number,
  max: number,
): UserSetting<number> {
  return {
    key,
    fallback,
    read: (stored) =>
      typeof stored === "number" && Number.isFinite(stored)
        ? Math.min(max, Math.max(min, stored))
        : undefined,
  };
}

/**
 * How the wheel moves the view: "mouse" (the wheel zooms) or "trackpad" (two
 * fingers move the view, and a pinch or Ctrl with the wheel zooms). The
 * program does not guess which the user has.
 */
export const NAVIGATION_SETTING = choiceSetting<Navigation>(
  "navigation",
  NAVIGATIONS,
  "mouse",
);

/**
 * Whether the camera may move: follow the system's "reduce motion", never
 * move, or move even if the system asks for reduced motion.
 */
export const MOTION_SETTING = choiceSetting<MotionPreference>(
  "motion",
  ["system", "reduce", "allow"],
  "system",
);

/**
 * Quick or advanced mode (docs/adr/0047): which tools, commands and fields
 * the program offers. The user's choice, not the presentation's: what is set
 * in advanced mode stays set in quick mode, only its controls are not shown.
 * A `mode` in the page's address chooses for that page without storing.
 */
export const MODE_SETTING = choiceSetting<Mode>(
  "editor.shell.mode",
  ["quick", "advanced"],
  "quick",
);

/**
 * Whether guides show and elements snap to each other while they are moved,
 * resized or drawn (docs/adr/0025). Holding Mod during a drag turns them off
 * for that moment. Under the key of the editor's canvas extension
 * ("editor.canvas", background.ts), whose command switches it.
 */
export const GUIDES_SETTING = booleanSetting("editor.canvas.guides", true);

/**
 * Whether the rulers show along the top and left of the canvas, and with
 * them the guides the user drags out of them (docs/adr/0060). Only in
 * advanced mode. Switched by the canvas extension's command (guide-commands.ts).
 */
export const RULERS_SETTING = booleanSetting("editor.canvas.rulers", true);

/**
 * Whether the grid shows, and elements snap to it (docs/adr/0060). Only in
 * advanced mode.
 */
export const GRID_SETTING = booleanSetting("editor.canvas.grid", false);

/**
 * Whether an empty canvas offers the quick guide (docs/adr/0029). Set to
 * false once the user has opened the guide or turned the offer down.
 */
export const GUIDE_OFFER_SETTING = booleanSetting("editor.guide.offer", true);

/** A list of distinct strings, such as ids; anything else in the list is left out. */
export function stringListSetting(
  key: string,
  fallback: readonly string[] = [],
): UserSetting<readonly string[]> {
  return {
    key,
    fallback,
    read: (stored) =>
      Array.isArray(stored)
        ? [...new Set(stored.filter((item): item is string => typeof item === "string"))]
        : undefined,
  };
}

/** An object of strings by string key; any other entry is left out. */
export function stringRecordSetting(
  key: string,
): UserSetting<{ readonly [key: string]: string }> {
  return {
    key,
    fallback: {},
    read: (stored) =>
      stored !== null && typeof stored === "object" && !Array.isArray(stored)
        ? Object.fromEntries(
            Object.entries(stored).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          )
        : undefined,
  };
}

/**
 * The tool last used in each group of tools that is one button in advanced
 * mode (the shapes), by the toolbar's group key, so the button shows it
 * again (docs/adr/0047).
 */
export const LAST_TOOLS_SETTING = stringRecordSetting("toolbar.lastTools");

/**
 * The sections of the properties panel folded away in advanced mode
 * (docs/adr/0047), by `<element type>` or `<element type>/<section label>`.
 */
export const FOLDED_SECTIONS_SETTING = stringListSetting("properties.folded");

/** The narrowest and widest a side column of the editor may be, in CSS pixels. */
export const PANEL_MIN_WIDTH = 200;
export const PANEL_MAX_WIDTH = 560;

/** The width of the column at the start of the line (the path panel), in CSS pixels. */
export const START_PANEL_WIDTH_SETTING = numberSetting(
  "panels.startWidth",
  280,
  PANEL_MIN_WIDTH,
  PANEL_MAX_WIDTH,
);

/** The width of the properties column at the end of the line, in CSS pixels. */
export const END_PANEL_WIDTH_SETTING = numberSetting(
  "panels.endWidth",
  272,
  PANEL_MIN_WIDTH,
  PANEL_MAX_WIDTH,
);

/**
 * The panels of the start column the user folded away to a narrow edge (by
 * panel id). A panel not listed is shown.
 */
export const FOLDED_PANELS_SETTING = stringListSetting("panels.folded");

/**
 * A setting of an extension, by its key, as the settings service gives it:
 * any JSON value is accepted, and the extension reads it as it needs.
 */
export function rawSetting(key: string): UserSetting<Json | undefined> {
  return { key, fallback: undefined, read: (stored) => stored as Json | undefined };
}

/** Where the settings are kept: one text, the JSON object of all of them. */
export interface SettingsStorage {
  /** The stored text, or null if there is none or it cannot be read. */
  read(): string | null;
  /** Stores the text. Must not throw. */
  write(text: string): void;
  /**
   * Calls `changed` when the text is changed from elsewhere (another tab or
   * window of the program); returns how to stop. Optional: storage only this
   * program writes need not have it.
   */
  watch?(changed: () => void): () => void;
}

/** Key under which the settings are kept in localStorage. */
export const SETTINGS_STORAGE_KEY = "galatsa.settings";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Storage that lives as long as the object: for tests, and where nothing else works. */
export function memorySettingsStorage(initial: string | null = null): SettingsStorage {
  let text = initial;
  return {
    read: () => text,
    write: (next) => {
      text = next;
    },
  };
}

/**
 * The browser's localStorage. It may be missing or throw (private browsing,
 * blocked site data, a full quota); the settings then last for the session.
 */
export function browserSettingsStorage(
  key: string = SETTINGS_STORAGE_KEY,
): SettingsStorage {
  const fallback = memorySettingsStorage();
  const storage = (): StorageLike | undefined => {
    try {
      return (globalThis as { localStorage?: StorageLike }).localStorage;
    } catch {
      return undefined;
    }
  };
  return {
    read() {
      try {
        const text = storage()?.getItem(key);
        if (typeof text === "string") return text;
      } catch {
        // The copy kept for the session, below.
      }
      return fallback.read();
    },
    write(text) {
      fallback.write(text);
      try {
        storage()?.setItem(key, text);
      } catch {
        // Kept for the session only.
      }
    },
    watch(changed) {
      // The browser tells the other tabs and windows of the same site when
      // one of them writes localStorage (never the one that wrote).
      const target = globalThis as {
        addEventListener?: (
          type: string,
          listener: (event: StorageEventLike) => void,
        ) => void;
        removeEventListener?: (
          type: string,
          listener: (event: StorageEventLike) => void,
        ) => void;
      };
      const listener = (event: StorageEventLike): void => {
        // A null key: the whole storage was cleared.
        if (event.key === key || event.key === null) changed();
      };
      target.addEventListener?.("storage", listener);
      return () => target.removeEventListener?.("storage", listener);
    },
  };
}

interface StorageEventLike {
  readonly key: string | null;
}

/**
 * The user's settings, read and written through their declarations. Several
 * tabs of the program share them: a change is written over what is stored
 * now (read, changed, written), so it does not undo another tab's change,
 * and a change made in another tab is taken in at once.
 */
export class UserSettings {
  readonly #storage: SettingsStorage;
  #values: Record<string, unknown>;
  readonly #listeners = new Set<() => void>();
  #version = 0;
  readonly #stopWatching: () => void;

  constructor(storage: SettingsStorage = memorySettingsStorage()) {
    this.#storage = storage;
    this.#values = UserSettings.#parse(storage.read());
    this.#stopWatching = storage.watch?.(() => this.#reload()) ?? (() => {});
  }

  /** The stored settings changed elsewhere: take them in. */
  #reload(): void {
    const next = UserSettings.#parse(this.#storage.read());
    if (JSON.stringify(next) === JSON.stringify(this.#values)) return;
    this.#values = next;
    this.#changed();
  }

  #changed(): void {
    this.#version++;
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (error) {
        console.error(error);
      }
    }
  }

  static #parse(text: string | null): Record<string, unknown> {
    if (text === null) return {};
    try {
      const value: unknown = JSON.parse(text);
      return value !== null && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  /** Increases on every change. */
  get version(): number {
    return this.#version;
  }

  get<T>(setting: UserSetting<T>): T {
    return setting.read(this.#values[setting.key]) ?? setting.fallback;
  }

  /** Stores a value the setting accepts (anything else is refused) and tells listeners. */
  set<T>(setting: UserSetting<T>, value: T): void {
    const accepted = setting.read(value);
    if (accepted === undefined) throw new Error(`Not a value of "${setting.key}"`);
    // What is stored now, with this one value changed: the other values may
    // have been changed by another tab since they were read.
    const stored = UserSettings.#parse(this.#storage.read());
    const before = this.#values;
    this.#values = { ...stored, [setting.key]: accepted };
    this.#storage.write(JSON.stringify(this.#values));
    if (JSON.stringify(before) !== JSON.stringify(this.#values)) this.#changed();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Stops following changes made in other tabs. */
  dispose(): void {
    this.#stopWatching();
    this.#listeners.clear();
  }
}
