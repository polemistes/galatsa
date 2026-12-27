// SPDX-License-Identifier: GPL-3.0-or-later

// The web page: starts the editor with the shape, image, text and routes
// extensions on a new, empty presentation (docs/adr/0016), or, with
// `?scene=bench`, on the sample scene (the benchmark scene of bench/ as a
// document, 2,000 elements), which the end-to-end tests and measurements use.
//
// Query parameters: `lang=nb|en` (otherwise the stored choice or the system's
// language), `scene=bench`, `fresh` (with `scene=bench`: a new copy of the
// sample scene instead of the stored one), `mode=advanced`. Without `scene`,
// the page starts on the start page ("My presentations") when the browser
// stores presentations, and in a new one otherwise; with any other `scene`
// (the tests use `scene=empty`), always in a new, empty presentation.
//
// `window.galatsaDev` gives tests and the browser console the running program.
//
// The built page works without a network after the first visit, and can be
// installed as a program (offline.ts, docs/adr/0027). In the desktop app
// (Tauri), the same page stores on the file system and uses the system's
// dialogs instead (@galatsa/desktop, docs/adr/0036-desktop-shell.md), and
// has no service worker.

import {
  EditorApp,
  UserSettings,
  browserSettingsStorage,
  renderEditorUi,
  type Editor,
} from "@galatsa/editor";
import { fetchedHeights, mapDataIsInstalled } from "@galatsa/extension-map";
import "@galatsa/renderer/fonts.css";
import { browserLocaleStorage, createI18n, isLocale } from "@galatsa/i18n";
import { aboutGalatsa } from "./about.ts";
import { EXAMPLES } from "./examples.ts";
import { PROGRAM_EXTENSIONS } from "./extensions.ts";
import { keptMaps, startKeepingMaps } from "./kept-maps.ts";
import { webMessages } from "./messages/index.ts";
import { linkManifest, reopenNoted, startOffline } from "./offline.ts";

declare global {
  interface Window {
    galatsaDev?: {
      /** Resolves when the program has started (a document is open or offered). */
      readonly ready: Promise<EditorApp>;
      /** The editor of the open document, or null. */
      editor(): Editor | null;
      /** The running program (tests). */
      app(): EditorApp | null;
    };
  }
}

const params = new URLSearchParams(location.search);
const lang = params.get("lang");
const i18n = createI18n({
  dev: import.meta.env.DEV,
  storage: browserLocaleStorage(),
  ...(lang !== null && isLocale(lang) ? { locale: lang } : {}),
  bundles: [webMessages],
});
// The language can be changed in the settings: the page follows.
const showLanguage = (): void => {
  document.documentElement.lang = i18n.locale;
  document.title = i18n.t("web:page.title");
  linkManifest(i18n.locale);
};
showLanguage();
i18n.subscribe(showLanguage);

// The desktop app's side, only where the page runs in it.
const desktop = "__TAURI_INTERNALS__" in window ? await import("@galatsa/desktop") : null;
const desktopStart = desktop?.installDesktop() ?? null;
// The app has its map data with it, or on Linux in a package beside it.
if (desktop !== null) mapDataIsInstalled();

const root = document.getElementById("app");
if (root === null) throw new Error("The page has no #app element");

/** All of the map data on this machine if the user wants it; the app has it beside it. */
const settings = new UserSettings(browserSettingsStorage());
const mapData = desktop === null ? keptMaps(settings) : null;

let app: EditorApp | null = null;
const ready = EditorApp.start({
  root,
  i18n,
  // The program's extensions (extensions.ts).
  extensions: PROGRAM_EXTENSIONS,
  settings,
  about: aboutGalatsa(),
  examples: EXAMPLES,
  ...(mapData === null ? {} : { mapData }),
  fetchedData: [fetchedHeights],
  ...(desktopStart !== null
    ? {
        backend: desktopStart.backend,
        recentFiles: desktopStart.recentFiles,
        recentSource: desktopStart.recentSource,
      }
    : {}),
  createWorker: () =>
    new Worker(new URL("./checkpoint-worker.ts", import.meta.url), { type: "module" }),
  // A mode in the address chooses for this page; else the user's setting.
  ...(params.get("mode") === "advanced" || params.get("mode") === "quick"
    ? { mode: params.get("mode") as "advanced" | "quick" }
    : {}),
  renderUi: renderEditorUi,
  onEditor: (editor) => {
    const surface = root.querySelector<HTMLElement>(".galatsa-canvas");
    surface?.focus({ preventScroll: true });
    editor.invalidate();
  },
  async openDefault(storage) {
    // After an update, the presentation that was open opens again.
    const reopened = await reopenNoted(storage);
    if (reopened !== null) return reopened;
    const scene = params.get("scene");
    // The start page, when the store has presentations (docs/adr/0033-library.md);
    // any `scene` starts in a presentation (the tests and measurements do).
    if (scene === null) {
      await storage.tidy().catch(() => []);
      const stored = await storage.list().catch(() => []);
      if (stored.length > 0) return "library";
    }
    if (scene !== "bench") {
      const session = await storage.create();
      return { ok: true, session, notices: [] };
    }
    const { openSampleScene } = await import("./sample-scene.ts");
    return openSampleScene(storage, {
      title: i18n.t("web:sample.title"),
      fresh: params.has("fresh"),
    });
  },
}).then((started) => {
  app = started;
  if (desktop !== null) void desktop.afterStart(started);
  return started;
});

if (desktop === null) startOffline({ i18n, app: ready });
if (mapData !== null) startKeepingMaps(mapData, ready);

window.galatsaDev = {
  ready,
  editor: () => app?.state.editor ?? null,
  app: () => app,
};
