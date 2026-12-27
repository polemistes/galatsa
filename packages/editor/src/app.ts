// SPDX-License-Identifier: GPL-3.0-or-later

// The editor program around the editor core: the storage layer (IndexedDB,
// with checkpoints built in a worker), the recovery offers at start
// (docs/adr/0006, section 7.1), opening a document, the editor over it, and
// the Svelte interface for panels and the storage dialogs; the start page
// with the stored presentations (docs/adr/0033-library.md).

import type { AssetId } from "@galatsa/core";
import type { ContributionId, Mode } from "@galatsa/extension-api";
import type {
  EditExtension,
  LoadProblem,
  ShortcutConflict,
  ViewExtension,
} from "@galatsa/extension-api/editing";
import type { I18n } from "@galatsa/i18n";
import {
  DocumentStorage,
  fileHandleTarget,
  indexedDbBackend,
  indexedDbRecentFiles,
  memoryBackend,
  pickFileToOpen,
  workerEncoder,
  type DiscardResult,
  type FileSource,
  type FileStamp,
  type FileTarget,
  type Notice,
  type NoticeCode,
  type OpenResult,
  type PresentationLibrary,
  type RecentFile,
  type RecentFiles,
  type RecoveryOffer,
  type StorageBackend,
  type StorageSession,
  type WorkerLike,
} from "@galatsa/storage";
import type { About } from "./about.ts";
import type { Example, ExampleOutcome } from "./examples.ts";
import type { FetchedData, KeptData } from "./kept-data.ts";
import { mountEditor } from "./dom.ts";
import { acceptsInput, EditorDocument } from "./document.ts";
import { Editor } from "./editor.ts";
import { topLevel } from "./services.ts";
import { loadExtensions } from "./extensions.ts";
import { sessionAssetStore } from "./assets.ts";
import { assetImages } from "./images.ts";
import { keepThumbnail, type ThumbnailKeeper } from "./library-thumbnail.ts";
import { checkDiscardFile, type DiscardFileCheck } from "./recovery.ts";
import {
  browserSettingsStorage,
  MODE_SETTING,
  MOTION_SETTING,
  UserSettings,
} from "./user-settings.ts";

export type AppPhase =
  | "starting"
  /** Work from a program that stopped is offered (`offers`). */
  | "recovery"
  | "opening"
  | "editing"
  /** The document was closed. */
  | "closed"
  /** The start page: the stored presentations ("My presentations"). */
  | "library"
  /** Nothing could be opened (`problem`). */
  | "failed";

export interface AppState {
  readonly phase: AppPhase;
  readonly offers: readonly RecoveryOffer[];
  readonly editor: Editor | null;
  readonly document: EditorDocument | null;
  /** Why opening failed: for "failed", or with the recovery offers. */
  readonly problem: Notice | null;
  /** The browser's storage could not be used: nothing is stored automatically. */
  readonly noStorage: boolean;
  /** Extensions left out at start. */
  readonly problems: readonly LoadProblem[];
  /** Shortcuts claimed twice in the current mode. */
  readonly conflicts: readonly ShortcutConflict[];
  /**
   * A file being read (`openFile`): its name and how far, in per cent (its
   * assets copied into the store and checked); `cancelOpen` stops it. The
   * open document stays meanwhile.
   */
  readonly reading: { readonly name: string; readonly percent: number } | null;
}

export interface EditorAppOptions {
  /** The element the program fills: the canvas and the panels go inside. */
  readonly root: HTMLElement;
  readonly i18n: I18n;
  /** The program's extensions; the basics extension is loaded before them. */
  readonly extensions: readonly (ViewExtension | EditExtension)[];
  /** Starts the checkpoint worker ("@galatsa/storage/checkpoint-worker"). */
  readonly createWorker?: () => WorkerLike;
  /** Default IndexedDB; the memory store if that cannot be opened. */
  readonly backend?: () => Promise<StorageBackend>;
  /**
   * What to open when no recovered work is restored: a document, or the
   * start page ("library").
   */
  readonly openDefault: (storage: DocumentStorage) => Promise<OpenResult | "library">;
  /** The list of recent files; default the browser's, where it can keep file handles. */
  readonly recentFiles?: () => Promise<RecentFiles | null>;
  /**
   * The file a recent file's way back leads to; default a browser's file
   * handle (`fileHandleTarget`). The desktop app keeps paths.
   */
  readonly recentSource?: (file: RecentFile) => FileSource;
  readonly defaultTool?: ContributionId;
  /**
   * The mode to start in, for this page only (a `mode` in its address);
   * without it, the user's setting (`MODE_SETTING`, docs/adr/0047).
   */
  readonly mode?: Mode;
  /** Draws the interface (the editor's `renderEditorUi`); left out in tests. */
  readonly renderUi?: (app: EditorApp, container: HTMLElement) => () => void;
  /** Called when an editor is created over a document (after it is fitted). */
  readonly onEditor?: (editor: Editor) => void;
  /** The user's settings; default those kept in the browser's localStorage. */
  readonly settings?: UserSettings;
  /** The fine map data the user can keep on the machine; left out where all of it is there. */
  readonly mapData?: KeptData;
  /** What the user has had fetched from services of others, and can take away. */
  readonly fetchedData?: readonly FetchedData[];
  /** What "About Galatsa" tells; without it the settings do not offer it. */
  readonly about?: About;
  /** Finished presentations to look at (docs/adr/0091-an-example-with-maps.md). */
  readonly examples?: readonly Example[];
}

/** Notices of a file that opened damaged: it does not become the place saves go without asking. */
const DAMAGE: ReadonlySet<NoticeCode> = new Set([
  "document-recovered",
  "content-quarantined",
  "assets-damaged",
  "assets-missing",
]);

/** True if a file opened with notices that it was damaged (`DAMAGE`). */
export function openedDamaged(notices: readonly Notice[]): boolean {
  return notices.some((n) => DAMAGE.has(n.code));
}

/**
 * A page can go without a word: when it is hidden or left, what a tool holds
 * back until the user is done (what a map is to show) is written, so that it
 * is stored. And what could not be made without the network is tried again
 * when it is back (docs/adr/0074-inserting-a-map.md).
 */
function keepWhatIsHeld(editor: Editor): () => void {
  const settle = (): void => editor.tools.settle();
  const hidden = (): void => {
    if (document.visibilityState === "hidden") settle();
  };
  const online = (): void => editor.derived.retry();
  // Before the document's own listener, which asks whether work would be lost.
  window.addEventListener("beforeunload", settle, true);
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("online", online);
  return () => {
    window.removeEventListener("beforeunload", settle, true);
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("online", online);
  };
}

/** How long opening a file waits for the open document's last changes to be stored. */
const FLUSH_WAIT_MS = 5000;

/** The checkpoint encoder in a worker, or on this thread if the worker cannot start. */
function encoderFor(createWorker: (() => WorkerLike) | undefined) {
  if (!createWorker) return undefined;
  try {
    return workerEncoder(createWorker());
  } catch {
    return undefined;
  }
}

export class EditorApp {
  readonly i18n: I18n;
  readonly storage: DocumentStorage;
  /** The stored presentations, for the start page: the store itself. */
  readonly library: PresentationLibrary;
  /** Files opened or saved lately, where the browser can keep a way back to them. */
  readonly recentFiles: Promise<RecentFiles | null>;
  /** The user's settings (user-settings.ts), for every document. */
  readonly settings: UserSettings;
  /** What the settings show beside the user's choices. */
  readonly mapData: KeptData | null;
  readonly fetchedData: readonly FetchedData[];
  readonly about: About | null;
  readonly examples: readonly Example[];
  /** Reads of original image files by the renderer, for the open document (tests, diagnosis). */
  readonly imageStats = { originalReads: 0 };
  readonly #options: EditorAppOptions;
  readonly #loaded: ReturnType<typeof loadExtensions>;
  readonly #stage: HTMLElement;
  readonly #ui: HTMLElement;
  #state: AppState;
  /** The settings were made here (not given), and are disposed of here. */
  readonly #ownSettings: boolean;
  readonly #listeners = new Set<(state: AppState) => void>();
  #unmountCanvas: (() => void) | null = null;
  #unmountUi: (() => void) | null = null;
  #stopDocument: (() => void) | null = null;
  #stopEditor: (() => void) | null = null;
  /** The open document's picture for the start page. */
  #thumbnail: ThumbnailKeeper | null = null;
  /** The open document is being closed to go to the start page. */
  #toLibrary = false;
  /** Stops the file `openFile` is reading. */
  #readControl: AbortController | null = null;

  private constructor(
    options: EditorAppOptions,
    storage: DocumentStorage,
    noStorage: boolean,
  ) {
    this.#options = options;
    this.i18n = options.i18n;
    this.storage = storage;
    this.library = storage;
    this.recentFiles = (options.recentFiles ?? (() => indexedDbRecentFiles()))().catch(
      () => null,
    );
    this.#ownSettings = options.settings === undefined;
    this.settings = options.settings ?? new UserSettings(browserSettingsStorage());
    this.mapData = options.mapData ?? null;
    this.fetchedData = options.fetchedData ?? [];
    this.about = options.about ?? null;
    this.examples = options.examples ?? [];
    this.#loaded = loadExtensions(options.i18n, options.extensions);
    const root = options.root;
    root.replaceChildren();
    // The canvas and the panels are placed over each other inside the root.
    if (getComputedStyle(root).position === "static") root.style.position = "relative";
    root.style.overflow = "hidden";
    this.#stage = document.createElement("div");
    this.#stage.className = "galatsa-stage";
    Object.assign(this.#stage.style, { position: "absolute", inset: "0" });
    this.#ui = document.createElement("div");
    this.#ui.className = "galatsa-ui";
    root.append(this.#stage, this.#ui);
    this.#state = {
      phase: "starting",
      offers: [],
      editor: null,
      document: null,
      problem: null,
      noStorage,
      problems: this.#loaded.problems,
      conflicts: this.#loaded.conflicts[options.mode ?? this.settings.get(MODE_SETTING)],
      reading: null,
    };
    this.#unmountUi = options.renderUi?.(this, this.#ui) ?? null;
  }

  /** Starts the program: the store, then recovery offers or the default document. */
  static async start(options: EditorAppOptions): Promise<EditorApp> {
    let backend: StorageBackend;
    let noStorage = false;
    try {
      backend = await (options.backend ?? (() => indexedDbBackend()))();
    } catch {
      backend = memoryBackend();
      noStorage = true;
    }
    const encodeCheckpoint = encoderFor(options.createWorker);
    const storage = new DocumentStorage({
      backend,
      ...(encodeCheckpoint ? { encodeCheckpoint } : {}),
    });
    const app = new EditorApp(options, storage, noStorage);
    const offers = await storage.recoverable().catch(() => []);
    if (offers.length > 0) app.#set({ phase: "recovery", offers });
    else await app.openDefault();
    return app;
  }

  get state(): AppState {
    return this.#state;
  }

  get host() {
    return this.#loaded.host;
  }

  subscribe(listener: (state: AppState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(change: Partial<AppState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of [...this.#listeners]) {
      try {
        listener(this.#state);
      } catch (error) {
        console.error(error);
      }
    }
  }

  /**
   * Leaves room around the canvas for the interface's bars (the toolbar above
   * it, the side panels at its left and right), in CSS pixels, so that they
   * never cover what the user works on (docs/adr/0016, docs/adr/0018).
   */
  setStageInsets(insets: {
    readonly top: number;
    readonly left: number;
    readonly right?: number;
  }): void {
    this.#stage.style.top = `${Math.max(0, insets.top)}px`;
    this.#stage.style.left = `${Math.max(0, insets.left)}px`;
    this.#stage.style.right = `${Math.max(0, insets.right ?? 0)}px`;
  }

  /** Opens what the program opens when no recovered work is restored. */
  async openDefault(): Promise<void> {
    this.#set({ phase: "opening", offers: [] });
    const result = await this.#options.openDefault(this.storage);
    if (result === "library")
      this.#set({ phase: "library", editor: null, document: null });
    else await this.#show(result);
  }

  /**
   * Goes to the start page. The open document is closed first, as closing
   * it does anywhere (docs/adr/0006, section 7.1): its picture is brought up
   * to date, and if not everything is stored, the offer to save as a file
   * comes first and the start page only once the document is closed (false
   * then; true once the start page shows).
   */
  async showLibrary(): Promise<boolean> {
    const doc = this.#state.document;
    if (doc === null || this.#state.phase !== "editing") {
      if (this.#state.phase !== "starting" && this.#state.phase !== "opening")
        this.#set({ phase: "library", editor: null, document: null });
      return this.#state.phase === "library";
    }
    if (doc.state.phase !== "open") return false;
    await this.#thumbnail?.now();
    this.#toLibrary = true;
    const phase = await doc.close();
    return phase === "closed";
  }

  /** A new, empty presentation in place of the open document (or the start page). */
  async newPresentation(): Promise<void> {
    const session = await this.storage.create();
    await this.#replaceWith({ ok: true, session, notices: [] });
  }

  /**
   * Opens a file from the list of recent files, as `openFile` does: from the
   * disk, so it is the file as it is now. The browser may ask for permission
   * to read it.
   */
  async openRecent(file: RecentFile): Promise<OpenResult> {
    return this.openFile(
      this.#options.recentSource?.(file) ??
        fileHandleTarget(file.handle as FileSystemFileHandle),
    );
  }

  /** Notes a file opened or saved in the list of recent files, where there is one. */
  #noteRecent(source: FileSource): void {
    const handle = source.handle;
    if (handle === undefined) return;
    void this.recentFiles.then((recent) => recent?.add(handle, source.name));
  }

  /**
   * Opens a presentation file the user picked (`pickFileToOpen`) in place of
   * the open document, as a new stored document. The open document is stored
   * first (a flush, waited for at most five seconds) and its session closed;
   * the interface asks before this when it has changes not saved to a file
   * (docs/adr/0016). If the file cannot be opened, the open document stays,
   * and the result says why.
   */
  async openFile(source: FileSource): Promise<OpenResult> {
    const target = "write" in source ? (source as FileTarget) : undefined;
    // One file is read at a time: a new one stops the one being read (the
    // user chose another), which leaves nothing behind.
    this.#readControl?.abort();
    const control = new AbortController();
    this.#readControl = control;
    this.#set({ reading: { name: source.name, percent: 0 } });
    let result: OpenResult;
    let fileStamp: FileStamp | null;
    try {
      // The file's state before it is read, so that a later save can tell
      // whether someone else wrote it in between.
      fileStamp = (await target?.stat?.().catch(() => null)) ?? null;
      result = await this.storage.openFile(source, {
        signal: control.signal,
        progress: (done, total) => {
          const percent = total > 0 ? Math.floor((done / total) * 100) : 0;
          if (this.#readControl === control && this.#state.reading?.percent !== percent)
            this.#set({ reading: { name: source.name, percent } });
        },
      });
    } finally {
      if (this.#readControl === control) {
        this.#readControl = null;
        this.#set({ reading: null });
      }
    }
    if (!result.ok) return result;
    this.#noteRecent(source);
    // A file the browser can write in place is saved to again without
    // asking; not one that opened damaged, which the first save must not
    // overwrite with what could be read of it.
    const damaged = openedDamaged(result.notices);
    const file = damaged || target === undefined ? undefined : { target, fileStamp };
    await this.#replaceWith(result, file);
    return result;
  }

  /**
   * Opens a document the store keeps (`DocumentStorage.list`) in place of the
   * open one, as `openFile` does. The web page uses it to open again the
   * presentation that was open before an update (docs/adr/0027). If it
   * cannot be opened, the open document stays, and the result says why.
   */
  async openStored(slot: string): Promise<OpenResult> {
    const result = await this.storage.open(slot);
    if (result.ok) await this.#replaceWith(result);
    return result;
  }

  /**
   * A new presentation from a template (docs/adr/0044-library-part-2.md):
   * an independent copy, opened in place of the open one. Null if it could
   * not be made; otherwise what opening it gave.
   */
  async newFromTemplate(slot: string, title: string): Promise<OpenResult | null> {
    const made = await this.library.newFromTemplate(slot, { title });
    return made === null ? null : this.openStored(made);
  }

  /**
   * Opens an example in the program's language, as a presentation of the user's
   * own (docs/adr/0091-an-example-with-maps.md). Its file is fetched before anything
   * else, so that nothing is closed for one that is not to be had; the open
   * presentation is then stored and closed as on the way to the start page, and
   * is found there. One opened before and not changed since is opened again.
   */
  async openExample(example: Example): Promise<ExampleOutcome> {
    const title = this.i18n.t(example.title);
    const file = await fetch(example.files[this.i18n.locale].file)
      .then((answer) => (answer.ok ? answer.arrayBuffer() : null))
      .catch(() => null);
    if (file === null) return "absent";
    if (this.#state.document !== null && !(await this.showLibrary())) return "held";
    const before = (await this.library.list().catch(() => [])).find(
      (doc) => doc.title === title && doc.changedAt === doc.createdAt && !doc.open,
    );
    if (before === undefined || !(await this.openStored(before.slot)).ok) {
      const result = await this.storage.importFile(new Uint8Array(file));
      if (!result.ok) return "absent";
      await this.#replaceWith(result);
    }
    return "opened";
  }

  /**
   * Keeps the open presentation as a template: a copy of it, as it is now,
   * listed with the templates on the start page. False if it could not be made.
   */
  async saveAsTemplate(title: string): Promise<boolean> {
    const document = this.#state.document;
    if (document === null) return false;
    await document.session.flush().catch(() => false);
    return (await this.library.saveAsTemplate(document.session.slot, { title })) !== null;
  }

  /**
   * Opens an earlier version of the open document as a new presentation of
   * its own (docs/adr/0043-version-history.md), in place of the open one,
   * which is stored and closed as when another is opened. False if the copy
   * could not be made or opened; the open document then stays.
   */
  async openVersionCopy(version: string, title: string): Promise<boolean> {
    const document = this.#state.document;
    if (document === null) return false;
    const slot = await this.storage.copyVersion(document.session.slot, version, {
      title,
    });
    if (slot === null) return false;
    return (await this.openStored(slot)).ok;
  }

  /**
   * Stops reading the file `openFile` is reading, if any: nothing of it is
   * kept, and `openFile` says it was cancelled ("open-cancelled").
   */
  cancelOpen(): void {
    this.#readControl?.abort();
  }

  /** Stores and closes the open document (if any), then shows the opened one. */
  async #replaceWith(
    result: Extract<OpenResult, { ok: true }>,
    file?: { target: FileTarget; fileStamp: FileStamp | null },
  ): Promise<void> {
    const previous = this.#state.document;
    await this.#thumbnail?.now();
    this.#closeEditor();
    this.#set({ phase: "opening", editor: null, document: null });
    if (previous !== null) {
      await Promise.race([
        previous.session.flush().catch(() => false),
        new Promise((resolve) => setTimeout(resolve, FLUSH_WAIT_MS)),
      ]);
      await previous.session.close({ evenIfUnstored: true }).catch(() => undefined);
      previous.dispose();
    }
    await this.#show(result, file);
  }

  async #show(
    result: OpenResult | { ok: true; session: StorageSession; notices: Notice[] },
    file?: { target: FileTarget; fileStamp: FileStamp | null },
  ): Promise<void> {
    if (!result.ok) {
      this.#set({ phase: "failed", problem: result.problem });
      return;
    }
    this.#closeEditor();
    const session = result.session;
    const doc = new EditorDocument(
      session,
      {
        i18n: this.i18n,
        volatile: this.#state.noStorage,
        onSavedTo: (target) => this.#noteRecent(target),
        ...(file ? { file: file.target, fileStamp: file.fileStamp } : {}),
      },
      result.notices,
    );
    let editor: Editor | null = null;
    this.imageStats.originalReads = 0;
    // Images are drawn from their stored reduced versions; files imported
    // into the document get theirs made when they are added (docs/adr/0012).
    const images = assetImages(
      session.doc,
      session,
      (assets) => editor?.imagesChanged(assets),
      { stats: this.imageStats },
    );
    editor = new Editor({
      doc: session.doc,
      host: this.#loaded.host,
      i18n: this.i18n,
      images,
      assetStore: sessionAssetStore(session),
      adoptAssets: (ids) => this.#adoptAssets(session, ids),
      motion: () => this.settings.get(MOTION_SETTING),
      settings: this.settings,
      mode: this.#options.mode ?? this.settings.get(MODE_SETTING),
      ...(this.#options.defaultTool ? { defaultTool: this.#options.defaultTool } : {}),
    });
    this.#unmountCanvas = mountEditor(editor, this.#stage, this.i18n, this.settings);
    const created = editor;
    doc.beforeSave = () => created.settleForSave();
    const stopKeeping = keepWhatIsHeld(created);
    const stopMode = editor.subscribe((change) => {
      if (change === "mode")
        this.#set({ conflicts: this.#loaded.conflicts[created.mode] });
    });
    // The editor follows the user's mode setting when it changes, here or in
    // another tab or window (docs/adr/0047). Only a change of the stored
    // mode counts: a page started with a mode in its address keeps it until
    // the user switches.
    let storedMode = this.settings.get(MODE_SETTING);
    const stopSetting = this.settings.subscribe(() => {
      const next = this.settings.get(MODE_SETTING);
      if (next === storedMode) return;
      storedMode = next;
      created.services.mode.set(next);
    });
    this.#stopEditor = () => {
      stopKeeping();
      stopMode();
      stopSetting();
    };
    this.#thumbnail = keepThumbnail(editor, session);
    this.#stopDocument = doc.subscribe((state) => {
      created.setInputEnabled(acceptsInput(state.phase));
      // The user kept it open after all: not on the way to the start page.
      if (state.phase === "open") this.#toLibrary = false;
      if (state.phase === "closed" && this.#state.document === doc) {
        this.#closeEditor();
        if (this.#toLibrary) {
          this.#toLibrary = false;
          this.#set({ phase: "library", editor: null, document: null });
        } else this.#set({ phase: "closed", editor: null });
      }
    });
    this.#set({ phase: "editing", editor, document: doc, problem: null });
    editor.fitAll();
    this.#fitWhenPlaced(editor);
    this.#options.onEditor?.(editor);
  }

  /**
   * All of a presentation is to be in view when it is opened. On the way from the start
   * page the panels take their room beside the canvas only once it is there, and it is
   * then shown anew, unless the camera has been moved since. An empty one has nothing to
   * show: what is drawn in it at once is not to be gone to.
   */
  #fitWhenPlaced(editor: Editor): void {
    const { camera } = editor.services;
    const [first, width] = [camera.get(), editor.screen.width];
    if (topLevel(editor.live).length === 0) return;
    let frames = 2;
    const look = (): void => {
      if (this.#state.editor !== editor) return;
      if (--frames > 0) {
        requestAnimationFrame(look);
        return;
      }
      const now = camera.get();
      const isAsItWas = (["space", "cx", "cy", "zoom"] as const).every(
        (key) => now[key] === first[key],
      );
      if (isAsItWas && editor.screen.width !== width) editor.fitAll();
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(look);
  }

  /**
   * Copies the bytes (and reduced versions) of pasted assets this document's
   * store does not have from another stored document that has them. Returns
   * the ones found nowhere.
   */
  async #adoptAssets(
    session: StorageSession,
    ids: readonly AssetId[],
  ): Promise<AssetId[]> {
    const missing: AssetId[] = [];
    for (const id of ids) {
      if (await session.hasAsset(id).catch(() => false)) continue;
      const found = await this.storage.findAsset(id, session.slot).catch(() => null);
      // Stored here from the other document's copy, checked against the id.
      const got =
        found === null ? null : await session.putAsset(found.blob).catch(() => null);
      if (found === null || got !== id) {
        missing.push(id);
        continue;
      }
      if (found.previews.length > 0) await session.putPreviews(id, found.previews);
    }
    return missing;
  }

  #closeEditor(): void {
    this.#thumbnail?.dispose();
    this.#thumbnail = null;
    this.#stopDocument?.();
    this.#stopDocument = null;
    this.#stopEditor?.();
    this.#stopEditor = null;
    this.#unmountCanvas?.();
    this.#unmountCanvas = null;
    this.#state.editor?.dispose();
  }

  // --- Recovery offers (docs/adr/0006, section 7.1) --------------------------

  #without(slot: string): RecoveryOffer[] {
    return this.#state.offers.filter((o) => o.slot !== slot);
  }

  /** After an offer is settled: the next one, or the default document. */
  async #next(offers: RecoveryOffer[]): Promise<void> {
    if (offers.length > 0) this.#set({ offers });
    else await this.openDefault();
  }

  /** "Restore": opens the stored document with the recovered work. */
  async restore(slot: string): Promise<void> {
    this.#set({ phase: "opening" });
    const result = await this.storage.open(slot);
    if (!result.ok) {
      // The offer stays; the problem is shown with it.
      this.#set({ phase: "recovery", problem: result.problem });
      return;
    }
    this.#set({ offers: [], problem: null });
    await this.#show(result);
  }

  /** "Not now": offered again at the next start. */
  async later(slot: string): Promise<void> {
    await this.#next(this.#without(slot));
  }

  /** "Keep it, but don't ask again". */
  async dismiss(slot: string): Promise<void> {
    await this.storage.dismiss(slot).catch(() => {});
    await this.#next(this.#without(slot));
  }

  /**
   * "Discard the changes", for a document saved to a file: the user picks the
   * file (no file handle is kept yet), which is opened before the stored copy
   * goes. Resolves to null if the user did not pick a file. A file that is
   * not the same presentation is refused before anything is discarded
   * ("other-document"); the user can pick again.
   */
  async discard(
    slot: string,
  ): Promise<DiscardResult | Extract<DiscardFileCheck, { ok: false }> | null> {
    const offer = this.#state.offers.find((o) => o.slot === slot);
    if (offer === undefined) return null;
    const picked = await pickFileToOpen(this.i18n.t("editor:file.type"));
    if (picked === null) return null;
    const check = await checkDiscardFile(offer, picked);
    if (!check.ok) return check;
    const result = await this.storage.discardChanges(slot, check.file);
    if (result.ok) {
      this.#set({ offers: this.#without(slot) });
      await this.#show(result);
    }
    return result;
  }

  /** "Delete the presentation", after the user confirmed twice. */
  async deleteOffer(slot: string): Promise<boolean> {
    const deleted = await this.storage.deleteDocument(slot).catch(() => false);
    if (deleted) await this.#next(this.#without(slot));
    return deleted;
  }

  dispose(): void {
    this.#closeEditor();
    this.#state.document?.dispose();
    this.#unmountUi?.();
    this.#unmountUi = null;
    this.#listeners.clear();
    if (this.#ownSettings) this.settings.dispose();
  }
}
