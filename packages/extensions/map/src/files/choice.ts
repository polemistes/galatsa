// SPDX-License-Identifier: GPL-3.0-or-later

// Choosing what of a map file is to come (docs/adr/0086-importing-map-files.md): the
// state the tool (tool.ts) and its panel (FilePanel.svelte) share. The file is read by
// the importer (importer.ts) and waits here; nothing is written before the user says so.
// One file is asked about at a time in a document, and the next when it is done.

import { Resolver, type ElementId, type Point } from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import {
  throwIfCancelled,
  type Notice,
  type ToolPointerEvent,
  type ToolSession,
} from "@galatsa/extension-api/editing";
import { elementName, isOpenContainer } from "@galatsa/extension-basics";
import { drawingParent, pointIn } from "@galatsa/extension-select";
import type * as Y from "yjs";
import { newRect } from "../chooser.ts";
import { FILE_TOOL, MAP_COMMANDS, mapOf, modelOf, type NewMapArgs } from "../commands.ts";
import { newViewId } from "../fit.ts";
import { MAP_TYPE } from "../model.ts";
import { elementsNow, mapFrameAround } from "../on-map.ts";
import { mapLabel } from "../view.ts";
import type { OpenFile } from "./client.ts";
import { cleaned, isLikelyName, yearInName } from "./facts.ts";
import type { Counted, FileChoice, FileFacts, MadeOfFile } from "./file.ts";
import { MOST } from "./file-limits.ts";
import type { InsertFileArgs } from "./insert.ts";

/** A file that has been read. */
export interface ReadFile {
  readonly file: OpenFile;
  /** Its name, as the system has it. */
  readonly name: string;
  /** Where it was dropped, in root space; null for one that was picked. */
  readonly at: Point | null;
}

/** Files that were read and not yet asked about, by a number the importer gives the command. */
const read = new Map<number, ReadFile>();
let last = 0;

/** Keeps a file until the command that asks about it comes for it. */
export function keepFile(file: ReadFile): number {
  read.set(++last, file);
  return last;
}
/** Closes one that nobody came for. */
export function dropFile(id: number): void {
  read.get(id)?.file.close();
  read.delete(id);
}
export const isKept = (id: unknown): id is number => read.has(id as number);

interface Room {
  readonly files: ReadFile[];
  chooser: FileChooser | null;
  readonly listeners: Set<() => void>;
}
const rooms = new WeakMap<Y.Doc, Room>();

function roomOf(doc: Y.Doc): Room {
  let room = rooms.get(doc);
  if (room === undefined)
    rooms.set(doc, (room = { files: [], chooser: null, listeners: new Set() }));
  return room;
}

/** Puts files in the line of those a document's user is asked about. */
export function askAbout(doc: Y.Doc, ids: readonly number[]): void {
  for (const id of ids) {
    const file = read.get(id);
    if (file !== undefined) roomOf(doc).files.push(file);
    read.delete(id);
  }
}

export const fileChooserOf = (doc: Y.Doc): FileChooser | null => roomOf(doc).chooser;

/** Calls `listener` when a document's chooser opens, changes or closes. */
export function onFileChooser(doc: Y.Doc, listener: () => void): () => void {
  const { listeners } = roomOf(doc);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export interface Target {
  /** The frame of the map. */
  readonly id: ElementId;
  readonly name: string;
}

export interface FileState {
  /** The file's name. */
  readonly name: string;
  /** What can be chosen; null until it is known. */
  readonly facts: FileFacts | null;
  readonly year: number | null;
  /** The field the names are taken from; null: none. */
  readonly field: string | null;
  /** The maps there are. */
  readonly targets: readonly Target[];
  /** The one it goes on; null for a new one. */
  readonly target: ElementId | null;
  /** The map it was to go on shows nothing of what is in the file. */
  readonly isBeside: boolean;
  /** How much there is; null while it is counted. */
  readonly all: Counted | null;
  /** How much of it the map shows; null where it is to be a new one. */
  readonly seen: Counted | null;
  readonly isSeenOnly: boolean;
  readonly isLargestOnly: boolean;
  readonly without: ReadonlySet<number>;
  /** Also areas that are others of the file put together. */
  readonly takesWholes: boolean;
  readonly writesNames: boolean;
  readonly hidesCountries: boolean;
  readonly credit: string;
  /** The file could not be asked. */
  readonly hasFailed: boolean;
}

/** What the user can change by a word or a tick. */
export type Chosen = Pick<
  FileState,
  "isLargestOnly" | "writesNames" | "hidesCountries" | "credit"
>;

/** A part of the file this small beside all of it, and only that comes unless the user says otherwise. */
const SHARE = 0.8;
/** How many pixels wide a map is counted as when it is asked what can be seen of it. */
const FULL_HD = 1920;
/** An outline may be this far from the file's, in such pixels, before the user is told. */
const SEEN = 0.5;
/** The longest name a new map gets from a file. */
const LONGEST = 100;

const hasMap = (targets: readonly Target[], frame: ElementId | null): boolean =>
  targets.some(({ id }) => id === frame);

export const totalOf = ({ areas, lines, places }: Counted): number =>
  areas + lines + places;

export class FileChooser {
  readonly #session: ToolSession;
  readonly #room: Room;
  readonly #read: ReadFile;
  #state: FileState;
  #asked = 0;
  /** Until what is chosen now has been counted. */
  #counting: Promise<void> = Promise.resolve();
  /** What the user said of taking only what the map shows; null: nothing. */
  #wantsSeen: boolean | null = null;
  /** The map it goes on when it can be seen there; the user can choose another. */
  #meant: ElementId | null = null;
  #isTargetChosen = false;
  #isDone = false;
  /** The next file is asked about when this one is done. */
  #goesOn = false;

  /** Opens the chooser for the next file of a document; null where there is none. */
  static open(session: ToolSession): FileChooser | null {
    const room = roomOf(session.environment().doc);
    const next = room.files.shift();
    return next === undefined ? null : new FileChooser(session, room, next);
  }

  private constructor(session: ToolSession, room: Room, file: ReadFile) {
    this.#session = session;
    this.#room = room;
    this.#read = file;
    const targets = this.#maps();
    this.#meant = this.#mapMeant(targets);
    this.#state = {
      name: file.name,
      facts: null,
      year: null,
      field: null,
      targets,
      target: this.#meant,
      isBeside: false,
      all: null,
      seen: null,
      isSeenOnly: false,
      isLargestOnly: false,
      without: new Set(),
      takesWholes: false,
      writesNames: true,
      hidesCountries: false,
      credit: "",
      hasFailed: false,
    };
    room.chooser = this;
    void this.#start();
  }

  get state(): FileState {
    return this.#state;
  }

  #set(change: Partial<FileState>): void {
    this.#state = { ...this.#state, ...change };
    this.#tell();
  }

  #tell(): void {
    for (const listener of [...this.#room.listeners]) listener();
  }

  get #env() {
    const env = this.#session.environment();
    return { ...env, extensions: this.#session.extensions };
  }

  get #language(): string {
    return this.#env.services.language.locale();
  }

  // -------------------------------------------------------------------------
  // Which map
  // -------------------------------------------------------------------------

  /** The maps of the presentation that something can be put on. */
  #maps(): Target[] {
    const env = this.#env;
    const r = new Resolver(yLookup(env.doc));
    return [...r.ids()].flatMap((id) => {
      if (r.get(id)?.type !== MAP_TYPE) return [];
      const frame = mapOf(env, [id])?.frame ?? null;
      return frame === null || !isOpenContainer(r, frame)
        ? []
        : [{ id: frame, name: elementName(env.doc, frame) }];
    });
  }

  /**
   * The map a file goes on when the user has not said: the one it was dropped on; for
   * one that was picked, the map that is selected, or the one in the middle of what is
   * seen. Null: a new one.
   */
  #mapMeant(targets: readonly Target[]): ElementId | null {
    const { doc, services } = this.#env;
    const { at } = this.#read;
    const r = new Resolver(yLookup(doc));
    if (at === null) {
      const [selected, ...more] = services.selection.get();
      if (selected !== undefined && more.length === 0) {
        const own = mapOf(this.#env, [selected])?.frame ?? null;
        const around = mapFrameAround(elementsNow({ doc }), selected);
        for (const frame of [own, around]) if (hasMap(targets, frame)) return frame;
      }
    }
    const { x, y, w, h } = services.camera.viewport();
    const point = at ?? { x: x + w / 2, y: y + h / 2 };
    const under = targets.filter(({ id }) => {
      const box = r.boundsIn(id, null);
      return (
        box !== null &&
        point.x >= box.x &&
        point.y >= box.y &&
        point.x <= box.x + box.w &&
        point.y <= box.y + box.h
      );
    });
    // Of a map in a map, the inner one; of two over each other, the one in front.
    const order = r.drawOrder();
    const place = (id: ElementId): number => order.indexOf(id);
    return under.reduce<ElementId | null>(
      (best, { id }) => (best === null || place(id) > place(best) ? id : best),
      null,
    );
  }

  /** The map it goes on is the one that is selected. */
  #showTarget(): void {
    const { target } = this.#state;
    const { selection } = this.#env.services;
    const [now = null, ...more] = selection.get();
    if (now !== target || more.length > 0) selection.set(target === null ? [] : [target]);
  }

  /** The map under a click is the one. */
  pick(event: ToolPointerEvent): void {
    const hit = this.#env.services.scene.elementAt(event.world, 0, { locked: true });
    if (hit === null) return;
    const frame =
      mapOf(this.#env, [hit])?.frame ?? mapFrameAround(elementsNow(this.#env), hit);
    if (hasMap(this.#maps(), frame)) this.setTarget(frame);
  }

  // -------------------------------------------------------------------------
  // What is chosen
  // -------------------------------------------------------------------------

  async #start(): Promise<void> {
    try {
      const facts = await this.#read.file.facts(this.#language);
      if (this.#isDone) return;
      const [field] = facts.names;
      const { years } = facts;
      this.#set({
        facts,
        field: field !== undefined && isLikelyName(field) ? field.key : null,
        year:
          years === null
            ? null
            : years.form === "span"
              ? years.last
              : years.years.at(-1)!,
        // Borders of another time, over those of today.
        hidesCountries: years !== null || yearInName(this.#read.name) !== null,
        credit: facts.credit,
      });
      this.#count();
      await this.#counting;
    } catch {
      if (!this.#isDone) this.#set({ hasFailed: true });
    }
  }

  /** What the file is asked for now, all of it or only what the map shows. */
  #choice(isSeenOnly: boolean, target: ElementId | null): FileChoice {
    const { year, field, without, takesWholes } = this.#state;
    const map = target === null ? null : mapOf(this.#env, [target]);
    let window: FileChoice["window"] = null;
    if (isSeenOnly && map !== null) {
      const { w, h } = new Resolver(yLookup(this.#env.doc)).get(map.id)!.size!;
      window = { view: modelOf(this.#env, map.id).view, aspect: h / w };
    }
    return {
      year,
      name: field,
      window,
      wholes: takesWholes,
      without: [...without],
      language: this.#language,
    };
  }

  /** Counts anew, after any change of what is chosen. */
  #count(): void {
    this.#counting = this.#countNow();
  }

  async #countNow(): Promise<void> {
    const asked = ++this.#asked;
    const { file } = this.#read;
    const target = this.#isTargetChosen ? this.#state.target : this.#meant;
    try {
      const all = await file.count(this.#choice(false, target));
      const seen = target === null ? null : await file.count(this.#choice(true, target));
      if (this.#isDone || asked !== this.#asked) return;
      const isBeside = seen !== null && totalOf(seen) === 0 && totalOf(all) > 0;
      if (isBeside && !this.#isTargetChosen) {
        // Nothing of it would be seen there: a map of its own, unless the user says otherwise.
        this.#set({ target: null, all, seen: null, isBeside, isSeenOnly: false });
        return;
      }
      const isMostlyOutside =
        seen !== null && !isBeside && totalOf(seen) < SHARE * totalOf(all);
      this.#set({
        target,
        all,
        seen,
        isBeside,
        isSeenOnly: seen !== null && (this.#wantsSeen ?? isMostlyOutside),
      });
      this.#showTarget();
    } catch {
      if (!this.#isDone && asked === this.#asked) this.#set({ hasFailed: true });
    }
  }

  setYear(year: number): void {
    if (year === this.#state.year) return;
    this.#set({ year });
    this.#count();
  }

  setField(field: string | null): void {
    this.#set({ field });
    this.#count();
  }

  setTarget(target: ElementId | null): void {
    this.#isTargetChosen = true;
    if (target === this.#state.target) return;
    this.#set({ target, seen: null });
    this.#showTarget();
    this.#count();
  }

  setSeenOnly(isSeenOnly: boolean): void {
    this.#wantsSeen = isSeenOnly;
    this.#set({ isSeenOnly });
  }

  setWholes(takesWholes: boolean): void {
    this.#set({ takesWholes });
    this.#count();
  }

  /** Takes a thing out, or in again; or all that are listed. */
  setTaken(ids: readonly number[], isTaken: boolean): void {
    const without = new Set(this.#state.without);
    for (const id of ids)
      if (isTaken) without.delete(id);
      else without.add(id);
    this.#set({ without });
    this.#count();
  }

  choose(change: Partial<Chosen>): void {
    this.#set(change);
  }

  /** What comes, as it is chosen now; null while it is counted. */
  get counted(): Counted | null {
    const { all, seen, isSeenOnly } = this.#state;
    return isSeenOnly ? seen : all;
  }

  get canInsert(): boolean {
    const { counted } = this;
    if (counted === null || this.#state.hasFailed) return false;
    const total = totalOf(counted);
    return total > 0 && (total <= MOST || this.#state.isLargestOnly);
  }

  // -------------------------------------------------------------------------
  // The end
  // -------------------------------------------------------------------------

  /** Where a new map goes: where the file was dropped, or in the middle of what is seen. */
  #newPlace(): Pick<NewMapArgs, "rect" | "parent"> {
    const { at } = this.#read;
    // On a map, the user wanted another one beside it.
    if (at === null || this.#mapMeant(this.#maps()) !== null)
      return newRect(this.#session);
    const { doc, services } = this.#env;
    const event = { world: at } as ToolPointerEvent;
    const parent = drawingParent(doc, services, event);
    return newRect(this.#session, { parent, ...pointIn(services.scene, event, parent) });
  }

  /** Makes what is chosen, and puts it on the map as one undo step. False: it cannot be, or not yet. */
  async insert(): Promise<boolean> {
    // The year may have been written a moment ago: how much there is for it is not known yet.
    for (let last: unknown = null; last !== this.#counting;)
      await (last = this.#counting);
    if (!this.canInsert || this.#isDone) return false;
    const { file, name } = this.#read;
    const targets = this.#maps();
    if (this.#state.target !== null && !hasMap(targets, this.#state.target)) {
      // It was deleted or locked meanwhile, by another user perhaps: asked again.
      this.#isTargetChosen = false;
      this.#meant = null;
      this.#set({ targets });
      this.#count();
      return false;
    }
    const { target, isSeenOnly, writesNames, hidesCountries, credit, facts } =
      this.#state;
    const choice = this.#choice(isSeenOnly, target);
    const { imports } = this.#env.services;
    const place = target === null ? this.#newPlace() : null;
    const width =
      target === null
        ? null
        : modelOf(this.#env, mapOf(this.#env, [target])!.id).view.width;
    const isStarted = imports.start({
      async read({ cancellation, progress }) {
        progress(undefined);
        const stop = (): void => file.close();
        cancellation.onCancel(stop);
        try {
          const made = await file.make(choice);
          const args: InsertFileArgs = {
            onto:
              target ??
              ({
                ...place!,
                view: { ...made.look, id: newViewId() },
                place: titleOf(name),
              } satisfies NewMapArgs),
            areas: made.areas,
            lines: made.lines,
            places: made.places,
            writesNames,
            hidesCountries,
            credit,
          };
          const count = made.areas.length + made.lines.length + made.places.length;
          return {
            command: count === 0 ? null : MAP_COMMANDS.insertFile,
            args,
            notices: noticesOf(made, facts!, name, width ?? made.look.width),
          };
        } catch (error) {
          throwIfCancelled(cancellation);
          throw error;
        } finally {
          stop();
        }
      },
    });
    if (!isStarted) {
      this.#env.services.notices.show(mapLabel("file.busy"));
      return false;
    }
    // The work has the file now, and closes it.
    this.#isDone = true;
    this.#leave();
    return true;
  }

  /** The user wants nothing of it. */
  cancel(): void {
    this.#leave();
  }

  /** Puts the tool away, and takes it up again where there is another file. */
  #leave(): void {
    const { services } = this.#env;
    this.#goesOn = this.#room.files.length > 0;
    this.#session.done();
    // The tool is put away when what the user did has been dealt with (`ToolSession.done`).
    if (this.#goesOn) queueMicrotask(() => services.tools.pick(FILE_TOOL));
  }

  /** The tool was put away. */
  close(): void {
    if (this.#room.chooser !== this) return;
    if (!this.#isDone) this.#read.file.close();
    this.#isDone = true;
    // Another tool was picked: the user wants none of the files that wait.
    if (!this.#goesOn) for (const { file } of this.#room.files.splice(0)) file.close();
    this.#room.chooser = null;
    this.#tell();
  }
}

/** A file's name as the name of a map: "world_1914.geojson" is "world 1914". */
export const titleOf = (name: string): string =>
  cleaned(name.replace(/(\.\w{2,8}){1,2}$/, "").replaceAll("_", " "), LONGEST);

/** What did not come, and what is otherwise than in the file. */
export function noticesOf(
  made: MadeOfFile,
  { nowhere, isCut, layer }: FileFacts,
  name: string,
  width: number,
): Notice[] {
  const notices: Notice[] = [];
  const say = (key: Parameters<typeof mapLabel>[0], count: number): void => {
    if (count > 0) notices.push({ message: mapLabel(key), values: { count, name } });
  };
  if (isCut) notices.push({ message: mapLabel("file.cut"), values: { name } });
  if (layer !== null)
    notices.push({ message: mapLabel("file.layer"), values: { name, layer } });
  say("file.nowhere", nowhere);
  say("file.undrawn", made.undrawn);
  say("file.left", made.tooMany);
  if ((made.off / width) * FULL_HD > SEEN)
    notices.push({ message: mapLabel("file.simpler") });
  return notices;
}
