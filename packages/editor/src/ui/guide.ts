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
// is left out, rather than naming a key that does nothing. A tool of
// advanced mode is named with its key in quick mode too, from the keyboard
// map of advanced mode: the guide tells what advanced mode has. What moves
// the canvas and what zooms depends on the user's setting "Navigation"
// (E25), so the lines for that follow it.
//
// After the first three parts, one part for each kind of tool of phase 3
// (F3-20): advanced mode, tables and charts, images, shapes and drawing,
// text, fonts and colours, rulers and text sizes, video and sound, other
// programs and Prezi. They name buttons and menus by the messages that the
// interface shows, so a renamed button is renamed here too.
//
// Maps have four parts: the map itself, places and territories on it, a campaign
// step by step, and files, details and sources. What the guide links to is opened
// only when the user presses the link.
//
// Plain TypeScript over the editor, tested in Node; GuideDialog.svelte draws it.

import type { ContributionId, Shortcut } from "@galatsa/extension-api";
import { keyAction, PLAYER_KEYS, type KeyAction, type Navigation } from "@galatsa/player";
import type { Editor } from "../editor.ts";
import { NAVIGATION } from "../navigation.ts";
import { SHELL } from "../shell-commands.ts";
import { NAVIGATION_SETTING } from "../user-settings.ts";
import { shortcutText } from "./toolbar.ts";
import { platformShortcut, type Platform } from "../keymap.ts";

/** One line of the guide: a message, and the keys its placeholders name. */
export interface GuideLine {
  /** The message key, in the editor's namespace ("editor:guide.…"). */
  readonly messageKey: string;
  /** Placeholders that name keys: one or more keys each, as they are marked. */
  readonly keys: { readonly [name: string]: readonly string[] };
  /** Placeholders that name something else of the interface (a button, a setting). */
  readonly names: { readonly [name: string]: string };
  /** Placeholders that name a page of others on the web, opened when the user presses it. */
  readonly links: { readonly [name: string]: GuideLink };
}

export interface GuideLink {
  readonly text: string;
  readonly address: string;
}

export interface GuideSection {
  readonly id:
    | "canvas"
    | "paths"
    | "present"
    | "advanced"
    | "tables"
    | "drawing"
    | "maps"
    | "mapPlaces"
    | "campaign"
    | "mapData"
    | "text"
    | "layout"
    | "media"
    | "import"
    | "prezi"
    | "share"
    | "library"
    | "app";
  readonly heading: string;
  readonly lines: readonly GuideLine[];
  /** The lines are steps, done one after another. */
  readonly isSteps?: boolean;
}

export interface GuideModel {
  readonly navigation: Navigation;
  readonly sections: readonly GuideSection[];
}

/** A part of a line as it is shown: text, a key, or a link. */
export type GuidePart = { readonly text: string } | { readonly key: string } | GuideLink;

/** The collections of old borders the guide tells of (docs/adr/0086), and the maps' own source. */
const CLIOPATRIA: GuideLink = {
  text: "Cliopatria", // i18n-ignore: a name
  address: "https://github.com/Seshat-Global-History-Databank/cliopatria",
};
const HISTORICAL_BASEMAPS: GuideLink = {
  text: "historical-basemaps", // i18n-ignore: a name
  address: "https://github.com/aourednik/historical-basemaps/tree/master/geojson",
};
const NATURAL_EARTH: GuideLink = {
  text: "Natural Earth", // i18n-ignore: a name
  address: "https://www.naturalearthdata.com/",
};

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
  table: "galatsa.table/table",
  chart: "galatsa.chart/chart",
  fromTable: "galatsa.chart/from-table",
  image: "galatsa.image/crop-tool",
  shapePen: "galatsa.shape/pen",
  shapePoints: "galatsa.shape/points",
  elbow: "galatsa.shape/elbow",
  sweep: "galatsa.shape/sweep",
  front: "galatsa.shape/front",
  pen: "galatsa.freehand/pen",
  highlighter: "galatsa.freehand/highlighter",
  eraser: "galatsa.freehand/eraser",
  editStyle: "galatsa.text/edit-style",
  link: "galatsa.text/link",
  underline: "galatsa.text/underline",
  textSizes: "galatsa.routes/toggle-text-sizes",
  media: "galatsa.media/insert",
  toShapes: "galatsa.svg/replace",
  map: "galatsa.map/new-map",
  addToPath: "galatsa.routes/add-visit",
  oneAtATime: "galatsa.routes/show-one-at-a-time",
} as const;

/** Space held moves the canvas: the editor's own key (`EDITOR_KEYS`, "editor:hand"). */
const HAND_KEY = "Space";
/**
 * The path panel's own keys: Alt and an arrow move the chosen slide
 * (RoutesPanel.svelte, docs/adr/0018); not commands, so not in the map.
 */
const PANEL_MOVE_UP = "Alt+ArrowUp";
const PANEL_MOVE_DOWN = "Alt+ArrowDown";
/** Tab goes to the next cell of a table being edited (docs/adr/0048): the table's own key. */
const TABLE_NEXT_CELL = "Tab";
/**
 * Ctrl+K (⌘K) makes a link while a text is edited: the link command's key in
 * a text (`textShortcuts`, docs/adr/0057), not in the keyboard map, where
 * the same key opens the command search.
 */
const LINK_KEY = "Mod+K";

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
  media: ["k"],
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

/**
 * The first shortcut of each command and tool in the keyboard map of
 * advanced mode, made as the editor makes its map (commands first): for the
 * tools that quick mode does not have.
 */
function advancedShortcutsOf(editor: Editor): Map<ContributionId, Shortcut> {
  const out = new Map<ContributionId, Shortcut>();
  const taken = new Set<Shortcut>();
  const add = (raw: Shortcut, id: ContributionId) => {
    const key = platformShortcut(raw, editor.platform);
    if (key === undefined || taken.has(key)) return;
    taken.add(key);
    if (!out.has(id)) out.set(id, key);
  };
  for (const [shortcut, id] of editor.host.commands.shortcuts("advanced").map)
    add(shortcut, id);
  for (const tool of editor.host.tools("advanced"))
    for (const raw of tool.definition.shortcuts ?? []) add(raw, tool.id);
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
export function guideModel(
  editor: Editor,
  t: (key: string, values?: { [name: string]: string }) => string,
): GuideModel {
  const navigation = editor.settings.get(NAVIGATION_SETTING);
  const shortcuts = shortcutsOf(editor);
  let advancedShortcuts: Map<ContributionId, Shortcut> | null = null;
  const platform: Platform = editor.platform;
  const mark = (shortcut: string): string =>
    shortcutText(asShortcut(shortcut), platform, (key) => t(key));
  /** The key of a command or tool, or undefined when it has none now. */
  const command = (id: string): string[] | undefined => {
    const shortcut = shortcuts.get(id);
    return shortcut === undefined ? undefined : [mark(shortcut)];
  };
  /** The key of a command or tool in this mode, or else in advanced mode. */
  const anyMode = (id: string): string[] | undefined => {
    const now = command(id);
    if (now !== undefined) return now;
    advancedShortcuts ??= advancedShortcutsOf(editor);
    const shortcut = advancedShortcuts.get(id);
    return shortcut === undefined ? undefined : [mark(shortcut)];
  };
  /** Whether a command or tool is loaded, in either mode. */
  const loaded = (id: string): boolean =>
    editor.host.commands.get(id) !== undefined ||
    editor.host.tools().some((tool) => tool.id === id);
  const player = (
    action: Exclude<KeyAction, { digit: number }>,
  ): string[] | undefined => {
    const keys = playerKeys(action).map(mark);
    return keys.length > 0 ? keys : undefined;
  };
  /** A modifier held with the mouse, as it is marked on this platform. */
  const modifier = (name: "Shift" | "Mod" | "Alt"): string => {
    // The modifier alone: `shortcutText` marks the last part as the key.
    const text = shortcutText(`${name}+x`, platform, (key) => t(key));
    return platform.mac ? text.slice(0, -1) : text.slice(0, -2);
  };

  const insert = t("editor:toolbar.insert");
  /** A file is picked with this, in the menu `insert`. */
  const fromFile = t("editor:toolbar.insertFileMenu");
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
    links: { readonly [name: string]: GuideLink } = {},
  ): GuideLine | null => {
    const out: { [name: string]: string[] } = {};
    for (const [name, value] of Object.entries(keys)) {
      if (value === undefined) return null;
      out[name] = value;
    }
    return { messageKey: `editor:${message}`, keys: out, names: lineNames, links };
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
    line("guide.canvas.images", { paste: command(IDS.paste) }, { insert, fromFile }),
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

  /**
   * A line that needs commands or tools of an extension, made only when they
   * are all loaded (in either mode): its names come from that extension's
   * messages.
   */
  const when = (
    ids: readonly string[],
    make: () => GuideLine | null,
  ): GuideLine | null => (ids.every(loaded) ? make() : null);

  // Advanced mode (F3-02): where the switch is, and what it gives.
  const advanced = lines(
    line("guide.advanced.what"),
    line(
      "guide.advanced.switch",
      {},
      { advanced: t("editor:mode.advanced.short"), settings: names.settings },
    ),
    line("guide.advanced.keep"),
    line("guide.advanced.insert", {}, { insert }),
    line("guide.advanced.more", {}, { more: t("editor:toolbar.more") }),
    line("guide.advanced.panel"),
    line("guide.advanced.transparency"),
  );

  // Tables and charts (F3-06a, F3-06b, F3-07).
  const tables = lines(
    when([IDS.table], () =>
      line("guide.tables.insert", {}, { insert, table: t("galatsa.table:tool") }),
    ),
    when([IDS.table], () => line("guide.tables.type", { tab: [mark(TABLE_NEXT_CELL)] })),
    when([IDS.table], () =>
      line("guide.tables.rows", {}, { headerRow: t("galatsa.table:header-row") }),
    ),
    when([IDS.table], () => line("guide.tables.paste")),
    when([IDS.table], () =>
      line(
        "guide.tables.merge",
        {},
        { merge: t("galatsa.table:merge"), split: t("galatsa.table:split") },
      ),
    ),
    when([IDS.chart], () =>
      line(
        "guide.tables.chart",
        {},
        { insert, chart: t("galatsa.chart:tool"), kind: t("galatsa.chart:kind") },
      ),
    ),
    when([IDS.chart], () =>
      line(
        "guide.tables.sheet",
        {},
        { sheet: t("galatsa.chart:sheet"), csv: t("galatsa.chart:replace") },
      ),
    ),
    when([IDS.fromTable], () =>
      line("guide.tables.fromTable", {}, { fromTable: t("galatsa.chart:from-table") }),
    ),
  );

  // Images, shapes and drawing (F3-05, F3-03, F3-18, F3-04).
  const drawing = lines(
    when([IDS.image], () =>
      line("guide.drawing.adjust", {}, { reset: t("galatsa.image:reset-adjustments") }),
    ),
    when([IDS.image], () =>
      line(
        "guide.drawing.crop",
        { tool: anyMode(IDS.image), shift: [modifier("Shift")] },
        { crop: t("galatsa.image:crop-tool") },
      ),
    ),
    when([IDS.shapePen], () => line("guide.drawing.shapes")),
    when([IDS.shapePen], () =>
      line(
        "guide.drawing.pen",
        { tool: anyMode(IDS.shapePen) },
        { pen: t("galatsa.shape:pen") },
      ),
    ),
    when([IDS.shapePoints], () =>
      line(
        "guide.drawing.points",
        { tool: anyMode(IDS.shapePoints) },
        { points: t("galatsa.shape:points") },
      ),
    ),
    when([IDS.elbow], () => line("guide.drawing.connect", { mod: [modifier("Mod")] })),
    when([IDS.elbow], () =>
      line(
        "guide.drawing.elbow",
        { tool: anyMode(IDS.elbow) },
        { elbow: t("galatsa.shape:kind.elbow") },
      ),
    ),
    when([IDS.sweep], () =>
      line(
        "guide.drawing.sweep",
        { tool: anyMode(IDS.sweep), alt: [modifier("Alt")] },
        { sweep: t("galatsa.shape:kind.sweep") },
      ),
    ),
    when([IDS.front], () =>
      line(
        "guide.drawing.front",
        { tool: anyMode(IDS.front), enter: [mark("Enter")] },
        {
          front: t("galatsa.shape:kind.front"),
          side: t("galatsa.shape:switch-side"),
        },
      ),
    ),
    when([IDS.pen, IDS.highlighter, IDS.eraser], () =>
      line(
        "guide.drawing.freehand",
        {
          penKey: anyMode(IDS.pen),
          highlighterKey: anyMode(IDS.highlighter),
          eraserKey: anyMode(IDS.eraser),
        },
        {
          pen: t("galatsa.freehand:pen"),
          highlighter: t("galatsa.freehand:highlighter"),
          eraser: t("galatsa.freehand:eraser"),
          panel: t("galatsa.freehand:panel"),
        },
      ),
    ),
    when([IDS.pen], () => line("guide.drawing.pressure")),
  );

  // Maps (docs/adr/0074, 0078, 0080).
  const map = (key: string, values?: { [name: string]: string }): string =>
    t(`galatsa.map:${key}`, values);
  const shift = [modifier("Shift")];
  const enter = [mark("Enter")];
  const maps = lines(
    when([IDS.map], () =>
      line(
        "guide.maps.insert",
        { enter },
        { map: map("tool"), insert, done: map("panel.done") },
      ),
    ),
    when([IDS.map], () =>
      line(
        "guide.maps.view",
        {},
        { changeView: map("change-view"), done: map("panel.done") },
      ),
    ),
    when([IDS.map], () =>
      line(
        "guide.maps.look",
        {},
        {
          theme: map("theme"),
          layers: map("layers"),
          relief: map("layer.relief"),
          heights: map("layer.heights"),
        },
      ),
    ),
    when([IDS.map], () =>
      line(
        "guide.maps.colour",
        { shift },
        { byCountry: map("layers.by"), layers: map("layers") },
      ),
    ),
    when([IDS.map], () =>
      line("guide.maps.disputed", {}, { borders: map("borders.set") }),
    ),
    when([IDS.map], () => line("guide.maps.names", {}, { names: map("names") })),
  );

  // Places and territories on a map (docs/adr/0082, 0083, 0084, 0085).
  const makeArea = (): string => map("territory.make.of", { names: "…" });
  const mapPlaces = lines(
    when([IDS.map], () =>
      line("guide.mapPlaces.place", {}, { addPlace: map("place.add") }),
    ),
    when([IDS.map], () =>
      line("guide.mapPlaces.symbol", {}, { file: map("symbols.file") }),
    ),
    when([IDS.map], () =>
      line("guide.mapPlaces.size", {}, { holds: map("place.holds") }),
    ),
    when([IDS.map], () =>
      line(
        "guide.mapPlaces.territory",
        { shift },
        {
          makeArea: makeArea(),
          writeName: t("galatsa.shape:name.write"),
          provinces: map("layer.provinces"),
          layers: map("layers"),
        },
      ),
    ),
    when([IDS.map], () =>
      line("guide.mapPlaces.draw", {}, { drawArea: map("territory.draw") }),
    ),
    when([IDS.map], () =>
      line(
        "guide.mapPlaces.follow",
        { tab: [mark(TABLE_NEXT_CELL)], mod: [modifier("Mod")] },
        { follow: map("follow") },
      ),
    ),
  );

  // A campaign, step by step.
  const campaign = lines(
    when([IDS.map], () => line("guide.campaign.map")),
    when([IDS.map], () =>
      line(
        "guide.campaign.battles",
        { enter },
        { addPlace: map("place.add"), battle: map("symbol.battle") },
      ),
    ),
    when([IDS.map, IDS.sweep], () =>
      line(
        "guide.campaign.arrows",
        { tool: anyMode(IDS.sweep) },
        { sweep: t("galatsa.shape:kind.sweep") },
      ),
    ),
    when([IDS.map, IDS.front], () =>
      line(
        "guide.campaign.front",
        { tool: anyMode(IDS.front), enter },
        { front: t("galatsa.shape:kind.front") },
      ),
    ),
    when([IDS.map, IDS.sweep], () =>
      line(
        "guide.campaign.area",
        {},
        { makeArea: makeArea(), drawArea: map("territory.draw") },
      ),
    ),
    when([IDS.map, IDS.addToPath], () =>
      line("guide.campaign.slide", {}, { addToPath: t("galatsa.routes:add-visit") }),
    ),
    when([IDS.map, IDS.oneAtATime], () =>
      line(
        "guide.campaign.steps",
        { shift },
        { oneAtATime: t("galatsa.routes:show-one-at-a-time") },
      ),
    ),
    when([IDS.map, IDS.oneAtATime], () =>
      line(
        "guide.campaign.closer",
        {},
        { fromView: t("galatsa.routes:add-stop-from-view") },
      ),
    ),
  );

  // Files, finer data and sources (docs/adr/0081, 0086, 0088, 0089, 0090).
  const mapData = lines(
    when([IDS.map, IDS.oneAtATime], () =>
      line(
        "guide.mapData.files",
        {},
        {
          ...{ insert, fromFile },
          insertButton: map("file.insert"),
          oneAtATime: t("galatsa.routes:show-one-at-a-time"),
        },
      ),
    ),
    when([IDS.map], () =>
      line(
        "guide.mapData.where",
        {},
        {},
        { cliopatria: CLIOPATRIA, basemaps: HISTORICAL_BASEMAPS },
      ),
    ),
    when([IDS.map], () =>
      line("guide.mapData.terms", {}, { credit: map("file.credit") }),
    ),
    when([IDS.map], () => line("guide.mapData.tracks")),
    when([IDS.map], () =>
      line(
        "guide.mapData.details",
        {},
        { details: map("details.fetch"), start: map("finer.start") },
      ),
    ),
    when([IDS.map], () =>
      line("guide.mapData.heights", {}, { fetch: map("heights.fetch") }),
    ),
    when([IDS.map], () =>
      line(
        "guide.mapData.fetched",
        {},
        { start: map("finer.start"), again: map("details.open") },
      ),
    ),
    when([IDS.map], () =>
      line("guide.mapData.borders", {}, { makeArea: map("territory.make") }),
    ),
    when([IDS.map], () =>
      line(
        "guide.mapData.notes",
        {},
        {
          scale: map("layer.scale"),
          credit: map("layer.credit"),
          layers: map("layers"),
        },
      ),
    ),
    when([IDS.map], () =>
      line(
        "guide.mapData.data",
        {},
        { about: t("editor:about.heading"), settings: names.settings },
        { naturalEarth: NATURAL_EARTH },
      ),
    ),
    when([IDS.map], () =>
      line(
        "guide.mapData.offline",
        {},
        { keep: t("editor:settings.maps.keep"), settings: names.settings },
      ),
    ),
  );

  // Text, fonts and colours (F3-08, F3-15, F3-16).
  const files = t("editor:assets.title");
  const text = lines(
    when([IDS.editStyle], () =>
      line(
        "guide.text.styles",
        {},
        {
          editStyle: t("galatsa.text:edit-style"),
          panel: t("galatsa.text:styles-panel"),
        },
      ),
    ),
    when([IDS.editStyle], () =>
      line("guide.text.newStyle", {}, { newStyle: t("galatsa.text:new-style") }),
    ),
    when([IDS.editStyle], () => line("guide.text.paragraphs")),
    when([IDS.underline], () =>
      line("guide.text.format", { underline: anyMode(IDS.underline) }),
    ),
    when([IDS.link], () => line("guide.text.links", { link: [mark(LINK_KEY)] })),
    when([IDS.link], () =>
      line("guide.text.linkElements", {}, { linkMenu: t("galatsa.text:link") }),
    ),
    when([IDS.editStyle], () =>
      line(
        "guide.text.fonts",
        {},
        {
          addFont: t("galatsa.text:add-font-file"),
          panel: t("galatsa.text:styles-panel"),
        },
      ),
    ),
    line("guide.text.fontFiles", {}, { files, export: names.export }),
    line("guide.text.palette", {}, { detach: t("editor:colors.detach") }),
    line("guide.text.patterns", {}, { pattern: t("editor:colors.pattern") }),
  );

  // Rulers and the sizes of text on the screen (F3-13, F3-17).
  const layout = lines(
    line("guide.layout.rulers"),
    line("guide.layout.guides"),
    line("guide.layout.grid", {}, { rulers: t("editor:rulers"), grid: t("editor:grid") }),
    when([IDS.textSizes], () =>
      line("guide.layout.onScreen", {}, { onScreen: t("galatsa.routes:screen-size") }),
    ),
    when([IDS.textSizes], () =>
      line(
        "guide.layout.textSizes",
        {},
        {
          textSizes: t("galatsa.routes:text-sizes"),
          more: t("galatsa.routes:more"),
          equalize: t("galatsa.routes:equalize-text-sizes"),
        },
      ),
    ),
  );

  // Video and sound (F3-09a, F3-09c, F3-09b), and what to copy along.
  const media = lines(
    when([IDS.media], () => line("guide.media.insert", {}, { insert, fromFile })),
    when([IDS.media], () => line("guide.media.formats")),
    when([IDS.media], () =>
      line(
        "guide.media.play",
        {},
        {
          arrival: t("galatsa.media:play.arrival"),
          click: t("galatsa.media:play.click"),
        },
      ),
    ),
    when([IDS.media], () => line("guide.media.present", { media: player("media") })),
    when([IDS.media], () => line("guide.media.more")),
    when([IDS.media], () =>
      line("guide.media.beside", {}, { files, export: names.export }),
    ),
    when([IDS.media], () =>
      line("guide.media.copy", {}, { pack: t("editor:assets.media.pack") }),
    ),
    when([IDS.media], () =>
      line("guide.media.missing", {}, { pointOut: t("storage:media.pointOut") }),
    ),
    when([IDS.media], () => line("guide.media.browsers")),
  );

  // From other programs (F3-10, F3-11a, F3-11b), and from Prezi (F3-12).
  const imports = lines(
    line("guide.import.slides"),
    line("guide.import.pptx"),
    line("guide.import.old"),
    when([IDS.toShapes], () =>
      line("guide.import.svg", {}, { toShapes: t("galatsa.svg:to-shapes") }),
    ),
  );
  const prezi = lines(line("guide.prezi.what"), line("guide.prezi.order"));

  // Taking it along and sharing it, the library, and the desktop app
  // (F2-19): names of the interface, no keys.
  const share = lines(
    line("guide.share.html", {}, { export: names.export }),
    when([IDS.media], () => line("guide.share.media")),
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
    sections: (
      [
        { id: "canvas", heading: "editor:guide.canvas", lines: canvas },
        { id: "paths", heading: "editor:guide.paths", lines: paths },
        { id: "present", heading: "editor:guide.present", lines: present },
        { id: "advanced", heading: "editor:guide.advanced", lines: advanced },
        { id: "tables", heading: "editor:guide.tables", lines: tables },
        { id: "drawing", heading: "editor:guide.drawing", lines: drawing },
        { id: "maps", heading: "editor:guide.maps", lines: maps },
        { id: "mapPlaces", heading: "editor:guide.mapPlaces", lines: mapPlaces },
        {
          id: "campaign",
          heading: "editor:guide.campaign",
          lines: campaign,
          isSteps: true,
        },
        { id: "mapData", heading: "editor:guide.mapData", lines: mapData },
        { id: "text", heading: "editor:guide.text", lines: text },
        { id: "layout", heading: "editor:guide.layout", lines: layout },
        { id: "media", heading: "editor:guide.media", lines: media },
        { id: "import", heading: "editor:guide.import", lines: imports },
        { id: "prezi", heading: "editor:guide.prezi", lines: prezi },
        { id: "share", heading: "editor:guide.share", lines: share },
        { id: "library", heading: "editor:guide.library", lines: library },
        { id: "app", heading: "editor:guide.app", lines: app },
      ] satisfies GuideSection[]
    ).filter((section) => section.lines.length > 0),
  };
}

/** Markers of a placeholder for keys or a link in a formatted line: characters of the private use area. */
const OPEN = "\uE000";
const CLOSE = "\uE001";

/**
 * A line as it is shown: its message formatted with the names of the
 * interface, and each placeholder for keys as one or more keys of their own,
 * and for a link as that, in the place the message gives them.
 */
export function guideParts(
  line: GuideLine,
  t: (key: string, values?: { [name: string]: string }) => string,
): GuidePart[] {
  const inserted: (readonly string[] | GuideLink)[] = [];
  const values: { [name: string]: string } = { ...line.names };
  for (const [name, part] of [
    ...Object.entries(line.keys),
    ...Object.entries(line.links),
  ]) {
    values[name] = `${OPEN}${inserted.length}${CLOSE}`;
    inserted.push(part);
  }
  const text = t(line.messageKey, values);
  const parts: GuidePart[] = [];
  const marker = new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g");
  let at = 0;
  for (const match of text.matchAll(marker)) {
    if (match.index > at) parts.push({ text: text.slice(at, match.index) });
    const part = inserted[Number(match[1])] ?? [];
    if ("address" in part) parts.push(part);
    // Keys that do the same: "A, B or C", in the language's words.
    const keys = "address" in part ? [] : part;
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
