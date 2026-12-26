// SPDX-License-Identifier: GPL-3.0-or-later

// Presenting the document that is open in the editor: the player
// (@galatsa/player) is started over the page, on the editor's live document.
// The editor adds nothing of its own to the presentation; a player of a file
// is the same code over a snapshot. The player reads the document through
// the live resolver and is told what changed, so the presentation follows
// edits made while it runs (someone else's, later). See
// docs/adr/0015-presentation.md.

import {
  Problems,
  envelopeField,
  type DocumentSnapshot,
  type ElementId,
} from "@galatsa/core";
import { backgroundOf } from "@galatsa/extension-api";
import { assetsFromSnapshot, sceneFromSnapshot } from "@galatsa/renderer";
import { roots, stopsAndRoutesOf } from "@galatsa/core/ydoc";
import { elementLink, type PresentationRequest } from "@galatsa/extension-api/editing";
import type { I18n } from "@galatsa/i18n";
import { DEFAULT_COMFORT_PREFERENCES } from "@galatsa/extension-transitions";
import {
  mountPlayer,
  screenChoice,
  sourceFromSnapshot,
  type MountedPlayer,
} from "@galatsa/player";
import type * as Y from "yjs";
import { documentBackground } from "./background.ts";
import type { Editor, Presenter } from "./editor.ts";
import { elementsReading } from "./scene-source.ts";
import {
  MOTION_SETTING,
  NAVIGATION_SETTING,
  type UserSettings,
} from "./user-settings.ts";

/**
 * Starts the player on the editor's document, in `parent` (over everything
 * else in the page), in full screen where the browser allows it. It starts
 * at the given step of the given route, or, when the document has no stops,
 * with what the editor shows. The wheel and the camera's motion follow the
 * user's settings.
 */
export function presentEditor(
  editor: Editor,
  parent: HTMLElement,
  i18n: I18n,
  request: PresentationRequest,
  ended: () => void,
  settings: UserSettings,
  version?: DocumentSnapshot,
): MountedPlayer {
  // An earlier version is shown on this screen, as it is (docs/adr/0043).
  if (version !== undefined)
    return presentVersion(editor, parent, i18n, request, ended, settings, version);
  // With more than one screen (the desktop app knows), the presentation goes
  // to the other screen in full screen, and the notes open on this one (T22,
  // docs/adr/0042-presenter-screen.md). The screen is asked for first, so the
  // window is there before it fills it.
  const screens = screenChoice();
  const elsewhere = screens?.several === true;
  if (elsewhere) void screens.show().catch(() => undefined);
  try {
    return start(editor, parent, i18n, request, ended, settings, elsewhere);
  } catch (error) {
    // It did not start: the window goes back.
    if (elsewhere) void screens.back().catch(() => undefined);
    throw error;
  }
}

function start(
  editor: Editor,
  parent: HTMLElement,
  i18n: I18n,
  request: PresentationRequest,
  ended: () => void,
  settings: UserSettings,
  elsewhere: boolean,
): MountedPlayer {
  const doc = editor.doc;
  return mountPlayer(parent, {
    host: editor.host,
    i18n,
    source: {
      stopsAndRoutes: () => stopsAndRoutesOf(doc),
      resolver: editor.live,
      nameOf(id) {
        const record = roots(doc).elements.get(id);
        if (record === undefined || typeof record.get !== "function") return "";
        return envelopeField.name(record.get("name"), new Problems(0));
      },
      // The live resolver's envelopes do not carry `ext` (docs/adr/0057).
      linkOf: (id) => elementLink({ doc }, id),
    },
    scene: editor.scene,
    ...viewingFor(editor),
    // The canvas's background as the document has it, read again after
    // every change (docs/adr/0021).
    background: () => documentBackground(doc),
    watch: presentationWatch(editor),
    ...(request.route !== undefined ? { route: request.route } : {}),
    ...(request.step !== undefined ? { step: request.step } : {}),
    view: editor.camera,
    navigation: settings.get(NAVIGATION_SETTING),
    preferences: { ...DEFAULT_COMFORT_PREFERENCES, motion: settings.get(MOTION_SETTING) },
    fullscreen: true,
    ...(request.notes === true || elsewhere ? { notes: true } : {}),
    mac: editor.platform.mac,
    onExit: ended,
  });
}

/** What the player draws with, from the editor's: the videos' files shared (docs/adr/0064). */
function viewingFor(editor: Editor) {
  const { mediaUrls, ...viewing } = editor.viewing;
  return { ...viewing, ...(mediaUrls !== undefined ? { media: mediaUrls } : {}) };
}

/**
 * How the player hears of changes to the editor's document while it
 * presents: one report per change, with the elements to read again (none
 * when only stops or routes changed).
 */
export function presentationWatch(
  editor: Editor,
): (changed: (ids: Iterable<ElementId>) => void) => () => void {
  const doc = editor.doc;
  return (changed) => {
    // One report per change of the document: the elements the live resolver
    // names, and, since stops and routes are not elements, every update.
    let pending: Set<ElementId> | null = null;
    let stopped = false;
    const note = (ids: Iterable<ElementId>): void => {
      if (pending === null) {
        const collected = new Set<ElementId>();
        pending = collected;
        queueMicrotask(() => {
          pending = null;
          if (!stopped) changed(collected);
        });
      }
      for (const id of ids) pending.add(id);
    };
    const stopElements = editor.live.subscribe((changes) =>
      note([...changes.added, ...changes.changed, ...changes.removed]),
    );
    // Elements whose look the document's settings define (the text styles,
    // docs/adr/0023) change with those settings, on the stage and in the
    // notes' pictures.
    const settings = roots(doc).settings;
    const settingsChanged = (event: Y.YMapEvent<unknown>): void =>
      note(elementsReading(doc, editor.live, editor.host, event.keysChanged));
    settings.observe(settingsChanged);
    const update = (): void => note([]);
    doc.on("update", update);
    // What the program made from elements' data, and shows from memory.
    const stopOver = editor.onOverChanged(note);
    return () => {
      stopped = true;
      stopElements();
      stopOver();
      settings.unobserve(settingsChanged);
      doc.off("update", update);
    };
  };
}

/**
 * Shows an earlier version of the document (docs/adr/0043-version-history.md)
 * in the player, read only: over its snapshot, as a file is shown, with the
 * images from the document's store (versions share them). Nothing it does
 * reaches the document.
 */
function presentVersion(
  editor: Editor,
  parent: HTMLElement,
  i18n: I18n,
  request: PresentationRequest,
  ended: () => void,
  settings: UserSettings,
  version: DocumentSnapshot,
): MountedPlayer {
  const { images, assetBytes, mediaUrls } = editor.viewing;
  return mountPlayer(parent, {
    host: editor.host,
    i18n,
    source: sourceFromSnapshot(version),
    scene: sceneFromSnapshot(version),
    assets: assetsFromSnapshot(version),
    ...(images !== undefined ? { images } : {}),
    ...(assetBytes !== undefined ? { assetBytes } : {}),
    ...(mediaUrls !== undefined ? { media: mediaUrls } : {}),
    background: backgroundOf(version.settings),
    ...(request.route !== undefined ? { route: request.route } : {}),
    view: editor.camera,
    navigation: settings.get(NAVIGATION_SETTING),
    preferences: { ...DEFAULT_COMFORT_PREFERENCES, motion: settings.get(MOTION_SETTING) },
    fullscreen: true,
    mac: editor.platform.mac,
    onExit: ended,
  });
}

/** A presenter for `Editor.setPresenter`: presents in `parent`. */
export function editorPresenter(
  editor: Editor,
  parent: HTMLElement,
  i18n: I18n,
  settings: UserSettings,
): Presenter {
  return (request, ended, version) =>
    presentEditor(editor, parent, i18n, request, ended, settings, version);
}
