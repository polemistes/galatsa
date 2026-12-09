// SPDX-License-Identifier: GPL-3.0-or-later

// One open document as the storage layer holds it (docs/adr/0006), and what
// the editor must do with it (section 7.1 there): show the save status and
// problems, warn before the window closes while changes are not stored, offer
// to save as a file before a document with unstored changes is closed, show
// that closing is going on, and ask for persistent storage once there is work
// worth keeping.
//
// Closing: if the store has a problem, the offer comes at once. If changes are
// only waiting for their turn (`pending`), they are stored first (a flush,
// which normally takes well under a second) and the offer comes only if that
// does not clear them, so that closing right after an edit does not always
// ask. Then `close()`; if it answers that not everything reached the store,
// the offer comes, and only after it may the document be closed anyway
// (`evenIfUnstored`).
//
// Without the browser's storage (the program fell back to a store in memory,
// which a reload or a closed tab loses), "stored" means nothing: the status
// never says "Saved", and leaving or closing warns and offers to save as a
// file whenever there are changes not saved to a file.

import { roots } from "@galatsa/core/ydoc";
import { FILE_EXTENSION } from "@galatsa/format";
import type { I18n } from "@galatsa/i18n";
import {
  pickFileToSave,
  requestPersistentStorage,
  sameStamp,
  type FileStamp,
  type FileTarget,
  type Notice,
  type SaveResult,
  type SessionStatus,
  type StorageSession,
} from "@galatsa/storage";

export type DocumentPhase =
  /** Open for editing. */
  | "open"
  /** Closing: storing the last changes. */
  | "closing"
  /** Not everything is stored: the user is offered to save as a file before closing. */
  | "offer-save"
  | "closed";

export interface DocumentState {
  readonly phase: DocumentPhase;
  readonly status: SessionStatus;
  /** Notices to show until the user dismisses them, newest last. */
  readonly notices: readonly Notice[];
  /** A save to a file is running. */
  readonly savingFile: boolean;
  /**
   * How far that save has come, in per cent (writing and checking the
   * file), or null when it has not told yet. `cancelSave` stops it.
   */
  readonly savePercent: number | null;
  /** The store is in memory only: nothing survives a reload (`DocumentOptions.volatile`). */
  readonly volatile: boolean;
  /**
   * The name of the file a save writes to without asking (the file the
   * document was opened from or last saved to, where the browser can write
   * it in place), or null: a save asks where.
   */
  readonly file: string | null;
  /**
   * The file a save was about to write without asking has changed since it
   * was opened or last saved here (another window or program wrote it): the
   * user is asked (`resolveConflict`) before anything is written.
   */
  readonly fileConflict: boolean;
}

/** The save status in words: a message key of the editor or the storage layer, and its values. */
export function statusMessage(
  state: DocumentState,
): { readonly key: string; readonly values?: Readonly<Record<string, number>> } | null {
  const s = state.status;
  // A save to a file first: closing waits for it, and it can be stopped.
  if (state.savingFile)
    return state.savePercent === null
      ? { key: "editor:status.savingFile" }
      : {
          key: "editor:status.savingFileProgress",
          values: { percent: state.savePercent },
        };
  if (state.phase === "closing") return { key: "editor:status.closing" };
  if (state.volatile) {
    // Only a file keeps the work: "stored" in memory is not saved.
    return s.unsavedToFile || s.fileName === null
      ? { key: "editor:status.notStored" }
      : null;
  }
  if (s.problem !== null) return { key: "storage:status.failed" };
  if (s.saving || s.pending) return { key: "storage:status.saving" };
  if (s.unsavedToFile && s.fileName !== null)
    return { key: "storage:status.unsavedToFile" };
  if (s.lastStoredAt !== null)
    return { key: "storage:status.saved", values: { when: s.lastStoredAt } };
  return null;
}

/** Whether the canvas takes input: not while closing, nor while the offer to save is shown. */
export function acceptsInput(phase: DocumentPhase): boolean {
  return phase === "open";
}

/** How long closing waits for changes that are only waiting for their turn. */
const FLUSH_WAIT_MS = 5000;

/** Persistent storage is asked for once per program run. */
let persistenceAsked = false;

export interface DocumentOptions {
  readonly i18n: I18n;
  /** Where to save; default the file picker (or a download where there is none). */
  readonly pickTarget?: (suggestedName: string) => Promise<FileTarget | null>;
  /** Default `requestPersistentStorage` from the storage layer. */
  readonly requestPersistence?: () => Promise<boolean>;
  /** Warn before the window closes while changes are not stored (default: in a browser). */
  readonly warnOnUnload?: boolean;
  /**
   * The store is in memory only (the browser's storage could not be used):
   * changes not saved to a file are lost when the page goes.
   */
  readonly volatile?: boolean;
  /** The file the document was opened from, if it can be saved to in place. */
  readonly file?: FileTarget;
  /** That file's state when it was read (`FileTarget.stat`), to notice later writes by others. */
  readonly fileStamp?: FileStamp | null;
  /** Called after a save to a file that can be read back (for the list of recent files). */
  readonly onSavedTo?: (target: FileTarget) => void;
}

/** What the user chose when the file changed elsewhere (`DocumentState.fileConflict`). */
export type ConflictChoice = "overwrite" | "save-as" | "cancel";

/** A file a save can write again without asking: one that can be read back (not a download). */
function inPlace(file: FileTarget | undefined | null): FileTarget | null {
  return file !== undefined && file !== null && file.canRead ? file : null;
}

export class EditorDocument {
  readonly session: StorageSession;
  readonly #i18n: I18n;
  readonly #options: DocumentOptions;
  #state: DocumentState;
  readonly #listeners = new Set<(state: DocumentState) => void>();
  readonly #cleanup: Array<() => void> = [];
  /** Where `saveFile` writes without asking (DocumentState.file). */
  #file: FileTarget | null;
  /** That file's state when this program last read or wrote it, if known. */
  #fileStamp: FileStamp | null;
  /** The save that ran into a changed file came from the offer before closing. */
  #closeAfterConflict = false;
  /** The save to a file that is running, settled when it ends; and its stop. */
  #saving: Promise<void> | null = null;
  #saveControl: AbortController | null = null;

  constructor(
    session: StorageSession,
    options: DocumentOptions,
    notices: readonly Notice[] = [],
  ) {
    this.session = session;
    this.#i18n = options.i18n;
    this.#options = options;
    this.#file = inPlace(options.file);
    this.#fileStamp = options.fileStamp ?? null;
    this.#state = {
      phase: session.closed ? "closed" : "open",
      status: session.status,
      notices: [...notices],
      savingFile: false,
      savePercent: null,
      volatile: options.volatile === true,
      file: this.#file?.name ?? null,
      fileConflict: false,
    };
    this.#cleanup.push(
      session.subscribe((status) => {
        this.#set({ status });
        if (status.pending || status.unsavedToFile) this.#askPersistence();
      }),
    );
    const win = (globalThis as { window?: Window }).window;
    if (win !== undefined && options.warnOnUnload !== false) {
      const onUnload = (event: BeforeUnloadEvent): void => {
        if (!this.wouldLoseWork()) return;
        event.preventDefault();
        // Browsers show their own text; some still want a value here.
        event.returnValue = this.#i18n.t("editor:unload.warning");
      };
      win.addEventListener("beforeunload", onUnload);
      this.#cleanup.push(() => win.removeEventListener("beforeunload", onUnload));
    }
  }

  get state(): DocumentState {
    return this.#state;
  }

  /**
   * True if work would be lost if the page went now: changes not in the store
   * (or a store with a problem), or, with a store in memory only, changes not
   * saved to a file. A save to a file that is running counts too: the file
   * would stay as it was, which the user does not expect after saving.
   */
  wouldLoseWork(): boolean {
    if (this.#state.phase === "closed") return false;
    if (this.#state.savingFile) return true;
    const { pending, problem, unsavedToFile } = this.session.status;
    return pending || problem !== null || (this.#state.volatile && unsavedToFile);
  }

  subscribe(listener: (state: DocumentState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(change: Partial<DocumentState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of [...this.#listeners]) {
      try {
        listener(this.#state);
      } catch (error) {
        console.error(error);
      }
    }
  }

  #askPersistence(): void {
    if (persistenceAsked) return;
    persistenceAsked = true;
    void (this.#options.requestPersistence ?? requestPersistentStorage)().catch(
      () => false,
    );
  }

  /** The document's title, or "Untitled presentation". */
  title(): string {
    const title = roots(this.session.doc).meta.get("title");
    return typeof title === "string" && title.trim() !== ""
      ? title
      : this.#i18n.t("editor:document.untitled");
  }

  /** A file name to suggest when saving. */
  suggestedName(): string {
    const name = this.session.status.fileName;
    if (name !== null && name !== "") return name;
    return `${this.title()}${FILE_EXTENSION}`;
  }

  addNotices(notices: readonly Notice[]): void {
    if (notices.length > 0) this.#set({ notices: [...this.#state.notices, ...notices] });
  }

  dismissNotice(index: number): void {
    const notices = this.#state.notices.filter((_, i) => i !== index);
    this.#set({ notices });
  }

  /**
   * Saves the document to its file (`state.file`) without asking, or, when
   * it has none, as `saveAsFile` does. Resolves to null if nothing was
   * written: the user cancelled the choice, or the file changed elsewhere
   * since this program read or wrote it, and the user is asked first
   * (`state.fileConflict`, then `resolveConflict`). Its notices are shown.
   */
  async saveFile(): Promise<SaveResult | null> {
    return this.#file !== null
      ? this.#saveTo(this.#file, { checkChanged: true })
      : this.saveAsFile();
  }

  /**
   * After a save found the file changed elsewhere: overwrite it anyway, save
   * as a new file, or write nothing. When the save came from the offer before
   * closing, the document closes once the file is known to hold everything.
   */
  async resolveConflict(choice: ConflictChoice): Promise<SaveResult | null> {
    if (!this.#state.fileConflict) return null;
    const close = this.#closeAfterConflict;
    this.#closeAfterConflict = false;
    this.#set({ fileConflict: false });
    if (choice === "cancel" || this.#file === null) return null;
    const result =
      choice === "overwrite"
        ? await this.#saveTo(this.#file, { checkChanged: false })
        : await this.saveAsFile();
    if (close) await this.#closeIfSaved(result);
    return result;
  }

  /**
   * Lets the user choose a file and saves the document to it. Resolves to
   * null if the user cancelled the choice. Its notices are shown. A file the
   * browser can write in place is where `saveFile` saves from then on.
   */
  async saveAsFile(): Promise<SaveResult | null> {
    const pick =
      this.#options.pickTarget ??
      ((name: string) => pickFileToSave(name, this.#i18n.t("editor:file.type")));
    const target = await pick(this.suggestedName());
    if (target === null) return null;
    return this.#saveTo(target, { checkChanged: false });
  }

  /**
   * Stops the save to a file that is running, if any: the file stays as it
   * was, and the save's result says it was cancelled.
   */
  cancelSave(): void {
    this.#saveControl?.abort();
  }

  /** Settles when no save to a file is running (at once if none is). */
  async whenSaved(): Promise<void> {
    while (this.#saving !== null) await this.#saving;
  }

  #saveTo(
    target: FileTarget,
    options: { checkChanged: boolean },
  ): Promise<SaveResult | null> {
    const saving = this.#runSave(target, options);
    const running = saving.then(
      () => undefined,
      () => undefined,
    );
    this.#saving = running;
    void running.then(() => {
      if (this.#saving === running) this.#saving = null;
    });
    return saving;
  }

  async #runSave(
    target: FileTarget,
    options: { checkChanged: boolean },
  ): Promise<SaveResult | null> {
    const control = new AbortController();
    this.#saveControl = control;
    this.#set({ savingFile: true, savePercent: null });
    try {
      // Permission first, while the user's click is fresh: the browser may
      // refuse to ask after the save's heavier work.
      if (target.requestWrite !== undefined && !(await target.requestWrite())) {
        const problem: Notice = {
          code: "save-failed",
          severity: "error",
          values: { name: target.name },
        };
        this.addNotices([problem]);
        return { ok: false, problem };
      }
      if (options.checkChanged && (await this.#changedElsewhere(target))) {
        this.#set({ fileConflict: true });
        return null;
      }
      const result = await this.session.saveToFile(target, {
        signal: control.signal,
        progress: (done, total) => {
          const percent = total > 0 ? Math.floor((done / total) * 100) : 0;
          if (percent !== this.#state.savePercent) this.#set({ savePercent: percent });
        },
      });
      this.addNotices(result.ok ? result.notices : [result.problem]);
      if (result.ok && inPlace(target) !== null) {
        this.#options.onSavedTo?.(target);
        this.#file = target;
        this.#fileStamp = (await target.stat?.().catch(() => null)) ?? null;
        this.#set({ file: target.name });
      }
      return result;
    } finally {
      if (this.#saveControl === control) this.#saveControl = null;
      this.#set({ savingFile: false, savePercent: null });
    }
  }

  /** True if the file changed since this program last read or wrote it (as far as can be told). */
  async #changedElsewhere(target: FileTarget): Promise<boolean> {
    if (this.#fileStamp === null || target.stat === undefined) return false;
    const now = await target.stat().catch(() => null);
    // A file that cannot be looked at now (moved, deleted) is written as it is.
    return now !== null && !sameStamp(now, this.#fileStamp);
  }

  /**
   * Closes the document, or stops at the offer to save as a file when not
   * everything is stored ("offer-save"). Then `saveAsFile`, and `closeAnyway`
   * or `keepOpen`.
   */
  async close(): Promise<DocumentPhase> {
    if (this.#state.phase !== "open") return this.#state.phase;
    this.#set({ phase: "closing" });
    try {
      // A save to a file that is running is waited for (it can be stopped
      // meanwhile, `cancelSave`): what it wrote, or that it did not, is
      // known before the document closes.
      while (this.#saving !== null) await this.#saving;
      let status = this.session.status;
      if (status.problem === null && status.pending) {
        await Promise.race([
          this.session.flush().catch(() => false),
          new Promise((resolve) => setTimeout(resolve, FLUSH_WAIT_MS)),
        ]);
        status = this.session.status;
      }
      if (
        status.problem !== null ||
        status.pending ||
        (this.#state.volatile && status.unsavedToFile)
      ) {
        this.#set({ phase: "offer-save", status });
        return "offer-save";
      }
      const result = await this.session.close();
      if (!result.ok) {
        this.#set({
          phase: "offer-save",
          notices: [...this.#state.notices, result.problem],
        });
        return "offer-save";
      }
      this.#closed();
      return "closed";
    } catch (error) {
      console.error(error);
      this.#set({ phase: "offer-save" });
      return "offer-save";
    } finally {
      // Whatever went wrong, the user is not left at "closing": the offer to
      // save as a file is the safe way on.
      if ((this.#state.phase as DocumentPhase) === "closing")
        this.#set({ phase: "offer-save" });
    }
  }

  /**
   * After the offer: saves as a file, and closes if the file is known to hold
   * everything. A download is not: nothing can confirm that it arrived (the
   * user may cancel the browser's dialog), so the offer stays, with the notice
   * that tells the user to check the downloads folder, and the user closes.
   */
  async saveThenClose(options: { asNew?: boolean } = {}): Promise<DocumentPhase> {
    if (this.#state.phase !== "offer-save" || this.#state.savingFile)
      return this.#state.phase;
    const result =
      options.asNew === true ? await this.saveAsFile() : await this.saveFile();
    if (this.#state.fileConflict) this.#closeAfterConflict = true;
    await this.#closeIfSaved(result);
    return this.#state.phase;
  }

  /** At the offer: closes if the save is known to have put everything in the file. */
  async #closeIfSaved(result: SaveResult | null): Promise<void> {
    const confirmed =
      result?.ok === true && !result.notices.some((n) => n.code === "save-downloaded");
    if (confirmed && this.#state.phase === "offer-save") await this.closeAnyway();
  }

  /**
   * After the offer: closes although not everything is stored. Only from the
   * offer, and not while a save to a file is running.
   */
  async closeAnyway(): Promise<void> {
    if (this.#state.phase !== "offer-save" || this.#state.savingFile) return;
    this.#set({ phase: "closing" });
    try {
      await this.session.close({ evenIfUnstored: true });
      this.#closed();
    } catch (error) {
      console.error(error);
    } finally {
      if ((this.#state.phase as DocumentPhase) === "closing")
        this.#set({ phase: "offer-save" });
    }
  }

  /** After the offer: goes back to editing. */
  keepOpen(): void {
    if (this.#state.phase === "offer-save") this.#set({ phase: "open" });
  }

  #closed(): void {
    this.#set({ phase: "closed", status: this.session.status });
    this.dispose();
  }

  /** Stops listening to the session and the window (closing does this itself). */
  dispose(): void {
    for (const stop of this.#cleanup.splice(0)) stop();
  }
}
