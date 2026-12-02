// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Clicks of the mouse in a presentation: a single click goes on in the
// route, a double click zooms, and a double click never goes on. The first
// click reaches the program before anybody knows whether a second follows,
// so a single click waits for the limit of a double click before it goes on
// (docs/adr/0024-one-at-a-time-overview-and-zoom.md). No DOM: the player
// tells it of the clicks and of every other input.

/**
 * Two clicks of the mouse no longer apart than this (milliseconds), at the
 * same place, are a double click, which zooms to what is under the pointer.
 * The program's own limit: a page cannot read the system's, and the first
 * click reaches it before anybody knows whether a second follows. So a
 * single click goes on only when the limit has passed, and a double click
 * never goes on in the route. Keys, clickers and touch do not wait.
 */
export const DOUBLE_CLICK_MS = 300;
/** Two clicks are at the same place when no farther apart than this (CSS pixels). */
export const DOUBLE_CLICK_SLOP = 8;

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The time and the timers the clicks use; a page's own, or a test's. */
export interface ClickClock {
  now(): number;
  later(ms: number, work: () => void): unknown;
  cancel(handle: unknown): void;
}

/** What a click does. */
export interface ClickActions {
  /** A single click, when its time is out (or when other input comes first). */
  next(): void;
  /** A double click, at the place of its second click. */
  zoom(at: Point): void;
}

/**
 * The clicks of the mouse on the stage, in the order they come.
 *
 * - A click waits `DOUBLE_CLICK_MS` (measured from its release) for a second
 *   one at the same place; without one it goes on.
 * - A second click in time makes a double click: it zooms, and neither click
 *   goes on. Clicks that follow it in time at the same place belong to it and
 *   do nothing (a triple click is a double click).
 * - A click that did something else (it lifted the black screen) is spent
 *   the same way: a second click in time at its place does nothing.
 * - Any other input (a key, a button, the wheel, a drag) first lets a
 *   waiting click go on, so the presenter's inputs are carried out in the
 *   order they were given and none undoes a later one.
 */
export class Clicks {
  readonly #clock: ClickClock;
  readonly #actions: ClickActions;
  /** The last click: waiting to go on, or spent (it may not go on). */
  #last: { at: Point; time: number; spent: boolean } | null = null;
  #timer: unknown = null;

  constructor(clock: ClickClock, actions: ClickActions) {
    this.#clock = clock;
    this.#actions = actions;
  }

  /** Whether a click is waiting to go on. */
  get waiting(): boolean {
    return this.#last !== null && !this.#last.spent;
  }

  /** A click of the mouse, released at `at`, on the stage. */
  click(at: Point): void {
    const now = this.#clock.now();
    const last = this.#last;
    this.#forget();
    if (last !== null && this.#near(last, at, now)) {
      // A second click in time: a double click zooms; one more after that, or
      // after a spent click, belongs to it and does nothing.
      this.#last = { at, time: now, spent: true };
      if (!last.spent) this.#actions.zoom(at);
      return;
    }
    // Too late or elsewhere: the click before goes on (its timer is late).
    if (last !== null && !last.spent) this.#actions.next();
    this.#last = { at, time: now, spent: false };
    this.#timer = this.#clock.later(DOUBLE_CLICK_MS, () => {
      this.#timer = null;
      const waiting = this.#last;
      this.#last = null;
      if (waiting !== null && !waiting.spent) this.#actions.next();
    });
  }

  /**
   * A click that did something else at `at` (lifting the black screen): a
   * waiting click goes on first, and a second click in time there does
   * nothing. Called again at the release, the time counts from there.
   */
  spend(at: Point): void {
    this.flush();
    this.#last = { at, time: this.#clock.now(), spent: true };
  }

  /** Other input: a waiting click goes on now, and the clicks before are forgotten. */
  flush(): void {
    const last = this.#last;
    this.#forget();
    if (last !== null && !last.spent) this.#actions.next();
  }

  /** Forgets every click, without going on (the presentation ends). */
  dispose(): void {
    this.#forget();
  }

  #near(last: { at: Point; time: number }, at: Point, now: number): boolean {
    return (
      now - last.time <= DOUBLE_CLICK_MS &&
      Math.hypot(at.x - last.at.x, at.y - last.at.y) <= DOUBLE_CLICK_SLOP
    );
  }

  #forget(): void {
    this.#last = null;
    if (this.#timer !== null) this.#clock.cancel(this.#timer);
    this.#timer = null;
  }
}
