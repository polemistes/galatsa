// SPDX-License-Identifier: GPL-3.0-or-later

// The page's side of the web edition without a network (docs/adr/0027):
// registers the service worker (src/service-worker.ts, built as sw.js), links
// the manifest of the interface language, and, when a new version has been
// published and is ready, tells the user and lets them choose when to switch.
//
// Switching never happens under the user: only "Update now" does it, and
// only after the open presentation is closed with everything stored (the
// editor's own close, which offers to save as a file when it cannot store).
// Before it closes, the page notes the presentation in localStorage (the
// note outlives the tab, so a tab closed in the middle loses nothing); the
// note goes only when the presentation has been opened again. At start, the
// first noted presentation opens (`reopenNoted`); any other one, or one the
// start did not get to (the start offered recovered work instead), is
// offered in a notice (`offerNoted`).

import type { EditorApp } from "@galatsa/editor";
import type { I18n } from "@galatsa/i18n";
import {
  noticeText,
  type DocumentStorage,
  type Notice,
  type OpenResult,
} from "@galatsa/storage";
import { CornerNotice } from "./corner-notice.ts";
import { SKIP_WAITING } from "./service-worker.ts";

/** localStorage key: the stored presentations to open again after an update (a JSON list). */
const REOPEN_KEY = "galatsa.reopen";
/** How often a running page asks whether a new version has been published. */
const CHECK_EVERY_MS = 60 * 60 * 1000;
/** How long the page waits for the new version to take over before it reloads anyway. */
const TAKEOVER_WAIT_MS = 5000;
/** How long "Update now" waits for a program that has not started yet. */
const START_WAIT_MS = 3000;

// --- The note of presentations to open again --------------------------------

/** The noted presentations, oldest first. */
export function notedReopens(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(REOPEN_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function writeNote(slots: readonly string[]): void {
  try {
    if (slots.length === 0) localStorage.removeItem(REOPEN_KEY);
    else localStorage.setItem(REOPEN_KEY, JSON.stringify(slots));
  } catch {
    // Without localStorage the update still happens; the presentation is
    // then in the store, and the start does not offer it.
  }
}

function addNote(slot: string): void {
  const slots = notedReopens();
  if (!slots.includes(slot)) writeNote([...slots, slot]);
}

function removeNote(slot: string): void {
  writeNote(notedReopens().filter((s) => s !== slot));
}

/** A presentation noted before an update that could not be opened again at start. */
let failedAtStart: Notice | null = null;

/**
 * At start: opens the first noted presentation, and drops it from the note
 * once it is open. Null if none is noted, or it could not be opened (then
 * `offerNoted` says so).
 */
export async function reopenNoted(storage: DocumentStorage): Promise<OpenResult | null> {
  const [slot] = notedReopens();
  if (slot === undefined) return null;
  const result = await storage.open(slot);
  removeNote(slot);
  if (result.ok) return result;
  failedAtStart = result.problem;
  return null;
}

// --- The manifest -----------------------------------------------------------

/** Links the manifest of the page's language (the build makes one per language). */
export function linkManifest(locale: string): void {
  const link = document.querySelector<HTMLLinkElement>("link[rel=manifest]");
  if (link === null) return;
  const href = `./manifest.${locale}.webmanifest`;
  if (link.getAttribute("href") !== href) link.setAttribute("href", href);
}

// --- Offering the noted presentations ---------------------------------------

/**
 * Once the program shows a presentation: says if the noted one could not be
 * opened at start, and offers the others still noted, one at a time ("Open
 * it" or "Later", which offers it again at the next start). The one the user
 * opened another way (by restoring it) is dropped from the note.
 */
export function offerNoted(i18n: I18n, app: EditorApp): void {
  const notice = new CornerNotice(i18n, "galatsa-reopen");
  let busy = false;
  const declined = new Set<string>();
  // Only what was noted when this page started: a note another window
  // makes later is that window's, which opens it after its own reload.
  const atStart = new Set(notedReopens());

  const next = async (): Promise<void> => {
    if (busy || app.state.phase !== "editing") return;
    const open = app.state.document?.session.slot;
    if (open !== undefined && notedReopens().includes(open)) removeNote(open);
    if (failedAtStart !== null) {
      const problem = failedAtStart;
      failedAtStart = null;
      showFailure(problem);
      return;
    }
    const slot = notedReopens().find((s) => atStart.has(s) && !declined.has(s));
    if (slot === undefined) return;
    busy = true;
    const stored = await app.storage.list().catch(() => null);
    const found = stored?.find((d) => d.slot === slot);
    if (stored !== null && found === undefined) {
      // Deleted since (by the user, in another window): nothing to offer.
      removeNote(slot);
      busy = false;
      void next();
      return;
    }
    notice.show({
      text: () =>
        i18n.t("web:reopen.offer", {
          title: found?.title || i18n.t("web:reopen.untitled"),
        }),
      detail: () => i18n.t("web:reopen.explain"),
      buttons: [
        {
          id: "reopen-later",
          label: () => i18n.t("web:update.later"),
          run: () => {
            declined.add(slot);
            notice.hide();
            busy = false;
            void next();
          },
        },
        {
          id: "reopen-open",
          label: () => i18n.t("web:reopen.open"),
          run: async () => {
            notice.hide();
            const result = await app.openStored(slot).catch((error: unknown): Notice => ({
              code: "stored-damaged",
              severity: "error",
              cause: error,
            }));
            removeNote(slot);
            busy = false;
            if (!("ok" in result)) showFailure(result);
            else if (result.ok) void next();
            else showFailure(result.problem);
          },
        },
      ],
    });
  };

  const showFailure = (problem: Notice): void => {
    busy = true;
    notice.show({
      text: () => i18n.t("web:reopen.failed"),
      detail: () => noticeText(i18n, problem),
      buttons: [
        {
          id: "reopen-dismiss",
          label: () => i18n.t("web:notice.dismiss"),
          run: () => {
            notice.hide();
            busy = false;
            void next();
          },
        },
      ],
    });
  };

  app.subscribe(() => void next());
  void next();
}

// --- Updating ---------------------------------------------------------------

/**
 * Closes what is open so that the page can reload into a new version without
 * losing work. Resolves to true when the page may reload: the presentation is
 * closed with everything stored (and noted, to be opened again), or nothing is
 * open. False when the user kept it open (from the editor's offer to save).
 * `waiting` is called while the editor's offer is shown.
 */
async function closeForUpdate(
  app: EditorApp | null,
  waiting: () => void,
): Promise<boolean> {
  const doc = app?.state.document ?? null;
  if (app === null || doc === null || doc.state.phase === "closed") return true;
  const slot = doc.session.slot;
  // Noted first: if the tab goes while closing or waiting for the new
  // version, the next start still opens it. A store in memory keeps
  // nothing over a reload, so nothing is noted then.
  const noted = !app.state.noStorage;
  if (noted) addNote(slot);
  let phase = await doc.close().catch(() => doc.state.phase);
  if (phase !== "closed") {
    // The editor offers to save as a file; wait for what the user does.
    waiting();
    phase = await new Promise((resolve) => {
      const stop = doc.subscribe((state) => {
        if (state.phase === "closed" || state.phase === "open") {
          stop();
          resolve(state.phase);
        }
      });
      if (doc.state.phase === "closed" || doc.state.phase === "open") {
        stop();
        resolve(doc.state.phase);
      }
    });
  }
  if (phase !== "closed") {
    if (noted) removeNote(slot);
    return false;
  }
  return true;
}

/** The program, or null if it has not started within a moment (or failed to start). */
async function startedApp(app: Promise<EditorApp>): Promise<EditorApp | null> {
  return Promise.race([
    app.catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), START_WAIT_MS)),
  ]);
}

/**
 * Registers the service worker and watches for new versions. Does nothing in
 * the development server, nor where the browser has no service workers (the
 * program then simply needs the network to start).
 */
export function startOffline(options: {
  readonly i18n: I18n;
  readonly app: Promise<EditorApp>;
}): void {
  void options.app.then((app) => offerNoted(options.i18n, app)).catch(() => {});
  if (import.meta.env.DEV || !("serviceWorker" in navigator)) return;
  const container = navigator.serviceWorker;
  // A page that had a worker before this load: a newer one is an update.
  // On the first visit the first worker is not news.
  const hadWorker = container.controller !== null;
  const notice = new CornerNotice(options.i18n, "galatsa-update");
  let updating = false;

  const ready = (registration: ServiceWorkerRegistration, failed = false): void =>
    notice.show({
      text: () => options.i18n.t(failed ? "web:update.notStored" : "web:update.ready"),
      detail: () =>
        options.i18n.t(failed ? "web:update.notStoredHelp" : "web:update.explain"),
      buttons: [
        {
          id: "update-later",
          label: () => options.i18n.t("web:update.later"),
          run: () => notice.hide(),
        },
        {
          id: "update-now",
          label: () => options.i18n.t("web:update.now"),
          run: () => update(registration),
        },
      ],
    });

  const update = async (registration: ServiceWorkerRegistration): Promise<void> => {
    if (updating) return;
    updating = true;
    notice.show({ text: () => options.i18n.t("web:update.working"), buttons: [] });
    try {
      const app = await startedApp(options.app);
      if (!(await closeForUpdate(app, () => notice.hide()))) {
        ready(registration, true);
        return;
      }
      const waiting = registration.waiting;
      if (waiting !== null) {
        const takenOver = new Promise((resolve) => {
          container.addEventListener("controllerchange", resolve, { once: true });
          setTimeout(resolve, TAKEOVER_WAIT_MS);
        });
        waiting.postMessage({ type: SKIP_WAITING });
        await takenOver;
      }
      location.reload();
    } catch (error) {
      console.error(error);
      ready(registration, true);
    } finally {
      updating = false;
    }
  };

  const announce = (registration: ServiceWorkerRegistration): void => {
    if (!updating) ready(registration);
  };

  void container
    .register("./sw.js")
    .then((registration) => {
      if (registration.waiting !== null && hadWorker) announce(registration);
      const watch = (installing: ServiceWorker | null): void => {
        installing?.addEventListener("statechange", () => {
          if (installing.state === "installed" && container.controller !== null)
            announce(registration);
        });
      };
      // One may already be installing when the page gets here.
      watch(registration.installing);
      registration.addEventListener("updatefound", () => watch(registration.installing));
      // Another window let a new version take over: this page still runs
      // the old one, and offers the same switch.
      container.addEventListener("controllerchange", () => {
        if (hadWorker) announce(registration);
      });
      setInterval(() => {
        if (navigator.onLine) registration.update().catch(() => {});
      }, CHECK_EVERY_MS);
    })
    .catch((error: unknown) => {
      // The program runs as before; it just needs the network to start.
      console.warn(error);
    });
}
