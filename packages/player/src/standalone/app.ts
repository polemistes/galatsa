// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The standalone player: a page that carries a presentation (data.ts) and
// this script shows it, with no editor, no storage of documents, no service
// worker and no network. It shows a start screen (the title, "Start", and the
// paths to choose from when there are several), and the player
// (`mountPlayer`) over it when the presentation starts; when the
// presentation ends, the start screen is back. The language follows the
// browser (Norwegian or English, both in the script). Reduced motion, chosen
// on the start screen or with M while presenting, is remembered where the
// browser lets a page opened from disk keep anything. See
// docs/adr/0030-the-standalone-player.md.

import { OVERVIEW_PADDING, viewRegion, type AssetId, type RouteId } from "@galatsa/core";
import { backgroundOf, type ViewHost } from "@galatsa/extension-api";
import {
  DEFAULT_COMFORT_PREFERENCES,
  type MotionPreference,
} from "@galatsa/extension-transitions";
import { createI18n, type I18n } from "@galatsa/i18n";
import { assetsFromSnapshot, sceneFromSnapshot } from "@galatsa/renderer";
import { playerMessages } from "../messages/index.ts";
import {
  readRoutes,
  readSteps,
  sourceFromSnapshot,
  viewOfRegion,
  type PresentationSource,
} from "../model.ts";
import { mountPlayer, type MountedPlayer } from "../player.ts";
import {
  DATA_ELEMENT_ID,
  PlayerDataError,
  documentParts,
  readPlayerData,
  type Parts,
  type PlayerData,
} from "./data.ts";
import { addEmbeddedFonts, embeddedImages, embeddedMedia } from "./resources.ts";
import { standaloneViews } from "./views.ts";

/** Where the presenter's choice of reduced motion is kept, under this key. */
export const MOTION_CHOICE_KEY = "galatsa.player.motion";

/** Keeps the presenter's choice of reduced motion between presentations. */
export interface ChoiceStore {
  get(): MotionPreference | null;
  set(choice: MotionPreference): void;
}

/**
 * The page's local storage, where the browser gives a page opened from disk
 * one; where it gives none or refuses (a private window, a browser that
 * keeps nothing for files), the choice lasts as long as the page.
 */
export function pageChoiceStore(win: Window): ChoiceStore {
  let kept: MotionPreference | null = null;
  const storage = (): Storage | null => {
    try {
      return win.localStorage ?? null;
    } catch {
      return null;
    }
  };
  return {
    get() {
      try {
        const value = storage()?.getItem(MOTION_CHOICE_KEY);
        if (value === "reduce" || value === "allow") return value;
      } catch {
        // Nothing kept, or nothing to keep it in.
      }
      return kept;
    },
    set(choice) {
      kept = choice;
      try {
        storage()?.setItem(MOTION_CHOICE_KEY, choice);
      } catch {
        // It lasts as long as the page.
      }
    },
  };
}

// i18n-ignore: a style sheet, not text
const STYLE = `
html,body{margin:0;height:100%}
body{background:#111827;color:#f9fafb;font:16px/1.5 system-ui,sans-serif}
.gs-start{box-sizing:border-box;min-height:100%;display:flex;flex-direction:column;
justify-content:center;gap:20px;max-width:40rem;margin:0 auto;
padding:max(24px,env(safe-area-inset-top)) max(20px,env(safe-area-inset-right))
max(24px,env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left))}
.gs-start h1{margin:0;font-size:clamp(1.6rem,5vw,2.6rem);line-height:1.2;overflow-wrap:anywhere}
.gs-start p{margin:0;color:#d1d5db}
.gs-start fieldset{margin:0;padding:0;border:0;display:grid;gap:8px}
.gs-start legend{padding:0;margin-bottom:8px;font-weight:600}
.gs-route,.gs-motion{display:flex;gap:10px;align-items:center;padding:10px 12px;border-radius:8px;
background:rgba(255,255,255,.06);cursor:pointer}
.gs-route input,.gs-motion input{width:20px;height:20px;margin:0;flex:none}
.gs-actions{display:flex;flex-wrap:wrap;gap:12px}
.gs-actions button{font:inherit;font-size:1.1rem;color:#fff;border:0;border-radius:10px;
padding:12px 22px;cursor:pointer;background:rgba(255,255,255,.14)}
.gs-actions .gs-go{background:#2563eb;font-weight:600}
.gs-hint{font-size:.9rem}
.gs-touch{display:none}
@media (pointer:coarse){.gs-keys{display:none}.gs-touch{display:block}}
`;

/** The standalone player in a page, as the tests and the entry see it. */
export interface Standalone {
  /** The start screen (or the message that the page holds no presentation). */
  readonly element: HTMLElement;
  /** The presentation running, if one is. */
  readonly player: MountedPlayer | null;
}

/** What the start screen reads before a presentation starts. */
interface Show {
  readonly data: PlayerData;
  readonly host: ViewHost;
  readonly source: PresentationSource;
  readonly parts: Parts;
}

/**
 * How long a presentation waits for the page's fonts before it starts
 * anyway: they are in the page and load in a moment, but a face the browser
 * never settles must not keep the presentation from starting.
 */
export const FONT_WAIT_MS = 5000;

/**
 * Starts the standalone player in a page: reads the presentation the page
 * carries and shows the start screen in its body.
 */
export function runStandalone(
  doc: Document,
  options: { readonly choices?: ChoiceStore; readonly i18n?: I18n } = {},
): Standalone {
  const win = doc.defaultView ?? window;
  const i18n = options.i18n ?? createI18n({ dev: false });
  const t = i18n.translator(playerMessages);
  doc.documentElement.lang = i18n.locale;
  const style = doc.createElement("style");
  style.textContent = STYLE;
  doc.head.append(style);
  const screen = doc.createElement("main");
  screen.className = "gs-start";
  doc.body.append(screen);
  const add = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    into: HTMLElement,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className !== "") node.className = className;
    if (text !== undefined) node.textContent = text;
    into.append(node);
    return node;
  };

  const state: { player: MountedPlayer | null } = { player: null };
  const standalone: Standalone = {
    element: screen,
    get player() {
      return state.player;
    },
  };

  let data: PlayerData;
  try {
    data = readPlayerData(doc.getElementById(DATA_ELEMENT_ID)?.textContent ?? null);
  } catch (error) {
    const code = error instanceof PlayerDataError ? error.code : "damaged";
    screen.dataset["state"] = "failed";
    add(
      "p",
      "gs-failed",
      screen,
      t(
        code === "missing"
          ? "start.missing"
          : code === "newer-version"
            ? "start.newer"
            : "start.failed",
      ),
    ).setAttribute("role", "alert");
    console.error(error);
    return standalone;
  }

  const parts = documentParts(doc);
  // One set of media addresses for every start of the presentation.
  const media = embeddedMedia(data.media, parts);
  const host = standaloneViews(i18n);
  const show: Show = { data, host, source: sourceFromSnapshot(data.document), parts };
  // The fonts load while the start screen is up, and the presentation is
  // drawn only once they have: a text drawn by its stored lines with a
  // fallback font would show other letters stretched to the writer's widths
  // until the fonts came (docs/adr/0032-same-text-everywhere.md).
  let fontsLoaded = false;
  const fontsReady = Promise.race([
    addEmbeddedFonts(data.fonts, parts, doc.fonts).catch(() => 0),
    new Promise((resolve) => win.setTimeout(resolve, FONT_WAIT_MS)),
  ]).then(() => {
    fontsLoaded = true;
    screen.dataset["fonts"] = "loaded";
  });

  const title = data.document.title.trim();
  const shownTitle = title !== "" ? title : t("start.untitled");
  if (doc.title.trim() === "") doc.title = shownTitle;
  screen.setAttribute("aria-label", t("start.label", { title: shownTitle }));
  add("h1", "", screen, shownTitle);

  // The paths, each with its number of slides; a choice only when there are several.
  const routes = readRoutes(data.document)
    .map((route, index) => ({
      ...route,
      label: route.name !== "" ? route.name : t("route.numbered", { number: index + 1 }),
      count: readSteps(show.source, data.document, route.id).length,
    }))
    .filter((route) => route.count > 0);
  let chosen: RouteId | null = routes[0]?.id ?? null;
  if (routes.length > 1) {
    const box = add("fieldset", "gs-routes", screen);
    add("legend", "", box, t("start.routes"));
    for (const route of routes) {
      const label = add("label", "gs-route", box);
      const input = add("input", "", label);
      input.type = "radio";
      input.name = "gs-route";
      input.value = route.id;
      input.checked = route.id === chosen;
      input.addEventListener("change", () => {
        if (input.checked) chosen = route.id;
      });
      add("span", "", label, t("start.route", { name: route.label, count: route.count }));
    }
  } else if (routes.length === 0) add("p", "gs-free", screen, t("start.free"));

  const actions = add("div", "gs-actions", screen);
  const go = add("button", "gs-go", actions, t("start.start"));
  go.type = "button";
  const withNotes = add("button", "gs-with-notes", actions, t("start.notes"));
  withNotes.type = "button";

  // Reduced motion: as the presenter chose last, else as the system asks.
  const choices = options.choices ?? pageChoiceStore(win);
  const systemReduced = (): boolean => {
    try {
      return win.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    } catch {
      return false;
    }
  };
  const motionLabel = add("label", "gs-motion", screen);
  const motion = add("input", "", motionLabel);
  motion.type = "checkbox";
  add("span", "", motionLabel, t("motion"));
  const showChoice = (): void => {
    const choice = choices.get();
    motion.checked = choice === null ? systemReduced() : choice === "reduce";
  };
  showChoice();
  motion.addEventListener("change", () => {
    choices.set(motion.checked ? "reduce" : "allow");
  });
  add("p", "gs-hint", screen, t("start.motion.hint"));
  add("p", "gs-hint gs-keys", screen, t("start.keys"));
  add("p", "gs-hint gs-touch", screen, t("start.touch"));

  let waiting = false;
  const start = (notes: boolean): void => {
    if (state.player !== null || waiting) return;
    if (!fontsLoaded) {
      // Started before the fonts are there (a moment after the page opened).
      waiting = true;
      void fontsReady.then(() => {
        waiting = false;
        start(notes);
      });
      return;
    }
    const { document: snapshot } = data;
    const choice = choices.get();
    // A presentation without a path starts with all the content in sight.
    let view;
    if (chosen === null) {
      const region = viewRegion(show.source.resolver, {
        kind: "overview",
        padding: OVERVIEW_PADDING,
      });
      if (region !== null)
        view = viewOfRegion(region, {
          width: Math.max(1, win.innerWidth),
          height: Math.max(1, win.innerHeight),
        });
    }
    state.player = mountPlayer(doc.body, {
      host,
      i18n,
      source: show.source,
      scene: sceneFromSnapshot(snapshot),
      assets: assetsFromSnapshot(snapshot),
      images: embeddedImages(data.images, parts),
      ...(media !== undefined ? { media } : {}),
      // The presentation's own fonts, read from the page (docs/adr/0058).
      fontFiles: (asset) => {
        const part = data.fontFiles.get(asset as AssetId);
        return part === undefined ? undefined : (parts(part) ?? undefined);
      },
      background: backgroundOf(snapshot.settings),
      route: chosen,
      ...(view !== undefined ? { view } : {}),
      preferences: {
        ...DEFAULT_COMFORT_PREFERENCES,
        motion: choice ?? "system",
      },
      fullscreen: true,
      notes,
      onMotionChoice: (reduced) => choices.set(reduced ? "reduce" : "allow"),
      onExit: () => {
        state.player = null;
        screen.dataset["state"] = "ready";
        showChoice();
        go.focus();
      },
    });
    screen.dataset["state"] = "presenting";
  };
  go.addEventListener("click", () => start(false));
  withNotes.addEventListener("click", () => start(true));
  screen.dataset["state"] = "ready";
  go.focus();
  return standalone;
}
