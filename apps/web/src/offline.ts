// SPDX-License-Identifier: GPL-3.0-or-later

// The page's side of the web edition without a network (docs/adr/0027):
// registers the service worker (src/service-worker.ts, built as sw.js), links
// the manifest of the interface language, and, when a new version has been
// published and is ready, tells the user and lets them choose when to switch.
//
// Switching never happens under the user: only "Update now" does it, and
// only after the open presentation is closed with everything stored (the
// editor's own close, which offers to save as a file when it cannot store).
// The page then notes the presentation in sessionStorage, lets the new
// version take over and reloads; at start, `takeReopen` gives the
// presentation to open again.

import type { EditorApp } from "@galatsa/editor";
import type { I18n } from "@galatsa/i18n";
import { SKIP_WAITING } from "./service-worker.ts";

/** sessionStorage key: the stored presentation to open again after an update. */
const REOPEN_KEY = "galatsa.reopen";
/** How often a running page asks whether a new version has been published. */
const CHECK_EVERY_MS = 60 * 60 * 1000;
/** How long the page waits for the new version to take over before it reloads anyway. */
const TAKEOVER_WAIT_MS = 5000;

/** The stored presentation the page closed for an update, once; null if none. */
export function takeReopen(): string | null {
  try {
    const slot = sessionStorage.getItem(REOPEN_KEY);
    sessionStorage.removeItem(REOPEN_KEY);
    return slot;
  } catch {
    return null;
  }
}

function noteReopen(slot: string | null): void {
  try {
    if (slot === null) sessionStorage.removeItem(REOPEN_KEY);
    else sessionStorage.setItem(REOPEN_KEY, slot);
  } catch {
    // Without sessionStorage the update still happens; the presentation is
    // then found among the stored ones, not opened by itself.
  }
}

/** Links the manifest of the page's language (the build makes one per language). */
export function linkManifest(locale: string): void {
  const link = document.querySelector<HTMLLinkElement>("link[rel=manifest]");
  if (link === null) return;
  const href = `./manifest.${locale}.webmanifest`;
  if (link.getAttribute("href") !== href) link.setAttribute("href", href);
}

/**
 * Closes what is open so that the page can reload into a new version without
 * losing work. Resolves to true when the page may reload: the presentation is
 * closed with everything stored (and noted to be opened again), or nothing is
 * open. False when the user kept it open (from the editor's offer to save).
 */
async function closeForUpdate(app: EditorApp): Promise<boolean> {
  const doc = app.state.document;
  if (doc === null || doc.state.phase === "closed") return true;
  const slot = doc.session.slot;
  let phase = await doc.close();
  if (phase !== "closed") {
    // The editor offers to save as a file; wait for what the user does.
    phase = await new Promise((resolve) => {
      const stop = doc.subscribe((state) => {
        if (state.phase === "closed" || state.phase === "open") {
          stop();
          resolve(state.phase);
        }
      });
    });
  }
  if (phase !== "closed") return false;
  // The store keeps it (a store in memory does not, but then the editor's
  // offer has had the user save it as a file or let it go).
  if (!app.state.noStorage) noteReopen(slot);
  return true;
}

/** The notice of a new version, in the page's corner, in the page's language. */
class UpdateNotice {
  readonly #box = document.createElement("div");
  readonly #text = document.createElement("p");
  readonly #explain = document.createElement("p");
  readonly #now = document.createElement("button");
  readonly #later = document.createElement("button");
  readonly #i18n: I18n;
  #state: "ready" | "working" | "not-stored" = "ready";

  constructor(i18n: I18n, onUpdate: () => void) {
    this.#i18n = i18n;
    this.#box.className = "galatsa-update";
    this.#box.setAttribute("role", "status");
    this.#box.hidden = true;
    Object.assign(this.#box.style, {
      position: "fixed",
      right: "12px",
      bottom: "12px",
      zIndex: "1000",
      maxWidth: "min(24rem, calc(100% - 24px))",
      padding: "10px 12px",
      background: "#fff",
      border: "1px solid #cbd5e1",
      borderRadius: "6px",
      boxShadow: "0 2px 8px rgba(0, 0, 0, 0.18)",
      font: "14px/1.4 system-ui, sans-serif",
      color: "#0f172a",
    });
    this.#text.style.margin = "0 0 4px";
    this.#text.style.fontWeight = "600";
    Object.assign(this.#explain.style, {
      margin: "0 0 8px",
      fontSize: "13px",
      color: "#475569",
    });
    const buttons = document.createElement("div");
    Object.assign(buttons.style, { display: "flex", gap: "8px", justifyContent: "end" });
    this.#now.type = "button";
    this.#now.dataset["id"] = "update-now";
    this.#later.type = "button";
    this.#later.dataset["id"] = "update-later";
    this.#now.addEventListener("click", onUpdate);
    this.#later.addEventListener("click", () => (this.#box.hidden = true));
    buttons.append(this.#later, this.#now);
    this.#box.append(this.#text, this.#explain, buttons);
    document.body.append(this.#box);
    i18n.subscribe(() => this.#render());
    this.#render();
  }

  show(state: "ready" | "working" | "not-stored"): void {
    this.#state = state;
    this.#box.hidden = false;
    this.#render();
  }

  #render(): void {
    const t = (key: string) => this.#i18n.t(key);
    this.#text.textContent =
      this.#state === "working"
        ? t("web:update.working")
        : this.#state === "not-stored"
          ? t("web:update.notStored")
          : t("web:update.ready");
    this.#explain.textContent = t("web:update.explain");
    this.#explain.hidden = this.#state !== "ready";
    this.#now.textContent = t("web:update.now");
    this.#later.textContent = t("web:update.later");
    this.#now.disabled = this.#state === "working";
    this.#later.disabled = this.#state === "working";
  }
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
  if (import.meta.env.DEV || !("serviceWorker" in navigator)) return;
  const container = navigator.serviceWorker;
  // A page that had a worker before this load: a newer one is an update.
  // On the first visit the first worker is not news.
  const hadWorker = container.controller !== null;
  let notice: UpdateNotice | null = null;
  let updating = false;

  const update = async (registration: ServiceWorkerRegistration): Promise<void> => {
    if (updating) return;
    updating = true;
    notice?.show("working");
    try {
      if (!(await closeForUpdate(await options.app))) {
        notice?.show("not-stored");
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
      notice?.show("not-stored");
    } finally {
      updating = false;
    }
  };

  const announce = (registration: ServiceWorkerRegistration): void => {
    notice ??= new UpdateNotice(options.i18n, () => void update(registration));
    if (!updating) notice.show("ready");
  };

  void container
    .register("./sw.js")
    .then((registration) => {
      if (registration.waiting !== null && hadWorker) announce(registration);
      registration.addEventListener("updatefound", () => {
        const installing = registration.installing;
        installing?.addEventListener("statechange", () => {
          if (installing.state === "installed" && container.controller !== null)
            announce(registration);
        });
      });
      // Another window let a new version take over: this page still runs
      // the old one, and offers the same switch.
      container.addEventListener("controllerchange", () => {
        if (hadWorker && !updating) announce(registration);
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
