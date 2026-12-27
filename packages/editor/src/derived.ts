// SPDX-License-Identifier: GPL-3.0-or-later

// Assets the program makes from an element's own data: a map's piece of the
// map data for the view it shows (docs/adr/0074-inserting-a-map.md). The
// element types say what they need and make it (`ElementTypeEditing.derived`);
// this decides when, and what becomes of it:
//
// - A command, an undo or a redo here changed the element so that what is
//   stored is not what is wanted: it is made, and written when it is done.
// - The element came so (the program stopped before it was done, two users'
//   changes were merged, another user changed it): it is made and shown from
//   memory, laid over the element's data wherever the document is drawn, and
//   the document is left alone. The user's next change of anything here
//   takes it along.
//
// What is written is written outside undo and is not work on the element
// (docs/adr/0001, section 5.5): it never keeps an element that somebody
// deleted meanwhile, and an undo passes it. What was made is kept while the
// document is open, and so is what the document had: an undo has it back before
// the next picture, and as it was, also where it would be made otherwise now
// (docs/adr/0081-map-data-in-the-editions.md).
//
// Nothing waits for this but an export, and a save for a few seconds. A
// maker that never answers stops nothing else.

import {
  ASSET_ID_PATTERN,
  type AssetId,
  type AssetInfo,
  type DataValue,
  type DocumentSnapshot,
  type ElementData,
  type ElementId,
  type LiveResolver,
} from "@galatsa/core";
import {
  ORIGIN,
  addAsset,
  dataMap,
  edit,
  jsonFromY,
  roots,
  setData,
  type DocumentUndoManager,
} from "@galatsa/core/ydoc";
import {
  CancelledError,
  documentSettings,
  type AssetStore,
  type Cancellation,
  type DerivedAsset,
  type EditorHost,
  type EditorServices,
} from "@galatsa/extension-api/editing";
import type { SceneElement } from "@galatsa/renderer";
import type * as Y from "yjs";

/**
 * The origin of what is written here: neither work nor an undo step, like the
 * description of an asset that comes with it.
 */
const DERIVED_ORIGIN = ORIGIN.create;

export interface DerivedHost {
  readonly doc: Y.Doc;
  readonly live: LiveResolver;
  readonly host: EditorHost;
  readonly undo: DocumentUndoManager;
  /** An element as the document has it. */
  element(id: ElementId): SceneElement | undefined;
  services(): EditorServices;
  /** Where the assets go; null where there is no store (nothing is made). */
  store(): Pick<AssetStore, "put"> | null;
  /** What is laid over these elements changed: they are drawn again. */
  changed(ids: readonly ElementId[]): void;
}

/** Something that was made: what is stored, and the assets it names. */
interface Made {
  readonly assets: readonly (readonly [AssetId, AssetInfo])[];
  readonly value: DataValue;
}

/** Something being made, and the slots (element and key) that wait for it. */
interface Job {
  readonly slots: Set<string>;
  stop(): void;
}

/** What an element's slot wants made. */
interface Want {
  readonly id: ElementId;
  /** What it is, for the whole document: the type, the key and the wanted word. */
  readonly name: string;
}

export class DerivedAssets {
  readonly #host: DerivedHost;
  /** All that was made, or was there, since the document was opened. The bytes are in the store. */
  readonly #made = new Map<string, Made>();
  readonly #jobs = new Map<string, Job>();
  readonly #wants = new Map<string, Want>();
  /** What could not be made; tried again when the user changes the element, or on `retry`. */
  readonly #failed = new Set<string>();
  /** The elements for which what is made is written: the user here changed them. */
  readonly #ours = new Set<ElementId>();
  readonly #over = new Map<ElementId, Map<string, Made>>();
  /** Elements to look at once the transaction, or the command, is over. */
  #byUser = new Set<ElementId>();
  #byOthers = new Set<ElementId>();
  #userChanged = false;
  #scheduled = false;
  /** What is written now is written here. */
  #writing = false;
  #disposed = false;
  #waiting: Array<() => void> = [];
  readonly #cleanup: Array<() => void> = [];

  constructor(host: DerivedHost) {
    this.#host = host;
    const elements = roots(host.doc).elements;
    const note = (
      events: Y.YEvent<Y.AbstractType<unknown>>[],
      transaction: Y.Transaction,
    ): void => {
      // A record is made with an origin undo does not track either, which is
      // this one: what is inside a frame that is pasted is only seen there.
      const user =
        host.undo.trackedOrigins.has(transaction.origin) ||
        (transaction.origin === ORIGIN.create && !this.#writing);
      this.#note(events, user ? this.#byUser : this.#byOthers);
    };
    elements.observeDeep(note);
    this.#cleanup.push(() => elements.unobserveDeep(note));
    // Any change of the user's takes along what is shown from memory, also
    // one that is not to an element (a slide's name).
    const update = (_: Uint8Array, origin: unknown): void => {
      if (!host.undo.trackedOrigins.has(origin)) return;
      if (this.#wants.size === 0 && this.#over.size === 0) return;
      this.#userChanged = true;
      this.#schedule();
    };
    host.doc.on("update", update);
    this.#cleanup.push(() => host.doc.off("update", update));
    // What the document came with: made for the picture, not written.
    for (const id of elements.keys()) this.#byOthers.add(id);
    this.#schedule();
  }

  /** The data laid over an element's own, or undefined where there is none. */
  over(id: ElementId): ElementData | undefined {
    const made = this.#over.get(id);
    if (made === undefined) return undefined;
    return Object.fromEntries([...made].map(([key, { value }]) => [key, value]));
  }

  /** A snapshot of the document as it is shown: with what is laid over it. */
  shown(snapshot: DocumentSnapshot): DocumentSnapshot {
    if (this.#over.size === 0) return snapshot;
    const elements = { ...snapshot.elements };
    const assets = { ...snapshot.assets };
    for (const [id, made] of this.#over) {
      const element = Object.hasOwn(elements, id) ? elements[id] : undefined;
      if (element === undefined || !("data" in element)) continue;
      elements[id] = {
        ...element,
        data: { ...element.data, ...this.over(id) },
      } as typeof element;
      for (const [asset, info] of [...made.values()].flatMap(({ assets }) => assets))
        assets[asset] = info;
    }
    return { ...snapshot, elements, assets };
  }

  /** How many are being made. */
  get running(): number {
    return this.#jobs.size;
  }

  /**
   * Resolves when nothing is being made: all that was wanted is written, laid
   * over the document, or could not be made. Rejects with CancelledError when
   * it is cancelled; what is being made goes on.
   */
  async settled(cancellation?: Cancellation): Promise<void> {
    this.#settle();
    while (this.#jobs.size > 0 && !this.#disposed) {
      if (cancellation?.cancelled === true) throw new CancelledError();
      let forget: (() => void) | undefined;
      await new Promise<void>((resolve) => {
        this.#waiting.push(resolve);
        forget = cancellation?.onCancel(resolve);
      });
      forget?.();
    }
    if (cancellation?.cancelled === true) throw new CancelledError();
  }

  /** As `settled`, but for no longer than `ms`. Whether it was done by then. Never rejects. */
  async settledWithin(ms: number): Promise<boolean> {
    this.#settle();
    if (this.#jobs.size === 0) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), ms);
    });
    const done = this.settled().then(
      () => true,
      () => false,
    );
    return Promise.race([done, late]).finally(() => clearTimeout(timer));
  }

  /** What could not be made is tried again (the network is back). */
  retry(): void {
    if (this.#failed.size === 0) return;
    this.#failed.clear();
    for (const { id } of this.#wants.values()) this.#byOthers.add(id);
    this.#schedule();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const stop of this.#cleanup.splice(0)) stop();
    for (const job of [...this.#jobs.values()]) job.stop();
    this.#jobs.clear();
    this.#wants.clear();
    this.#wake();
  }

  /** Puts the ids of the elements in these events into `ids`. */
  #note(events: Y.YEvent<Y.AbstractType<unknown>>[], ids: Set<ElementId>): void {
    for (const event of events) {
      const [id] = event.path;
      if (typeof id === "string") ids.add(id);
      else if (event.path.length === 0)
        for (const key of (event as Y.YMapEvent<unknown>).keysChanged) ids.add(key);
    }
    this.#schedule();
  }

  /**
   * Once the command that is running is done, and before the next picture: a
   * microtask, since commands, undo and redo are synchronous.
   */
  #schedule(): void {
    if (this.#scheduled || this.#disposed) return;
    this.#scheduled = true;
    queueMicrotask(() => this.#settle());
  }

  #settle(): void {
    this.#scheduled = false;
    if (this.#disposed) return;
    const user = this.#byUser;
    const others = this.#byOthers;
    this.#byUser = new Set();
    this.#byOthers = new Set();
    const ids = new Set([...user, ...others]);
    if (this.#userChanged) {
      this.#userChanged = false;
      for (const id of [...this.#over.keys(), ...this.#wanting()]) {
        this.#ours.add(id);
        ids.add(id);
      }
    }
    for (const id of user) this.#ours.add(id);
    for (const id of ids) this.#look(id, user.has(id));
  }

  #wanting(): ElementId[] {
    return [...this.#wants.values()].map(({ id }) => id);
  }

  /** Finds what an element wants, and has it made, written or laid over. */
  #look(id: ElementId, byUser: boolean): void {
    const { live, host, doc } = this.#host;
    const envelope = live.get(id);
    const derived =
      envelope === undefined || live.isGone(id)
        ? undefined
        : host.elementType(envelope.type)?.editing?.derived;
    if (envelope === undefined || derived === undefined) {
      if (this.#ours.delete(id) || this.#over.has(id) || this.#wants.size > 0)
        this.#forget(id);
      return;
    }
    const element = this.#host.element(id);
    const read =
      element?.size === undefined
        ? undefined
        : host.read(element, documentSettings({ doc }));
    if (element?.size === undefined || read === undefined) {
      this.#forget(id);
      return;
    }
    const { model } = read;
    const box = { id, w: element.size.w, h: element.size.h };
    let waits = false;
    for (const asset of derived) {
      const slot = `${id} ${asset.key}`;
      let word: string | null;
      let current: boolean;
      try {
        word = asset.wanted(model, box);
        current = word === null || asset.isCurrent(model, box);
      } catch (error) {
        console.error(error);
        continue;
      }
      const name = `${envelope.type} ${asset.key} ${word}`;
      if (word === null || current) {
        if (word !== null) this.#remember(name, id, asset.key);
        this.#release(slot);
        this.#lay(id, asset.key, null);
        continue;
      }
      const before = this.#wants.get(slot)?.name;
      // Another user asks for something else here: theirs to write.
      if (before !== undefined && before !== name && !byUser) this.#ours.delete(id);
      const made = this.#made.get(name);
      if (made !== undefined) {
        this.#release(slot);
        if (this.#ours.has(id) && this.#write(id, asset.key, made))
          this.#lay(id, asset.key, null);
        else this.#lay(id, asset.key, made);
        continue;
      }
      waits = true;
      this.#lay(id, asset.key, null);
      if (byUser) this.#failed.delete(name);
      if (before !== name) this.#release(slot);
      this.#wants.set(slot, { id, name });
      const job = this.#jobs.get(name);
      if (job !== undefined) job.slots.add(slot);
      else if (!this.#failed.has(name)) this.#make(name, slot, asset, model, box);
    }
    if (!waits && !this.#over.has(id)) this.#ours.delete(id);
  }

  /** What an element has stored is what would be made: an undo brings that back, not something new. */
  #remember(name: string, id: ElementId, key: string): void {
    if (this.#made.has(name)) return;
    const { doc } = this.#host;
    const value = jsonFromY(dataMap(doc, id).get(key)) as DataValue;
    const known = roots(doc).assets;
    const assets = assetsIn(value).flatMap((asset) => {
      const info = jsonFromY(known.get(asset) ?? null);
      return info === null ? [] : [[asset, info as unknown as AssetInfo] as const];
    });
    this.#made.set(name, { assets, value });
  }

  /** An element is gone, or is nothing that anything is made for. */
  #forget(id: ElementId): void {
    this.#ours.delete(id);
    for (const [slot, want] of [...this.#wants]) if (want.id === id) this.#release(slot);
    if (this.#over.delete(id)) this.#host.changed([id]);
  }

  /** A slot no longer waits; what nobody waits for is stopped. */
  #release(slot: string): void {
    const want = this.#wants.get(slot);
    if (want === undefined) return;
    this.#wants.delete(slot);
    const job = this.#jobs.get(want.name);
    if (job === undefined) return;
    job.slots.delete(slot);
    if (job.slots.size > 0) return;
    this.#jobs.delete(want.name);
    job.stop();
    this.#wake();
  }

  #make(
    name: string,
    slot: string,
    asset: DerivedAsset<unknown>,
    model: unknown,
    box: { readonly id: ElementId; readonly w: number; readonly h: number },
  ): void {
    const store = this.#host.store();
    if (store === null) return;
    const { cancellation, stop } = stoppable();
    const job: Job = { slots: new Set([slot]), stop };
    this.#jobs.set(name, job);
    const work = async (): Promise<Made> => {
      const made = await asset.make(model, box, {
        cancellation,
        services: this.#host.services(),
      });
      if (cancellation.cancelled) throw new CancelledError();
      const { id, info } = await store.put(made.content, made.info);
      return { assets: [[id, info]], value: made.value(id) };
    };
    work().then(
      (made) => {
        if (this.#disposed) return;
        this.#made.set(name, made);
        this.#finish(name, job);
      },
      (error: unknown) => {
        if (this.#disposed || this.#jobs.get(name) !== job) return;
        if (!(error instanceof CancelledError)) console.error(error);
        this.#failed.add(name);
        this.#finish(name, job);
      },
    );
  }

  /** A job ended: those that waited for it are looked at as they are now. */
  #finish(name: string, job: Job): void {
    if (this.#jobs.get(name) === job) {
      this.#jobs.delete(name);
      const ids = [...job.slots].flatMap((slot) => this.#wants.get(slot)?.id ?? []);
      for (const id of ids) this.#look(id, false);
    }
    this.#wake();
  }

  #wake(): void {
    for (const resolve of this.#waiting.splice(0)) resolve();
  }

  #write(id: ElementId, key: string, made: Made): boolean {
    const { doc } = this.#host;
    this.#writing = true;
    try {
      edit(
        doc,
        () => {
          for (const [asset, info] of made.assets)
            if (!roots(doc).assets.has(asset)) addAsset(doc, asset, info);
          setData(doc, id, key, made.value, { origin: DERIVED_ORIGIN });
        },
        { origin: DERIVED_ORIGIN },
      );
      return true;
    } catch (error) {
      // A document of a later version, which is only read: shown from memory.
      console.error(error);
      return false;
    } finally {
      this.#writing = false;
    }
  }

  /** Lays something over an element's data, or takes it off. */
  #lay(id: ElementId, key: string, made: Made | null): void {
    const over = this.#over.get(id);
    if (over?.get(key) === (made ?? undefined)) return;
    if (made !== null) {
      if (over === undefined) this.#over.set(id, new Map([[key, made]]));
      else over.set(key, made);
    } else {
      over!.delete(key);
      if (over!.size === 0) this.#over.delete(id);
    }
    this.#host.changed([id]);
  }
}

/** The ids of the assets that a stored value names, wherever in it. */
function assetsIn(value: unknown): AssetId[] {
  if (typeof value === "string")
    return ASSET_ID_PATTERN.test(value) ? [value as AssetId] : [];
  return value !== null && typeof value === "object"
    ? Object.values(value).flatMap(assetsIn)
    : [];
}

/** A cancellation, and how to cancel it. */
function stoppable(): { cancellation: Cancellation; stop(): void } {
  const listeners = new Set<() => void>();
  let cancelled = false;
  return {
    cancellation: {
      get cancelled() {
        return cancelled;
      },
      onCancel(listener) {
        if (cancelled) {
          queueMicrotask(listener);
          return () => {};
        }
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    stop() {
      if (cancelled) return;
      cancelled = true;
      for (const listener of [...listeners]) listener();
      listeners.clear();
    },
  };
}
