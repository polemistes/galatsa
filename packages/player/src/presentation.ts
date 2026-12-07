// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// A presentation: a route of stops played through the camera. The state is
// small: the route, the stop that was shown last, the stop the camera is on
// its way to, and whether the presenter has left the route.
//
// - "stop": the camera shows a stop of the route.
// - "moving": it is on its way to one, along that stop's transition.
// - "roaming": the presenter moved the camera. The route is paused: what the
//   last stop showed and hid stays, "back" returns to that stop, and "next"
//   goes on to the stop after it.
//
// A stop may show some of its elements one at a time (its builds): the
// presentation is then at a stop with a number of them shown. "Next" shows
// one more, fading it in, before the route goes on; "previous" takes one
// back. A stop is arrived at from the one before with none shown, and from
// anywhere else (from behind, by a jump) with all of them.
//
// A detour takes the camera off the route to show something else: all the
// content (the overview), or one element. It is roaming with a flight to
// begin it: "back" returns to the stop, "next" goes on.
//
// Every input is accepted in every state and at any time, also in the middle
// of a transition: the camera (playback.ts) continues from what is on screen,
// without a jump. See docs/adr/0015-presentation.md.

import {
  defaultElementPadding,
  hiddenAt,
  isRemoved,
  OVERVIEW_PADDING,
  regionToWorld,
  stopRegion,
  viewRegion,
  type CameraView,
  type ElementId,
  type Json,
  type Rect,
  type Region,
  type RouteId,
  type StopId,
  type StopView,
} from "@galatsa/core";
import {
  readTransitionValue,
  type AnyTransition,
  type ComfortSettings,
  type ContributionId,
} from "@galatsa/extension-api";
import {
  DEFAULT_COMFORT_PREFERENCES,
  fly,
  reducedBySystem,
  resolveComfort,
  type ComfortPreferences,
} from "@galatsa/extension-transitions";
import {
  readRoutes,
  readSteps,
  viewOfRegion,
  type PresentationSource,
  type RouteInfo,
  type Screen,
  type Step,
  type StopsAndRoutes,
} from "./model.ts";
import {
  Playback,
  type GoalChange,
  type Hidden,
  type Leg,
  type Picture,
  type Shot,
  sameMembers,
} from "./playback.ts";
import { Anchor } from "./roam.ts";

export type Phase = "stop" | "moving" | "roaming";

/** Where a detour takes the camera: to all the content, or to one element. */
export type Detour = "overview" | "element" | "place";

export interface PresentationState {
  /** The routes that can be played, in list order. */
  readonly routes: readonly RouteInfo[];
  /** The route being played; null when the document has none. */
  readonly route: RouteId | null;
  /** Its steps, in playing order. */
  readonly steps: readonly Step[];
  /**
   * The step the presentation is at: the stop shown, the stop it is on its
   * way to, or, while roaming, the stop shown last. -1 when there is none.
   */
  readonly position: number;
  /** How many of the builds of the step at `position` are shown (or will be, when the camera is there). */
  readonly built: number;
  readonly phase: Phase;
  /**
   * The detour the camera is on, until the presenter moves it or the route
   * goes on: the overview or an element. Null on the route, and when the
   * presenter roams by hand.
   */
  readonly detour: Detour | null;
  /**
   * What one press of "next" shows: a step and how many of its builds. Null
   * when "next" does nothing (the end of the route).
   */
  readonly upcoming: { readonly position: number; readonly built: number } | null;
  /** Whether the camera moves without motion now (cross-fades only). */
  readonly reducedMotion: boolean;
  /** The presenter's own choice of that for this presentation; null: as set up. */
  readonly motionChoice: boolean | null;
}

export interface PresentationOptions {
  readonly source: PresentationSource;
  readonly screen: Screen;
  /**
   * Looks a transition up by its id (the viewing host's `transition`). A stop
   * that names none, or one that is not found, flies (the route's default).
   */
  readonly transitions?: (id: ContributionId) => AnyTransition | undefined;
  /** Milliseconds from any fixed start; default the platform's clock. */
  readonly now?: () => number;
  /** The user's comfort settings; default the calm defaults, following the system. */
  readonly preferences?: ComfortPreferences;
  /** The system's "reduce motion" setting. */
  readonly systemReducedMotion?: boolean;
  /** The route to play; default the first. */
  readonly route?: RouteId | null;
  /** The step to start at; default the first. */
  readonly step?: number;
  /** What to show when there is no stop to start at. */
  readonly view?: CameraView;
}

const NOTHING: Hidden = new Set();
const ORIGIN: CameraView = { space: null, cx: 0, cy: 0, zoom: 1 };

function defaultClock(): () => number {
  const p = (globalThis as { performance?: { now(): number } }).performance;
  return p ? () => p.now() : () => Date.now();
}

export class Presentation {
  readonly #source: PresentationSource;
  readonly #now: () => number;
  readonly #transitions: (id: ContributionId) => AnyTransition | undefined;
  readonly #preferences: ComfortPreferences;
  readonly #anchor: Anchor;
  readonly #playback: Playback;
  readonly #listeners = new Set<() => void>();
  readonly #hidden = new Map<string, Hidden>();
  #system: boolean;
  #choice: boolean | null = null;
  #sr: StopsAndRoutes;
  #routes: RouteInfo[];
  #route: RouteId | null;
  #steps: Step[];
  /** The step shown last: where "back" returns to. */
  #at: number;
  /** How many of its builds are shown. */
  #atBuilt = 0;
  /** The step the camera is on its way to (while moving). */
  #target: number;
  /** How many of that step's builds are shown when the camera arrives. */
  #targetArrive = 0;
  /** How many are shown a moment after: those asked for on the way fade in then. */
  #targetBuilt = 0;
  #phase: Phase;
  /** The detour the camera is on, with what it shows, read again when the screen changes size. */
  #detour: { readonly kind: Detour; readonly view: StopView } | null = null;
  #state: PresentationState | null = null;

  constructor(options: PresentationOptions) {
    this.#source = options.source;
    this.#now = options.now ?? defaultClock();
    this.#transitions = options.transitions ?? (() => undefined);
    this.#preferences = options.preferences ?? DEFAULT_COMFORT_PREFERENCES;
    this.#system = options.systemReducedMotion ?? false;
    this.#sr = this.#source.stopsAndRoutes();
    this.#routes = readRoutes(this.#sr);
    const wanted = options.route ?? null;
    this.#route = this.#routes.some((r) => r.id === wanted)
      ? wanted
      : (this.#routes[0]?.id ?? null);
    this.#steps = readSteps(this.#source, this.#sr, this.#route);
    this.#at = this.#steps.length === 0 ? -1 : this.#clamp(options.step ?? 0);
    this.#target = this.#at;
    this.#phase = this.#at < 0 ? "roaming" : "stop";
    const resolver = this.#source.resolver;
    this.#anchor = new Anchor(resolver);
    // The presentation starts as the route arrives at a stop: none of the
    // stop's builds is shown yet.
    const first = this.#at < 0 ? null : this.#shot(this.#at, 0, options.screen);
    this.#playback = new Playback({
      view: first?.view ?? options.view ?? ORIGIN,
      hidden: first?.hidden ?? NOTHING,
      comfort: this.#comfort(),
      screen: options.screen,
      spaces: {
        offset: (from, to) => resolver.offset(from, to),
        parentOf: (id) => resolver.parentOf(id),
        place: (view) => this.#anchor.place(view),
        zoomAbout: (view, ax, ay, factor) => this.#anchor.zoomAbout(view, ax, ay, factor),
      },
    });
  }

  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  get state(): PresentationState {
    this.#settle();
    this.#state ??= {
      routes: this.#routes,
      route: this.#route,
      steps: this.#steps,
      position: this.#phase === "moving" ? this.#target : this.#at,
      built: this.#phase === "moving" ? this.#targetBuilt : this.#atBuilt,
      phase: this.#phase,
      detour: this.#phase === "roaming" ? (this.#detour?.kind ?? null) : null,
      upcoming: this.#upcoming(),
      reducedMotion: this.#comfort().reducedMotion,
      motionChoice: this.#choice,
    };
    return this.#state;
  }

  /** What the screen shows now (or at `now`). */
  picture(now: number = this.#now()): Picture {
    const picture = this.#playback.picture(now);
    this.#settle(now);
    return picture;
  }

  /** The size of the screen the stops are fitted to. */
  get screen(): Screen {
    return this.#playback.screen;
  }

  /**
   * What a step of the route shows with `built` of its builds shown: the
   * region of its stop and what is hidden there. Null when there is no such
   * step, or its stop shows nothing. For pictures of the stops (the notes).
   */
  shown(index: number, built: number): { region: Region; hidden: Hidden } | null {
    const step = this.#steps[index];
    if (step === undefined) return null;
    const region = stopRegion(this.#sr, this.#source.resolver, step.stop);
    return region === null ? null : { region, hidden: this.#hiddenAt(index, built) };
  }

  /**
   * Reduced motion is on because the system asks for it: the user's
   * preference follows the system, the system's setting is on, and the
   * presenter has not chosen. The player then says so, so that a cross-fade
   * where a flight was expected is never left unexplained.
   */
  get reducedBySystem(): boolean {
    return this.#choice === null && reducedBySystem(this.#preferences, this.#system);
  }

  /** True while the camera is in motion: more frames are to be drawn. */
  get moving(): boolean {
    return this.#playback.moving(this.#now());
  }

  /** Calls `listener` when the state changes; returns how to stop. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // -------------------------------------------------------------------------
  // The route
  // -------------------------------------------------------------------------

  /**
   * One step on: the next of the stop's builds, or, when all of them are
   * shown, the next stop (with none of its builds shown). While roaming: on
   * from the stop shown last (the route goes on from where it was left), or
   * back to that stop if nothing comes after it. At the end of the route
   * nothing happens.
   */
  next(): void {
    this.#settle();
    const { index, built } = this.#base();
    if (built < this.#builds(index)) this.#build(index, built + 1);
    else if (index + 1 < this.#steps.length) this.#travel(index + 1, 0);
    else if (this.#phase === "roaming") this.back();
  }

  /**
   * One step back: the build shown last is taken away, or, when none is
   * shown, the stop before (with all its builds shown). While roaming: back
   * to the stop shown last.
   */
  previous(): void {
    this.#settle();
    if (this.#phase === "roaming") this.back();
    else {
      const { index, built } = this.#base();
      if (built > 0 && index >= 0) this.#build(index, built - 1);
      else if (index > 0) this.#travel(index - 1, this.#builds(index - 1));
    }
  }

  /** After roaming or a detour: back to the stop shown last, as it was left. Otherwise nothing. */
  back(): void {
    this.#settle();
    if (this.#phase === "roaming" && this.#at >= 0) this.#travel(this.#at, this.#atBuilt);
  }

  /**
   * Jumps to a step of the route (0 is the first), along that stop's
   * transition, with all its builds shown: what walking there and through
   * it leaves on screen.
   */
  goTo(index: number): void {
    this.#settle();
    if (!Number.isInteger(index) || index < 0 || index >= this.#steps.length) return;
    const all = this.#builds(index);
    // The stop shown, or the one the camera is on its way to: only its
    // builds are left to show.
    if (this.#phase !== "roaming" && index === this.#base().index) {
      if (this.#base().built !== all) this.#build(index, all);
      return;
    }
    this.#travel(index, all);
  }

  /** Where `next` goes, without going there. */
  #upcoming(): { position: number; built: number } | null {
    const { index, built } = this.#base();
    if (index < 0 && this.#steps.length === 0) return null;
    if (built < this.#builds(index)) return { position: index, built: built + 1 };
    if (index + 1 < this.#steps.length) return { position: index + 1, built: 0 };
    return this.#phase === "roaming" ? { position: index, built } : null;
  }

  /** The step input counts from, with its builds: the one the camera is heading for, else the one shown last. */
  #base(): { index: number; built: number } {
    return this.#phase === "moving"
      ? { index: this.#target, built: this.#targetBuilt }
      : { index: this.#at, built: this.#atBuilt };
  }

  /** How many builds a step has. */
  #builds(index: number): number {
    return this.#steps[index]?.builds.length ?? 0;
  }

  /**
   * Shows `built` of the builds of the step the presentation is at. At the
   * stop the change fades. On the way there the motion and what it arrives
   * at are left alone, and the change fades when the camera is there. From
   * roaming the camera goes back to the stop as it was left, and the change
   * fades there.
   */
  #build(index: number, built: number): void {
    const now = this.#now();
    this.#settle(now);
    if (this.#phase === "stop") {
      this.#atBuilt = built;
      this.#playback.fadeTo(this.#hiddenAt(index, built), now);
      this.#emit();
    } else if (this.#phase === "moving") {
      this.#targetBuilt = built;
      this.#playback.follow(this.#leg(index), now, "document");
      this.#emit();
    } else this.#travel(index, built, this.#atBuilt);
  }

  /**
   * Plays another route. If it visits the stop shown last, it goes on from
   * there (its first visit to it); otherwise from its first stop.
   */
  setRoute(route: RouteId): void {
    this.#settle();
    if (route === this.#route || !this.#routes.some((r) => r.id === route)) return;
    const stop = this.#steps[this.#at]?.stop;
    this.#route = route;
    this.#rereadSteps();
    const same = stop === undefined ? -1 : this.#steps.findIndex((s) => s.stop === stop);
    const now = this.#now();
    this.#at = same;
    this.#atBuilt = this.#builds(same);
    if (this.#steps.length === 0) this.#stranded(now);
    else if (same >= 0 && this.#phase === "roaming")
      this.#playback.setHidden(this.#hiddenAt(same, this.#atBuilt), now);
    else {
      // At the same stop the camera stays, and what the new route shows and
      // hides there takes over (with all the stop's builds shown); otherwise
      // the new route starts, as a presentation does.
      this.#travel(Math.max(same, 0), same < 0 ? 0 : this.#atBuilt);
      return;
    }
    this.#emit();
  }

  // -------------------------------------------------------------------------
  // Free roaming
  // -------------------------------------------------------------------------

  /** Moves the picture by a distance in CSS pixels. The route is paused. */
  pan(dx: number, dy: number): void {
    const now = this.#now();
    // A stop the camera has just arrived at is the one the route is paused at.
    this.#settle(now);
    this.#playback.pan(dx, dy, now);
    this.#detour = null;
    this.#roaming();
  }

  /** Zooms by `factor` about a point on screen (CSS pixels), which stays where it is. */
  zoomAt(point: { readonly x: number; readonly y: number }, factor: number): void {
    const screen = this.#playback.screen;
    const now = this.#now();
    this.#settle(now);
    this.#playback.zoomAt(
      point.x - screen.width / 2,
      point.y - screen.height / 2,
      factor,
      now,
    );
    this.#detour = null;
    this.#roaming();
  }

  /**
   * Two fingers moved: the point of the canvas that was at `from` is now at
   * `to`, and the picture is scaled by `factor`.
   */
  pinch(
    from: { readonly x: number; readonly y: number },
    to: { readonly x: number; readonly y: number },
    factor: number,
  ): void {
    this.zoomAt(from, factor);
    this.pan(to.x - from.x, to.y - from.y);
  }

  #roaming(): void {
    if (this.#phase === "roaming") {
      // The presenter moved the camera off a detour.
      if (this.#state?.detour != null) this.#emit();
      return;
    }
    this.#phase = "roaming";
    this.#emit();
  }

  // -------------------------------------------------------------------------
  // Detours
  // -------------------------------------------------------------------------

  /**
   * The overview: the camera flies out to show all the content, as a detour
   * from the route; asked for again while it is shown, back to the stop.
   * Nothing on an empty canvas.
   */
  overview(): void {
    this.#settle();
    if (this.#phase === "roaming" && this.#detour?.kind === "overview") {
      if (this.#at >= 0) this.back();
      return;
    }
    this.#fly("overview", { kind: "overview", padding: OVERVIEW_PADDING });
  }

  /**
   * Follows a link to a stop (docs/adr/0057): to its step in the route
   * being played, the first where it comes more than once, along its
   * transition, with none of its builds shown, as the route arrives there;
   * to a stop the route does not visit, as a detour, the way it shows it.
   * False where there is no such stop, or it shows nothing.
   */
  goToStop(stop: StopId): boolean {
    this.#settle();
    const index = this.#steps.findIndex((step) => step.stop === stop);
    if (index >= 0) {
      this.#travel(index, 0);
      return true;
    }
    const record = Object.hasOwn(this.#sr.stops, stop) ? this.#sr.stops[stop] : undefined;
    if (record === undefined || isRemoved(stop, record)) return false;
    return this.#fly("place", record.view);
  }

  /**
   * Zooms to an element (a frame, any element with a size, a group) as a
   * detour from the route: the camera flies to show it as a stop that
   * follows it would. False when there is no such element to show.
   */
  zoomTo(element: ElementId): boolean {
    this.#settle();
    const record = this.#source.resolver.get(element);
    if (record === undefined) return false;
    return this.#fly("element", {
      kind: "element",
      element,
      padding: defaultElementPadding(record.type),
    });
  }

  /**
   * Where things are on the canvas, in world coordinates, for a map of it
   * (the notes' map, docs/adr/0042-presenter-screen.md): the canvas as the
   * overview shows it, each step's region (null where it shows nothing),
   * and what the screen shows now.
   */
  map(): { canvas: Rect | null; steps: (Rect | null)[]; view: Rect | null } {
    const resolver = this.#source.resolver;
    const world = (region: Region | null): Rect | null =>
      region === null ? null : regionToWorld(resolver, region);
    let canvas: Rect | null;
    try {
      canvas = world(
        viewRegion(resolver, { kind: "overview", padding: OVERVIEW_PADDING }),
      );
    } catch {
      canvas = null;
    }
    const steps = this.state.steps.map((_, i) => world(this.shown(i, 0)?.region ?? null));
    return { canvas, steps, view: this.#viewNow() };
  }

  /** What the screen shows now, in world coordinates. */
  #viewNow(): Rect | null {
    const picture = this.#playback.picture(this.#now());
    const view = picture.kind === "view" ? picture.view : picture.to.view;
    const screen = this.#playback.screen;
    if (!(view.zoom > 0) || !(screen.width > 0) || !(screen.height > 0)) return null;
    const origin = this.#source.resolver.spaceOrigin(view.space);
    const w = screen.width / view.zoom;
    const h = screen.height / view.zoom;
    return { x: origin.x + view.cx - w / 2, y: origin.y + view.cy - h / 2, w, h };
  }

  /**
   * Flies to a point of the canvas (world coordinates) as a detour from the
   * route, at the zoom the screen has now: a click on the notes' map.
   */
  lookAt(point: { readonly x: number; readonly y: number }): boolean {
    this.#settle();
    const now = this.#viewNow();
    if (now === null) return false;
    return this.#fly("place", {
      kind: "rect",
      space: null,
      x: point.x - now.w / 2,
      y: point.y - now.h / 2,
      w: now.w,
      h: now.h,
    });
  }

  /** The region a detour shows now, fitted to the screen; null when it shows nothing. */
  #detourView(view: StopView): CameraView | null {
    let region: Region | null;
    try {
      region = viewRegion(this.#source.resolver, view);
    } catch {
      region = null;
    }
    return region === null ? null : viewOfRegion(region, this.#playback.screen);
  }

  /** Leaves the route and flies to what `view` shows, with what the stop shown last hides. */
  #fly(kind: Detour, view: StopView): boolean {
    const goal = this.#detourView(view);
    if (goal === null) return false;
    const now = this.#now();
    this.#detour = { kind, view };
    this.#playback.to(this.#flight(goal), now);
    this.#phase = "roaming";
    this.#emit();
    return true;
  }

  /** A flight to a view off the route. */
  #flight(view: CameraView): Leg {
    const hidden = this.#at < 0 ? NOTHING : this.#hiddenAt(this.#at, this.#atBuilt);
    return {
      goal: { view, hidden },
      transition: fly as AnyTransition,
      options: fly.read(null),
    };
  }

  // -------------------------------------------------------------------------
  // Comfort
  // -------------------------------------------------------------------------

  /**
   * The presenter's choice for this presentation: true for no camera motion
   * (every transition is a cross-fade), false to allow motion, null to follow
   * the settings and the system.
   */
  setReducedMotion(choice: boolean | null): void {
    if (choice === this.#choice) return;
    this.#choice = choice;
    this.#comfortChanged();
  }

  /** The system's "reduce motion" setting changed. */
  setSystemReducedMotion(reduced: boolean): void {
    if (reduced === this.#system) return;
    this.#system = reduced;
    this.#comfortChanged();
  }

  #comfort(): ComfortSettings {
    return resolveComfort(this.#preferences, this.#system, this.#choice);
  }

  #comfortChanged(): void {
    // A transition that is running goes on to the same goal under the new
    // settings (docs/adr/0005, section 7).
    this.#playback.setComfort(this.#comfort(), this.#now());
    this.#emit();
  }

  // -------------------------------------------------------------------------
  // The surroundings
  // -------------------------------------------------------------------------

  /** The size of the drawing area changed: a stop is fitted to the new size. */
  resize(screen: Screen): void {
    const old = this.#playback.screen;
    if (old.width === screen.width && old.height === screen.height) return;
    this.#settle();
    this.#playback.setScreen(screen);
    this.#refit("resize");
  }

  /**
   * The document changed: the routes, the steps, where the stops are and what
   * they hide are read again. The presentation stays at the same visit of the
   * route where it still exists.
   */
  documentChanged(): void {
    this.#settle();
    this.#anchor.invalidate();
    this.#sr = this.#source.stopsAndRoutes();
    this.#routes = readRoutes(this.#sr);
    const at = this.#steps[this.#at]?.entry;
    const target = this.#steps[this.#target]?.entry;
    const hiddenBefore = this.#at < 0 ? NOTHING : this.#hiddenAt(this.#at, this.#atBuilt);
    // A stop with all its builds shown keeps all of them, also new ones.
    const atAll = this.#atBuilt >= this.#builds(this.#at);
    const targetAll = this.#targetBuilt >= this.#builds(this.#target);
    const arriveAll = this.#targetArrive >= this.#builds(this.#target);
    if (!this.#routes.some((r) => r.id === this.#route))
      this.#route = this.#routes[0]?.id ?? null;
    this.#rereadSteps();
    const find = (entry: string | undefined, fallback: number): number => {
      const found =
        entry === undefined ? -1 : this.#steps.findIndex((s) => s.entry === entry);
      return found >= 0 ? found : this.#clamp(fallback);
    };
    if (this.#steps.length === 0) this.#stranded(this.#now());
    else {
      if (this.#at >= 0) this.#at = find(at, this.#at);
      this.#target = find(target, this.#target);
      const count = (index: number, built: number, all: boolean): number =>
        all ? this.#builds(index) : Math.min(built, this.#builds(index));
      this.#atBuilt = count(this.#at, this.#atBuilt, atAll);
      this.#targetBuilt = count(this.#target, this.#targetBuilt, targetAll);
      this.#targetArrive = count(this.#target, this.#targetArrive, arriveAll);
      this.#refit("document", hiddenBefore);
    }
    this.#emit();
  }

  /** The route has no stops (any more): the camera is the presenter's. */
  #stranded(now: number): void {
    this.#at = -1;
    this.#target = -1;
    this.#atBuilt = 0;
    this.#targetBuilt = 0;
    this.#targetArrive = 0;
    this.#detour = null;
    // A transition that was running comes to rest by itself.
    this.#playback.halt(now);
    this.#playback.setHidden(NOTHING, now);
    this.#phase = "roaming";
  }

  /**
   * Shows the stop as it is now: where it is, at this screen size, with what
   * it hides. A transition on its way there goes on undisturbed when the goal
   * is the same, and is steered onto it when it moved a little (playback.ts).
   */
  #refit(change: GoalChange, hiddenBefore?: Hidden): void {
    const now = this.#now();
    this.#settle(now);
    if (this.#phase === "stop") this.#playback.rest(this.#goal(this.#at, this.#atBuilt));
    else if (this.#phase === "moving")
      this.#playback.follow(this.#leg(this.#target), now, change);
    else if (hiddenBefore !== undefined) {
      // Roaming: what the stop shown last hides is shown as it is now, if the
      // document changed it; otherwise the picture is left as it is.
      const hidden = this.#at < 0 ? NOTHING : this.#hiddenAt(this.#at, this.#atBuilt);
      if (!sameMembers(hidden, hiddenBefore)) this.#playback.setHidden(hidden, now);
    } else if (this.#detour !== null && this.#playback.heading(now) !== null) {
      // On the way to a detour: it is fitted to the new screen.
      const view = this.#detourView(this.#detour.view);
      if (view !== null) this.#playback.follow(this.#flight(view), now, change);
    }
  }

  // -------------------------------------------------------------------------
  // Inside
  // -------------------------------------------------------------------------

  #clamp(index: number): number {
    const last = this.#steps.length - 1;
    return Number.isFinite(index) ? Math.min(Math.max(Math.trunc(index), 0), last) : 0;
  }

  #rereadSteps(): void {
    this.#steps = readSteps(this.#source, this.#sr, this.#route);
    this.#hidden.clear();
  }

  /**
   * What the route hides at a step with `built` of its builds shown, as one
   * set per state until the document changes.
   */
  #hiddenAt(index: number, built: number): Hidden {
    const step = this.#steps[index];
    if (this.#route === null || step === undefined) return NOTHING;
    const all = built >= step.builds.length;
    const key = `${index}/${all ? "all" : built}`;
    let hidden = this.#hidden.get(key);
    if (hidden === undefined) {
      if (all) hidden = hiddenAt(this.#sr, this.#route, step.place);
      else {
        // The builds played here are those whose elements are there to show.
        const set = hiddenAt(this.#sr, this.#route, step.place, 0);
        for (const element of step.builds.slice(0, Math.max(0, built)))
          set.delete(element);
        hidden = set;
      }
      this.#hidden.set(key, hidden);
    }
    return hidden;
  }

  /** A step as the screen shows it at rest; the view is null if the stop shows nothing now. */
  #shot(
    index: number,
    built: number,
    screen: Screen,
  ): { view: CameraView | null; hidden: Hidden } {
    const step = this.#steps[index];
    const region = step ? stopRegion(this.#sr, this.#source.resolver, step.stop) : null;
    return {
      view: region !== null ? viewOfRegion(region, screen) : null,
      hidden: this.#hiddenAt(index, built),
    };
  }

  #goal(index: number, built: number): Shot {
    const shot = this.#shot(index, built, this.#playback.screen);
    // A stop that shows nothing any more leaves the camera where it is.
    return {
      view: shot.view ?? this.#playback.current(this.#now()),
      hidden: shot.hidden,
    };
  }

  /**
   * The way to the step the camera is heading for: its goal, the transition
   * into its stop, and the builds asked for on the way, which fade in when
   * the camera is there.
   */
  #leg(index: number): Leg {
    const arrive = this.#targetArrive;
    const built = this.#targetBuilt;
    const stop = this.#sr.stops[this.#steps[index]?.stop ?? ""];
    const value = readTransitionValue((stop?.transition ?? null) as Json);
    const transition: AnyTransition =
      (value !== null ? this.#transitions(value.type) : undefined) ??
      (fly as AnyTransition);
    let options: unknown;
    try {
      options = transition.read(value?.options ?? null);
    } catch {
      options = null;
    }
    const goal = this.#goal(index, arrive);
    if (built === arrive) return { goal, transition, options };
    return { goal, transition, options, then: this.#hiddenAt(index, built) };
  }

  /**
   * Goes to a step, to show it with `built` of its builds: `arrive` of them
   * when the camera arrives (default all of those), the rest fading in then.
   */
  #travel(index: number, built: number, arrive = built): void {
    const now = this.#now();
    this.#target = index;
    this.#targetBuilt = built;
    this.#targetArrive = arrive;
    this.#detour = null;
    this.#playback.to(this.#leg(index), now);
    if (this.#playback.heading(now) !== null) this.#phase = "moving";
    else {
      this.#phase = "stop";
      this.#at = index;
      this.#atBuilt = built;
    }
    this.#emit();
  }

  /**
   * Notices that the camera has arrived. Builds that were asked for on the
   * way may still be fading in then, as at a stop.
   */
  #settle(now: number = this.#now()): void {
    if (this.#phase !== "moving" || this.#playback.heading(now) !== null) return;
    this.#phase = "stop";
    this.#at = this.#target;
    this.#atBuilt = this.#targetBuilt;
    this.#emit();
  }

  #emit(): void {
    this.#state = null;
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (error) {
        console.error(error);
      }
    }
  }
}
