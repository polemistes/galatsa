// SPDX-License-Identifier: GPL-3.0-or-later

// The desktop app as an ordinary program (docs/adr/XXXX-desktop-integration.md):
// the window's title with the file's name and a mark for unsaved work, the
// question before closing with unsaved work (and the last changes stored
// before the window closes), the recent files the app remembers, and the
// keys a browser keeps for itself: new, open, close, full screen.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { EditorApp } from "@galatsa/editor";
import {
  pickFileToOpen,
  type FileSource,
  type RecentFile,
  type RecentFiles,
} from "@galatsa/storage";
import { pathTarget } from "./platform.ts";

interface Remembered {
  readonly path: string;
  readonly name: string;
  readonly at: number;
}

/** The recent files the app remembers (Rust's `remembered.rs`), by path. */
export function desktopRecentFiles(): RecentFiles {
  return {
    async list(): Promise<RecentFile[]> {
      const list = await invoke<Remembered[]>("recent_list");
      return list.map((f) => ({ id: f.path, name: f.name, at: f.at, handle: f.path }));
    },
    async add(handle: unknown) {
      if (typeof handle === "string") await invoke("recent_add", { path: handle });
    },
    async remove(id: string) {
      await invoke("recent_remove", { path: id });
    },
  };
}

/** A recent file as a file to open: its path. */
export function recentSource(file: RecentFile): FileSource {
  return pathTarget(String(file.handle));
}

/** The name shown for the open document: its file, or the name a save suggests. */
function documentName(app: EditorApp): string | null {
  const doc = app.state.document;
  if (doc === null) return null;
  return doc.state.file ?? doc.suggestedName();
}

/** Keeps the window's title: the document's name, marked while not saved to its file. */
function keepTitle(app: EditorApp): void {
  let last = "";
  let unsubscribeDoc: (() => void) | null = null;
  let watched: unknown = null;
  const update = (): void => {
    const doc = app.state.document;
    if (doc !== watched) {
      unsubscribeDoc?.();
      unsubscribeDoc = doc?.subscribe(update) ?? null;
      watched = doc;
    }
    const name = documentName(app);
    const title =
      name === null
        ? app.i18n.t("web:page.title")
        : app.i18n.t(
            doc!.state.status.unsavedToFile
              ? "web:desktop.title.unsaved"
              : "web:desktop.title",
            { name: name.replace(/\.galatsa$/, "") },
          );
    if (title !== last) {
      last = title;
      document.title = title;
      void invoke("set_title", { title }).catch(() => {});
    }
  };
  app.subscribe(update);
  app.i18n.subscribe(update);
  update();
}

/**
 * Closing the window: asks about work not saved to its file (save, don't
 * save, cancel), then closes the document as anywhere in the program, so
 * that the last changes are stored, then the window. If the store could not
 * take everything, the document's own offer to save as a file shows, and
 * the window stays.
 */
async function closing(app: EditorApp): Promise<void> {
  const keep = () => invoke("keep_window").catch(() => {});
  const doc = app.state.document;
  if (doc !== null && doc.state.status.unsavedToFile && !doc.state.volatile) {
    const t = (key: string, values?: Record<string, string>) =>
      app.i18n.t(`web:${key}`, values);
    const name = (documentName(app) ?? "").replace(/\.galatsa$/, "");
    const answer = await invoke<string>("ask_close", {
      title: t("desktop.close.title"),
      message: t("desktop.close.message", { name }),
      save: t("desktop.close.save"),
      discard: t("desktop.close.discard"),
      cancel: t("desktop.close.cancel"),
    });
    if (answer === "cancel") return void (await keep());
    if (answer === "save") {
      const saved = await doc.saveFile();
      if (saved === null || !saved.ok) return void (await keep());
    }
  }
  if (doc !== null && doc.state.phase === "open") {
    const phase = await doc.close();
    if (phase !== "closed") return void (await keep());
  }
  await invoke("close_window");
}

/** True while the keyboard is in a field or a text being edited. */
function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return (
    el !== null &&
    (el.isContentEditable ||
      el.tagName === "INPUT" ||
      el.tagName === "TEXTAREA" ||
      el.tagName === "SELECT")
  );
}

/** The keys a browser keeps: here the program's. */
function keys(app: EditorApp): void {
  const mac = /Mac/.test(navigator.platform);
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "F11") {
        event.preventDefault();
        void invoke<boolean>("is_fullscreen").then((full) =>
          invoke("set_fullscreen", { on: !full }),
        );
        return;
      }
      const mod = mac ? event.metaKey : event.ctrlKey;
      if (!mod || event.altKey || event.shiftKey || typing(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "n") {
        event.preventDefault();
        void app.newPresentation();
      } else if (key === "o") {
        event.preventDefault();
        void (async () => {
          const source = await pickFileToOpen(app.i18n.t("editor:file.type"));
          if (source === null) return;
          const result = await app.openFile(source);
          if (!result.ok) app.state.document?.addNotices([result.problem]);
        })();
      } else if (key === "w") {
        event.preventDefault();
        void app.showLibrary();
      }
    },
    { capture: true },
  );
}

/** Starts the integration once the program runs. */
export async function integrate(app: EditorApp): Promise<void> {
  keepTitle(app);
  keys(app);
  await listen("galatsa://close-requested", () => {
    void closing(app).catch(async (error) => {
      console.error(error);
      await invoke("close_window");
    });
  });
}
