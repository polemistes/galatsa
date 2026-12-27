// SPDX-License-Identifier: GPL-3.0-or-later

// Choosing what a map shows (docs/adr/0074-inserting-a-map.md): the state that
// the two tools (tools.ts) and their panel (ViewPanel.svelte) share. One of
// them is open at a time in a document:
//
// - of a map: its view while it is dragged, zoomed and looked up. The
//   document is not touched: a gesture shows it, and `finish` writes it as one
//   undo step. What is held back is never lost: it is written too when another
//   tool is picked, and before the presentation is saved, shown or closed.
// - of a map that is not there yet: the first place chosen makes it.
//
// While the world moves, a draft is drawn for every view. When the user has
// stopped for a moment, the data for that view is made, first a coarse cut for
// the picture, then the map's own, which waits on the shelf (workshop.ts) until
// the user is done, so that a finished map mostly is there at once.

import type { ElementId } from "@galatsa/core";
import type {
  Gesture,
  ToolPointerEvent,
  ToolSession,
} from "@galatsa/extension-api/editing";
import { drawingParent } from "@galatsa/extension-select";
import type * as Y from "yjs";
import {
  MAP_COMMANDS,
  VIEW_TOOL,
  mapOf,
  modelOf,
  sameView,
  type FoundMap,
  type NewMapArgs,
} from "./commands.ts";
import { isSmallArea, readCut } from "./cut.ts";
import { cutRequest } from "./derive.ts";
import { keepDraft } from "./drafts.ts";
import { newViewId, worldLook } from "./fit.ts";
import { Riders } from "./follow.ts";
import type { At, Look, Place } from "./make/look.ts";
import type { FoundPlace } from "./make/search.ts";
import type { QuickKey } from "./make/quick.ts";
import type { MissingData } from "./make/source.ts";
import type { MapModel, MapView } from "./model.ts";
import { coarseTerrain } from "./terrain.ts";
import { layersOf, mapLabel, themeOf } from "./view.ts";
import {
  FINEST_WIDTH,
  betterDraft,
  mapMaker,
  pageKit,
  readyKit,
  shelvedCut,
} from "./workshop.ts";

/** How long the world must stand still before better data is made for it, in milliseconds. */
const STILL_MS = 150;
/** How long the panel stays out of the way after a turn of the wheel, in milliseconds. */
const MOVING_MS = 600;
/** How many places a search shows. */
export const FOUND_PLACES = 8;
/** A new map takes this share of what is seen of the canvas. */
const NEW_SHARE = 0.6;
const NEW_ASPECT = 9 / 16;

export interface MapBox {
  /** The container the map's place is in. */
  readonly space: ElementId | null;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rot: number;
}

/** What is open in each document, and who wants to know. */
interface Room {
  chooser: Chooser | null;
  readonly listeners: Set<() => void>;
}
const rooms = new WeakMap<Y.Doc, Room>();

function roomOf(doc: Y.Doc): Room {
  let room = rooms.get(doc);
  if (room === undefined)
    rooms.set(doc, (room = { chooser: null, listeners: new Set() }));
  return room;
}

/** The chooser that is open in a document. */
export function chooserOf(doc: Y.Doc): Chooser | null {
  return roomOf(doc).chooser;
}

/** Calls `listener` when a document's chooser opens, changes or closes. */
export function onChooser(doc: Y.Doc, listener: () => void): () => void {
  const { listeners } = roomOf(doc);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** How far a new map is moved off one that lies where it would, as a share of its width. */
const ASIDE = 0.05;

/**
 * The frame a new map gets without being drawn: 16 to 9, a good part of what is
 * seen, about a point or in the middle. In the middle it goes into the frame
 * that is there, as what a click there makes does, but not into another map;
 * and not right on top of one.
 */
export function newRect(
  session: Pick<ToolSession, "environment" | "extensions">,
  about?: { readonly parent: ElementId | null; readonly x: number; readonly y: number },
): Pick<NewMapArgs, "rect" | "parent"> {
  const { doc, services } = session.environment();
  const { scene, camera } = services;
  const seen = camera.viewport();
  const w = NEW_SHARE * Math.min(seen.w, seen.h / NEW_ASPECT);
  const h = w * NEW_ASPECT;
  if (about !== undefined)
    return {
      rect: { x: about.x - w / 2, y: about.y - h / 2, w, h },
      parent: about.parent,
    };
  const { space, cx, cy } = camera.get();
  const local = { space, x: cx, y: cy };
  const from = scene.offset(space, null);
  const world = { x: cx + from.x, y: cy + from.y };
  const env = { doc, extensions: session.extensions };
  const isMap = (id: ElementId): boolean => mapOf(env, [id]) !== null;
  let parent = drawingParent(doc, services, { world, local } as ToolPointerEvent);
  while (parent !== null && isMap(parent))
    parent = scene.placement(parent)?.parent ?? null;
  const shift = scene.offset(space, parent);
  const at = { x: cx + shift.x - w / 2, y: cy + shift.y - h / 2 };
  const maps = scene.children(parent).filter(isMap);
  const step = ASIDE * w;
  const isTaken = (): boolean =>
    maps.some((id) => {
      const map = scene.placement(id);
      return map !== null && Math.hypot(map.x - at.x, map.y - at.y) < step / 2;
    });
  for (let i = 0; i < maps.length && isTaken(); i++) {
    at.x += step;
    at.y += step;
  }
  return { rect: { ...at, w, h }, parent };
}

export class Chooser {
  readonly #session: ToolSession;
  readonly #room: Room;
  /** The map; null while there is none. */
  readonly map: FoundMap | null;
  readonly #language: string;
  /** The map's view in the document. */
  #stored: MapView | null = null;
  #hasGrid = false;
  /** The map's colour set and layers, which say whether it shows relief. */
  #model: MapModel | null = null;
  #look: Look;
  /** What the gesture shows now. */
  #shown: MapView | null = null;
  #gesture: Gesture | null = null;
  /** The place chosen last, for the frame's name. */
  #place: string | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #still: AbortController | null = null;
  #isHeld = false;
  /** What lies on the map, as the document has it; found when it is needed. */
  #riders: Riders | null = null;
  readonly #forgetRiders = (): void => {
    this.#riders = null;
  };
  #moving: ReturnType<typeof setTimeout> | undefined;
  /** Why the fine data is not to be had, as the names tell; false where it is, or is not known yet. */
  #missing: MissingData | false = false;
  /** The same of the last view that data was made for. */
  #made: { readonly view: string; readonly coarser: MissingData | false } | null = null;
  #closed = false;

  /** Opens the chooser of the selected map, or with `isNew` of one to come; null where there is none. */
  static open(session: ToolSession, isNew: boolean): Chooser | null {
    const env = session.environment();
    const map = isNew
      ? null
      : mapOf({ ...env, extensions: session.extensions }, env.services.selection.get());
    if (map === null && !isNew) return null;
    return new Chooser(session, map);
  }

  private constructor(session: ToolSession, map: FoundMap | null) {
    this.#session = session;
    this.map = map;
    const { doc, services } = session.environment();
    this.#room = roomOf(doc);
    this.#language = services.language.locale();
    if (map === null) this.#look = worldLook(NEW_ASPECT);
    else {
      const model = modelOf(session.environment(), map.id);
      const { view } = model;
      this.#stored = view;
      this.#hasGrid = layersOf(model, themeOf(model.theme)).grid.on;
      this.#model = model;
      const { id: _, ...look } = view;
      this.#look = look;
    }
    this.#room.chooser = this;
    doc.on("update", this.#forgetRiders);
    this.#tell();
    // Loaded now, so that the first drag finds it; the search's names too.
    pageKit().then(
      () => this.#tell(),
      () => this.#tell(),
    );
    mapMaker()
      // i18n-ignore: a search nobody sees, that has the names read and ready
      .search({ text: "a", language: this.#language, limit: 1 })
      .then(({ coarser }) => {
        this.#missing = coarser;
        if (coarser !== false) this.#tell();
      })
      .catch(() => {});
  }

  #tell(): void {
    for (const listener of [...this.#room.listeners]) listener();
    if (!this.#closed) this.#session.requestOverlay();
  }

  get look(): Look {
    return this.#look;
  }

  /** The program chooses the projection. */
  get isAuto(): boolean {
    return this.#look.auto;
  }

  /**
   * So little of the world is shown that the program's own heights look coarse. A map
   * with fetched ones may have them for this view as well: it is told when it has not.
   */
  get isTerrainCoarse(): boolean {
    const model = this.#model;
    if (model === null || model.heightsFrom !== null) return false;
    return coarseTerrain(model, this.#look.width) !== null;
  }

  /** A map this small can have details that the program does not come with (finer.ts), and has not. */
  get isWithoutDetails(): boolean {
    return isSmallArea(this.#look) && (this.#model?.detailsFrom ?? null) === null;
  }

  /**
   * Why the map will be coarser than it should be, if the user is done now:
   * known when its data is made, and mostly before, from the names. Before
   * anything is chosen (`isUntouched`), why maps of countries and smaller places
   * will be.
   */
  get coarser(): MissingData | false {
    const view = this.#shown;
    if (view === null) return this.#missing;
    if (view.width > FINEST_WIDTH) return false;
    return this.#made?.view === view.id ? this.#made.coarser : this.#missing;
  }

  /** There is no map yet, or it shows what it did. */
  get isUntouched(): boolean {
    return this.#shown === null;
  }

  /** Where the map is, as the document has it; null when it is gone. */
  box(): MapBox | null {
    if (this.map === null) return null;
    const at = this.#session.environment().services.scene.placement(this.map.id);
    if (at === null || !(at.w > 0) || !(at.h > 0)) return null;
    return { space: at.parent, x: at.x, y: at.y, w: at.w, h: at.h, rot: at.rot };
  }

  get aspect(): number {
    const box = this.box();
    return box === null ? NEW_ASPECT : box.h / box.w;
  }

  // -------------------------------------------------------------------------
  // Moving about
  // -------------------------------------------------------------------------

  /** The world is being moved: the panel lets all of the map be seen. */
  get isMoving(): boolean {
    return this.#isHeld || this.#moving !== undefined;
  }

  /** The pointer took hold of the world, or let it go. */
  hold(isHeld: boolean): void {
    this.#isHeld = isHeld;
    if (!isHeld) this.#wait();
    this.#tell();
  }

  /** The wheel moves it, for a moment at a time. */
  #touch(): void {
    clearTimeout(this.#moving);
    this.#moving = setTimeout(() => {
      this.#moving = undefined;
      this.#tell();
    }, MOVING_MS);
  }

  /** The place at a point of the map; null off the globe, and until the map can be moved. */
  placeAt(at: At): Place | null {
    return readyKit()?.placeAt(this.#look, this.aspect, at) ?? null;
  }

  /** Puts a place at a point of the map. */
  moveTo(place: Place, at: At): void {
    this.#move((kit, look, aspect) => kit.moveTo(look, aspect, place, at));
  }

  pan(right: number, down: number): void {
    this.#move((kit, look, aspect) => kit.panned(look, aspect, right, down));
  }

  /** Two fingers, the wheel (`from` and `to` are the same), or a trackpad (`factor` 1). */
  pinch(from: At, to: At, factor: number): void {
    this.#touch();
    this.#move((kit, look, aspect) => kit.pinched(look, aspect, from, to, factor));
  }

  zoom(factor: number): void {
    const at: At = [0.5, this.aspect / 2];
    this.#move((kit, look, aspect) => kit.zoomed(look, aspect, at, factor));
  }

  /** One of the projections, or "auto". */
  setProjection(projection: string): void {
    this.#move((kit, look, aspect) => kit.projectedIn(look, aspect, projection));
  }

  setTurn(degrees: number): void {
    this.#move((kit, look, aspect) => kit.turnedTo(look, aspect, degrees));
  }

  /** Back to a look from before (a drag that was broken off). */
  restore(look: Look): void {
    this.#show(look);
  }

  #move(
    next: (
      kit: NonNullable<ReturnType<typeof readyKit>>,
      look: Look,
      aspect: number,
    ) => Look,
  ): void {
    const kit = readyKit();
    if (kit === null || this.map === null) return;
    this.#show(next(kit, this.#look, this.aspect));
  }

  #show(look: Look): void {
    if (this.#closed || this.map === null || this.#stored === null) return;
    this.#look = look;
    this.#rest();
    const view: MapView = { ...look, id: newViewId() };
    if (sameView(view, this.#stored)) {
      // Back where it was: nothing is held back.
      this.#shown = null;
      this.#gesture?.cancel();
      this.#gesture = null;
      this.#tell();
      return;
    }
    this.#shown = view;
    const aspect = this.aspect;
    const draft = readyKit()?.drafter.draft(view, aspect, this.#hasGrid) ?? null;
    if (draft !== null) keepDraft(view.id, { cut: draft, beside: false });
    this.#preview();
    this.#wait();
    this.#tell();
  }

  /** Better data is made when the world has stood still, and is not held. */
  #wait(): void {
    const view = this.#shown;
    clearTimeout(this.#timer);
    if (view === null || this.#isHeld) return;
    this.#timer = setTimeout(() => void this.#better(view, this.aspect), STILL_MS);
  }

  #preview(): void {
    const view = this.#shown;
    if (view === null || this.map === null || this.#closed) return;
    if (this.#gesture?.active !== true) this.#gesture = this.#session.gesture();
    // What lies on the map goes with the world (docs/adr/0082).
    this.#riders ??= new Riders(
      { ...this.#session.environment(), extensions: this.#session.extensions },
      this.map.id,
    );
    this.#gesture.preview({
      ...this.#riders.under(view),
      [this.map.id]: { data: { view } as never },
    });
  }

  /** The world moves again, or is done: what was being made for where it stood is given up. */
  #rest(): void {
    clearTimeout(this.#timer);
    this.#still?.abort();
    this.#still = null;
  }

  /** The world stands still: better data for it, coarse first. */
  async #better(view: MapView, aspect: number): Promise<void> {
    if (this.map === null) return;
    const still = new AbortController();
    this.#still = still;
    const model = modelOf(this.#session.environment(), this.map.id);
    // With what was fetched for the map, where that has all of the view.
    const request = cutRequest(model, view, aspect);
    const isMeant = (): boolean => !still.signal.aborted && this.#shown === view;
    try {
      if ((await betterDraft(request, still.signal)) && isMeant()) this.#preview();
      if (!isMeant()) return;
      const { bytes, coarser } = await shelvedCut(request, still.signal);
      const cut = await readCut(bytes);
      if (cut === null || !isMeant()) return;
      this.#made = { view: view.id, coarser };
      this.#tell();
      keepDraft(view.id, { cut, beside: false });
      this.#preview();
    } catch {
      // The draft stays; the map's data is asked for again when it is done.
    }
  }

  // -------------------------------------------------------------------------
  // Finding a place
  // -------------------------------------------------------------------------

  async search(text: string): Promise<readonly FoundPlace[]> {
    const { found, coarser } = await mapMaker().search({
      text,
      language: this.#language,
      limit: FOUND_PLACES,
    });
    this.#missing = coarser;
    return found;
  }

  /** Shows a place that was found. A map that is not there yet is made with it. */
  async choose(place: FoundPlace): Promise<void> {
    const kit = await pageKit();
    if (this.#closed) return;
    this.#place = place.name;
    this.#take(kit.lookAt(place.box, this.aspect));
  }

  /** One of the quick choices; `name` is what the button says. */
  async chooseQuick(key: QuickKey, name: string): Promise<void> {
    const kit = await pageKit();
    if (this.#closed) return;
    const quick = kit.QUICK_LOOKS.find((one) => one.key === key);
    if (quick === undefined) return;
    this.#place = key === "world" ? undefined : name;
    this.#take(
      quick.box === null ? worldLook(this.aspect) : kit.lookAt(quick.box, this.aspect),
    );
  }

  #take(look: Look): void {
    if (this.map !== null) this.#show(look);
    else this.create(newRect(this.#session), look);
  }

  /**
   * Makes the map, and goes on with it in the tool that chooses its view. In
   * `at`, or in the middle of what is seen; showing `look`, or the world.
   */
  create(at: Pick<NewMapArgs, "rect" | "parent">, look?: Look): boolean {
    if (this.#closed || this.map !== null) return false;
    const { services } = this.#session.environment();
    const args: NewMapArgs = {
      ...at,
      view: { ...(look ?? worldLook(at.rect.h / at.rect.w)), id: newViewId() },
      ...(this.#place === undefined ? {} : { place: this.#place }),
    };
    const outcome = this.#session.run(MAP_COMMANDS.new, args);
    if (!outcome.ok) {
      services.notices.show(mapLabel("insert.failed"));
      return false;
    }
    // Stops this tool, and the chooser with it.
    services.tools.pick(VIEW_TOOL);
    return true;
  }

  // -------------------------------------------------------------------------
  // The end
  // -------------------------------------------------------------------------

  /** Writes what is held back, as one undo step; the chooser stays open. */
  settle(): void {
    const view = this.#shown;
    const gesture = this.#gesture;
    this.#shown = null;
    this.#gesture = null;
    // Not `#rest`: what is made for this view is now for the map itself.
    clearTimeout(this.#timer);
    this.#still = null;
    if (view === null || this.map === null) {
      gesture?.cancel();
      return;
    }
    const args = {
      id: this.map.id,
      view,
      ...(this.#place === undefined ? {} : { place: this.#place }),
    };
    // Something else may have ended the gesture (a colour dragged in a panel);
    // the view is written all the same. Through a gesture, not the session's
    // `run`: that does nothing any more once the tool is being put away.
    const open = gesture?.active === true ? gesture : this.#session.gesture();
    const outcome = open.commit(MAP_COMMANDS.setView, args);
    if (outcome.ok) this.#stored = view;
    else {
      const { services } = this.#session.environment();
      if (this.box() !== null) services.notices.show(mapLabel("change-view.failed"));
      const { id: _, ...look } = this.#stored!;
      this.#look = look;
    }
  }

  /** The user is done: what is held back is written, and the tool put away. */
  finish(): void {
    this.settle();
    this.#session.done();
  }

  /** The user wants none of it: as before the tool was picked. */
  cancel(): void {
    this.#rest();
    this.#shown = null;
    this.#gesture?.cancel();
    this.#gesture = null;
    this.#session.done();
  }

  /** The tool was put away. */
  close(): void {
    if (this.#closed) return;
    this.settle();
    this.#closed = true;
    this.#session.environment().doc.off("update", this.#forgetRiders);
    clearTimeout(this.#moving);
    if (this.#room.chooser === this) this.#room.chooser = null;
    this.#tell();
  }
}
