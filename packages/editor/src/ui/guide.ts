// SPDX-License-Identifier: GPL-3.0-or-later

// The quick guide (docs/adr/0029): the canvas, paths and presenting, in a
// few minutes' reading. Its text is in the editor's message files; the keys
// it names are not written there but read where the program reads them, so
// that the guide says what the keys are now:
//
// - commands and tools: the keyboard map of the current mode (the command
//   registry), the first shortcut each one kept, as the toolbar shows it;
// - presenting: the player's own key table (`keyAction`);
// - the few keys that are no command: the editor's own (Space held moves the
//   canvas), a modifier with the mouse, and the path panel's Alt and an arrow.
//
// A line whose command or tool is not there (its extension is not loaded)
// is left out, rather than naming a key that does nothing. What moves the
// canvas and what zooms depends on the user's setting "Navigation" (E25),
// so the lines for that follow it.
//
// Plain TypeScript over the editor, tested in Node; GuideDialog.svelte draws it.

import type { ContributionId, Shortcut } from "@galatsa/extension-api";
import { keyAction, PLAYER_KEYS, type KeyAction, type Navigation } from "@galatsa/player";
import type { Editor } from "../editor.ts";
import { NAVIGATION } from "../navigation.ts";
import { SHELL } from "../shell-commands.ts";
import { NAVIGATION_SETTING } from "../user-settings.ts";
import { shortcutText } from "./toolbar.ts";
import type { Platform } from "../keymap.ts";

/** One line of the guide: a message, and the keys its placeholders name. */
export interface GuideLine {
  /** The message key, in the editor's namespace ("editor:guide.…"). */
  readonly messageKey: string;
  /** Placeholders that name keys: one or more keys each, as they are marked. */
  readonly keys: { readonly [name: string]: readonly string[] };
  /** Placeholders that name something else of the interface (a button, a setting). */
  readonly names: { readonly [name: string]: string };
}

export interface GuideSection {
  readonly id: "canvas" | "paths" | "present" | "share" | "library" | "app";
  readonly heading: string;
  readonly lines: readonly GuideLine[];
}

export interface GuideModel {
  readonly navigation: Navigation;
  readonly sections: readonly GuideSection[];
}

/** A part of a line as it is shown: text, or a key. */
export type GuidePart = { readonly text: string } | { readonly key: string };

/** Ids the guide names, from extensions the editor does not depend on. */
const IDS = {
  textTool: "galatsa.text/text",
  frameTool: "galatsa.select/frame",
  editPath: "galatsa.routes/edit-path",
  togglePanel: "galatsa.routes/toggle-panel",
  present: "galatsa.routes/present",
  presentFromHere: "galatsa.routes/present-from-here",
  undo: "galatsa.basics/undo",
  redo: "galatsa.basics/redo",
  paste: "galatsa.basics/paste",
} as const;

/** Space held moves the canvas: the editor's own key (`EDITOR_KEYS`, "editor:hand"). */
const HAND_KEY = "Space";
/**
 * The path panel's own keys: Alt and an arrow move the chosen slide
 * (RoutesPanel.svelte, docs/adr/0018); not commands, so not in the map.
 */
const PANEL_MOVE_UP = "Alt+ArrowUp";
const PANEL_MOVE_DOWN = "Alt+ArrowDown";

/**
 * The player's keys the guide names for each action, in the order it names
 * them; each is shown only if the player's key table gives it that action.
 */
const PLAYER_CHOICES: { readonly [action: string]: readonly string[] } = {
  next: ["ArrowRight", "PageDown", " "],
  previous: ["ArrowLeft", "PageUp"],
  back: ["Backspace", "r"],
  overview: ["o"],
  exit: ["Escape"],
};

/** The keys of the player that do `action`, of those the guide names. */
export function playerKeys(action: Exclude<KeyAction, { digit: number }>): string[] {
  const wanted = PLAYER_CHOICES[action] ?? [];
  return wanted.filter((key) => {
    if (!PLAYER_KEYS.includes(key)) return false;
    const got = keyAction({
      key,
      code: "",
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      shiftKey: false,
    });
    return got === action;
  });
}

/** The first shortcut of each command and tool in the current keyboard map. */
function shortcutsOf(editor: Editor): Map<ContributionId, Shortcut> {
  const out = new Map<ContributionId, Shortcut>();
  for (const [shortcut, target] of editor.keymap())
    if (!out.has(target.id)) out.set(target.id, shortcut);
  return out;
}

/** A key of the player or of the editor, as a shortcut `shortcutText` reads. */
function asShortcut(key: string): string {
  if (key === " " || key === "Space") return " ";
  return key;
}

/**
 * The guide now: its sections and lines, with the keys of the current mode,
 * marked as on this platform, and the lines for the user's navigation
 * setting. `t` looks up the editor's messages (key names, button names).
 */
export function guideModel(editor: Editor, t: (key: string) => string): GuideModel {
  const navigation = editor.settings.get(NAVIGATION_SETTING);
  const shortcuts = shortcutsOf(editor);
  const platform: Platform = editor.platform;
  const mark = (shortcut: string): string =>
    shortcutText(asShortcut(shortcut), platform, (key) => t(key));
  /** The key of a command or tool, or undefined when it has none now. */
  const command = (id: string): string[] | undefined => {
    const shortcut = shortcuts.get(id);
    return shortcut === undefined ? undefined : [mark(shortcut)];
  };
  const player = (
    action: Exclude<KeyAction, { digit: number }>,
  ): string[] | undefined => {
    const keys = playerKeys(action).map(mark);
    return keys.length > 0 ? keys : undefined;
  };
  /** A modifier held with the mouse, as it is marked on this platform. */
  const modifier = (name: "Shift" | "Mod"): string => {
    // The modifier alone: `shortcutText` marks the last part as the key.
    const text = shortcutText(`${name}+x`, platform, (key) => t(key));
    return platform.mac ? text.slice(0, -1) : text.slice(0, -2);
  };

  const names = {
    settings: t("editor:settings.open"),
    mouse: t("editor:settings.navigation.mouse"),
    trackpad: t("editor:settings.navigation.trackpad"),
    present: t("editor:present.label"),
    export: t("editor:export.menu"),
    save: t("editor:toolbar.save"),
    library: t("editor:library.open"),
    templates: t("editor:library.templates"),
    templateSave: t("editor:library.templateSave"),
    versions: t("editor:versions.title"),
    reusables: t("editor:reusables.title"),
    // As the notes' window names it (the player's "notes.screen").
    screen: t("editor:guide.app.screenName"),
  };

  /**
   * A line, or null when a key it names is not there now. `keys` maps each
   * placeholder to its keys (undefined: not there).
   */
  const line = (
    message: string,
    keys: { readonly [name: string]: string[] | undefined } = {},
    lineNames: { readonly [name: string]: string } = {},
  ): GuideLine | null => {
    const out: { [name: string]: string[] } = {};
    for (const [name, value] of Object.entries(keys)) {
      if (value === undefined) return null;
      out[name] = value;
    }
    return { messageKey: `editor:${message}`, keys: out, names: lineNames };
  };
  const lines = (...list: (GuideLine | null)[]): GuideLine[] =>
    list.filter((l): l is GuideLine => l !== null);

  const navigationLines =
    navigation === "trackpad"
      ? [
          line(
            "guide.canvas.navigation.trackpad",
            {},
            {
              choice: names.trackpad,
              other: names.mouse,
              settings: names.settings,
            },
          ),
          line("guide.canvas.pan.trackpad"),
          line("guide.canvas.zoom.trackpad", { mod: [modifier("Mod")] }),
        ]
      : [
          line(
            "guide.canvas.navigation.mouse",
            {},
            {
              choice: names.mouse,
              other: names.trackpad,
              settings: names.settings,
            },
          ),
          line("guide.canvas.pan.mouse", { space: [mark(HAND_KEY)] }),
          line("guide.canvas.zoom.mouse", { shift: [modifier("Shift")] }),
        ];

  const canvas = lines(
    ...navigationLines,
    line("guide.canvas.zoomKeys", {
      zoomIn: command(NAVIGATION.zoomIn),
      zoomOut: command(NAVIGATION.zoomOut),
      viewAll: command(NAVIGATION.viewAll),
    }),
    line("guide.canvas.select", { shift: [modifier("Shift")] }),
    line("guide.canvas.text", { tool: command(IDS.textTool) }),
    line("guide.canvas.shapes"),
    line("guide.canvas.images", { paste: command(IDS.paste) }),
    line("guide.canvas.slides"),
    line("guide.canvas.frames", { tool: command(IDS.frameTool) }),
    line("guide.canvas.undo", { undo: command(IDS.undo), redo: command(IDS.redo) }),
    line("guide.canvas.search", { search: command(SHELL.search) }),
  );

  const paths = lines(
    line("guide.paths.what"),
    line("guide.paths.fromView"),
    line("guide.paths.fromSelection"),
    line("guide.paths.editPath", { tool: command(IDS.editPath) }),
    line("guide.paths.panel", { toggle: command(IDS.togglePanel) }),
    line("guide.paths.order", {
      up: [mark(PANEL_MOVE_UP)],
      down: [mark(PANEL_MOVE_DOWN)],
    }),
    line("guide.paths.slide"),
  );

  const present = lines(
    line(
      "guide.present.start",
      { start: command(IDS.present), fromHere: command(IDS.presentFromHere) },
      { present: names.present },
    ),
    line("guide.present.notes", {}, { present: names.present }),
    line("guide.present.next", { next: player("next"), previous: player("previous") }),
    line("guide.present.roam"),
    line("guide.present.back", { back: player("back") }),
    line("guide.present.overview", { overview: player("overview") }),
    line("guide.present.exit", { exit: player("exit") }),
  );

  // Taking it along and sharing it, the library, and the desktop app
  // (F2-19): names of the interface, no keys.
  const share = lines(
    line("guide.share.html", {}, { export: names.export }),
    line("guide.share.formats"),
    line("guide.share.copy"),
    line("guide.share.file", {}, { save: names.save }),
  );

  const library = lines(
    line("guide.library.start", {}, { library: names.library }),
    line(
      "guide.library.templates",
      {},
      { templateSave: names.templateSave, templates: names.templates },
    ),
    line("guide.library.versions", {}, { versions: names.versions }),
    line("guide.library.reusables", {}, { reusables: names.reusables }),
  );

  const app = lines(
    line("guide.app.what"),
    line("guide.app.screens", {}, { present: names.present, screen: names.screen }),
    line("guide.app.portable"),
  );

  return {
    navigation,
    sections: [
      { id: "canvas", heading: "editor:guide.canvas", lines: canvas },
      { id: "paths", heading: "editor:guide.paths", lines: paths },
      { id: "present", heading: "editor:guide.present", lines: present },
      { id: "share", heading: "editor:guide.share", lines: share },
      { id: "library", heading: "editor:guide.library", lines: library },
      { id: "app", heading: "editor:guide.app", lines: app },
    ],
  };
}

/** Markers of a key placeholder in a formatted line: characters of the private use area. */
const OPEN = "\uE000";
const CLOSE = "\uE001";

/**
 * A line as it is shown: its message formatted with the names of the
 * interface, and each key placeholder as one or more keys of their own, in
 * the place the message gives them.
 */
export function guideParts(
  line: GuideLine,
  t: (key: string, values?: { [name: string]: string }) => string,
): GuidePart[] {
  const keyLists: (readonly string[])[] = [];
  const values: { [name: string]: string } = { ...line.names };
  for (const [name, keys] of Object.entries(line.keys)) {
    values[name] = `${OPEN}${keyLists.length}${CLOSE}`;
    keyLists.push(keys);
  }
  const text = t(line.messageKey, values);
  const parts: GuidePart[] = [];
  const marker = new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g");
  let at = 0;
  for (const match of text.matchAll(marker)) {
    if (match.index > at) parts.push({ text: text.slice(at, match.index) });
    const keys = keyLists[Number(match[1])] ?? [];
    // Keys that do the same: "A, B or C", in the language's words.
    keys.forEach((key, i) => {
      if (i > 0)
        parts.push({
          text: i === keys.length - 1 ? t("editor:guide.or") : t("editor:guide.and"),
        });
      parts.push({ key });
    });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}
