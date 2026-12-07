// SPDX-License-Identifier: GPL-3.0-or-later

// The state of a presentation and its camera: route, pause, roaming, back and
// jumps, with input at any time, also in the middle of a transition. See
// docs/adr/0015-presentation.md.

import {
  hiddenAt,
  MAX_ZOOM,
  maxPreciseZoom,
  OVERVIEW_PADDING,
  stopRegion,
  viewRegion,
  type CameraView,
  type Resolver,
} from "@galatsa/core";
import {
  contributionId,
  defineTransition,
  type AnyTransition,
} from "@galatsa/extension-api";
import {
  BRAKE_DURATION,
  FLIGHT_SPEED,
  FLIGHT_SPEEDS,
  MAX_FLIGHT_DURATION,
  cut,
  fade,
  fly,
  metricDistance,
  TRANSITIONS_EXTENSION_ID,
} from "@galatsa/extension-transitions";
import { describe, expect, it, vi } from "vitest";
import { sameView, sourceFromSnapshot, viewOfRegion } from "./model.ts";
import { BUILD_FADE, type Picture } from "./playback.ts";
import { Presentation, type PresentationOptions } from "./presentation.ts";
import { MIN_STEER_MS } from "./steer.ts";
import {
  element,
  frame,
  inRoot,
  pictureGap,
  rect,
  route,
  seeded,
  stop,
  testClock,
  transition,
  usable,
  viewGap,
  type TestDocument,
} from "./test-support.ts";

const SCREEN = { width: 1280, height: 720 };
const FAR = 2 ** 40;
const FLY = contributionId(TRANSITIONS_EXTENSION_ID, fly.name);
const FADE = contributionId(TRANSITIONS_EXTENSION_ID, fade.name);
const CUT = contributionId(TRANSITIONS_EXTENSION_ID, cut.name);

const failing = defineTransition<null>({
  name: "failing",
  label: "test:failing",
  read: () => null,
  plan: () => {
    throw new Error("cannot plan");
  },
});
const stumbling = defineTransition<null>({
  name: "stumbling",
  label: "test:stumbling",
  read: () => null,
  plan: () => ({
    duration: 1000,
    frame: () => {
      throw new Error("cannot draw");
    },
  }),
});

const TRANSITIONS = new Map<string, AnyTransition>([
  [FLY, fly as AnyTransition],
  [FADE, fade as AnyTransition],
  [CUT, cut as AnyTransition],
  ["test/failing", failing as AnyTransition],
  ["test/stumbling", stumbling as AnyTransition],
]);

/** Seven stops on a main route, a side route that shares two of them, and an empty route. */
function document(): TestDocument {
  return {
    elements: {
      fA: frame(0, 0, 1600, 900, null, { name: "Opening" }),
      fB: frame(3000, 500, 800, 450),
      fC: frame(FAR, 0, 1600, 900),
      fD: frame(100, 100, 160, 90, "fC"),
      box: element({ pos: { x: 50, y: 50, space: null } }),
      chart: element({ parent: "fA", pos: { x: 20, y: 20, space: "fA" } }),
    },
    stops: {
      s0: stop({ kind: "element", element: "fA", padding: 0 }),
      s1: stop(rect(400, 200, 800, 450), { name: "Detail" }),
      s2: stop(
        { kind: "element", element: "fB", padding: 0 },
        { transition: transition(FADE) },
      ),
      s3: stop(rect(100, 100, 160, 90, "fB"), {
        visibility: { chart: { action: "show" } },
        notes: { $y: "text", delta: [{ insert: "Say " }, { insert: "hello" }] },
      }),
      s4: stop(rect(0, 0, 1600, 900, "fC")),
      s5: stop({ kind: "element", element: "fD", padding: 0 }),
      s6: stop(rect(-2000, -1000, 3200, 1800), {
        visibility: { box: { action: "hide" } },
      }),
    },
    routes: {
      main: route(["s0", "s1", "s2", "s3", "s4", "s5", "s6"], "a0"),
      side: route(["s2", "s6", "s0"], "a1"),
      empty: route([], "a2"),
    },
  };
}

/** A flight planned by a presentation of setup(): while it may move, and how much faster than normal. */
interface Flight {
  readonly from: number;
  readonly until: number;
  readonly speedup: number;
}

/** Where the flights planned now are noted: the presentation of setup() being called. */
let noting: { readonly flights: Flight[]; readonly now: () => number } | null = null;

/** The mean speed of the fastest flight that is not held to MAX_FLIGHT_DURATION, metric units per second. */
const FASTEST = FLIGHT_SPEED * FLIGHT_SPEEDS.fast;

// Every flight a presentation plans (a stop's own, the route's default, and
// the next one after a break-off) is noted with how much faster than the
// fastest normal flight it goes, so that the steps of a long flight, which
// flies faster instead of longer, are held to a limit that follows its speed.
const planFlight = fly.plan.bind(fly);
vi.spyOn(fly, "plan").mockImplementation((request) => {
  const motion = planFlight(request);
  if (noting !== null && motion.duration > 0) {
    const length = metricDistance(request.from, request.to, request.viewport.width);
    const speed = length / (motion.duration / 1000);
    const now = noting.now();
    const scale = Math.max(1, request.comfort.durationScale);
    noting.flights.push({
      from: now,
      until: now + motion.duration + 2 * BRAKE_DURATION * scale,
      speedup: Math.max(1, speed / FASTEST),
    });
  }
  return motion;
});

function setup(
  doc: TestDocument = document(),
  options: Partial<PresentationOptions> = {},
) {
  const clock = testClock();
  const source = sourceFromSnapshot(doc);
  const mine = { flights: [] as Flight[], now: clock.now };
  noting = mine;
  const presentation = new Presentation({
    source,
    screen: SCREEN,
    now: clock.now,
    transitions: (id) => TRANSITIONS.get(id),
    ...options,
  });
  // Every call on the presentation notes its flights here, also when the
  // test has more than one presentation.
  const p = new Proxy(presentation, {
    get(target, key) {
      noting = mine;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function"
        ? (...args: unknown[]) => {
            noting = mine;
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          }
        : value;
    },
  });
  /**
   * The most the picture may change in the 5 ms up to now: MAX_STEP, times
   * how much faster than normal the fastest flight that may be moving goes.
   */
  const stepLimit = (): number => {
    const now = clock.now();
    let speedup = 1;
    for (const flight of mine.flights)
      if (flight.from <= now && now <= flight.until)
        speedup = Math.max(speedup, flight.speedup);
    return MAX_STEP * speedup;
  };
  /** The view of a stop at rest, in its own space. */
  const viewOf = (stopId: string, screen = SCREEN): CameraView =>
    viewOfRegion(stopRegion(doc, source.resolver, stopId)!, screen);
  /** Lets time pass in small steps, checking that the picture never jumps. */
  const run = (ms: number, step = 5): Picture => {
    let last = p.picture();
    for (let t = 0; t < ms; t += step) {
      clock.advance(Math.min(step, ms - t));
      const next = p.picture();
      expect(usable(next)).toBe(true);
      const { gap } = pictureGap(source.resolver, last, next, SCREEN.width);
      expect(gap).toBeLessThan(stepLimit());
      last = next;
    }
    return last;
  };
  return { doc, clock, source, p, viewOf, run, stepLimit };
}

/**
 * The most a picture may change in 5 ms at normal speed; a jump changes it by
 * about 1. A flight at its peak moves 0.85 units of the metric of van Wijk
 * and Nuij per second (1.19 when fast), which is at most 0.009 (0.013) of the
 * measure used here per 5 ms; a cross-fade's mix changes by at most 0.011 per
 * 5 ms at its steepest. A flight that would take longer than
 * MAX_FLIGHT_DURATION flies faster instead, and its steps may be as much
 * larger as it is faster (stepLimit in setup).
 */
const MAX_STEP = 0.03;

/** Long enough for any transition to end (the longest flight is 6 s, a fade 0.7 s). */
const LONG = 8000;

function single(picture: Picture): CameraView {
  expect(picture.kind).toBe("view");
  return (picture as Extract<Picture, { kind: "view" }>).view;
}

describe("a route", () => {
  it("starts at the first stop of the first route, fitted to the screen", () => {
    const { p, doc } = setup();
    expect(p.state.route).toBe("main");
    expect(p.state.routes.map((r) => r.id)).toEqual(["main", "side", "empty"]);
    expect(p.state.steps.map((s) => s.stop)).toEqual(Object.keys(doc.stops));
    expect(p.state.position).toBe(0);
    expect(p.state.phase).toBe("stop");
    expect(p.moving).toBe(false);
    // The frame is 1600 by 900 and the screen 1280 by 720: it fills the screen.
    expect(single(p.picture())).toEqual({ space: null, cx: 800, cy: 450, zoom: 0.8 });
  });

  it("names a stop by its own name, else by its frame's, and reads notes as text", () => {
    const { p } = setup();
    expect(p.state.steps.map((s) => s.name)).toEqual([
      "Opening",
      "Detail",
      "",
      "",
      "",
      "",
      "",
    ]);
    expect(p.state.steps[3]!.notes).toBe("Say hello");
  });

  it("starts at a given step of a given route", () => {
    const { p, viewOf } = setup(document(), { route: "side", step: 1 });
    expect(p.state.route).toBe("side");
    expect(p.state.position).toBe(1);
    expect(single(p.picture())).toEqual(viewOf("s6"));
    // A step that is not there is the nearest one; a route that is not, the first.
    expect(setup(document(), { step: 99 }).p.state.position).toBe(6);
    expect(setup(document(), { route: "gone" }).p.state.route).toBe("main");
  });

  it("goes to the next stop along its transition and arrives exactly", () => {
    const { p, run, viewOf, clock } = setup();
    let changes = 0;
    p.subscribe(() => changes++);
    p.next();
    expect(p.state.phase).toBe("moving");
    expect(p.state.position).toBe(1);
    expect(p.moving).toBe(true);
    expect(changes).toBe(1);
    clock.advance(200);
    // On its way: neither the start nor the goal.
    const under = single(p.picture());
    expect(under.zoom).toBeGreaterThan(0.8);
    expect(under.zoom).toBeLessThan(1.6);
    expect(single(run(LONG))).toEqual(viewOf("s1"));
    expect(p.state.phase).toBe("stop");
    expect(p.moving).toBe(false);
    expect(changes).toBe(2);
  });

  it("goes back, and stays at the ends of the route", () => {
    const { p, run, viewOf } = setup();
    p.previous();
    expect(p.state.phase).toBe("stop");
    expect(p.state.position).toBe(0);
    p.next();
    run(LONG);
    p.previous();
    expect(p.state.position).toBe(0);
    expect(single(run(LONG))).toEqual(viewOf("s0"));
    p.goTo(6);
    run(LONG);
    expect(p.state.position).toBe(6);
    // After the last stop: nothing happens.
    p.next();
    expect(p.state.phase).toBe("stop");
    expect(p.state.position).toBe(6);
    expect(single(p.picture())).toEqual(viewOf("s6"));
  });

  it("counts every press: two quick presses go two stops on", () => {
    const { p, run, viewOf, clock } = setup();
    p.next();
    clock.advance(150);
    p.next();
    expect(p.state.position).toBe(2);
    clock.advance(150);
    p.previous();
    expect(p.state.position).toBe(1);
    expect(single(run(LONG))).toEqual(viewOf("s1"));
    expect(p.state.phase).toBe("stop");
  });

  it("arrives in the stop's own space, however far from the root", () => {
    const { p, run, viewOf } = setup();
    p.goTo(3);
    const at = single(run(LONG));
    expect(at.space).toBe("fB");
    expect(at).toEqual(viewOf("s3"));
    p.goTo(4);
    run(LONG);
    p.next();
    // Between two stops in the far frame the flight is planned in that frame's
    // space, so its numbers stay small.
    for (let i = 0; i < 40; i++) {
      const picture = run(50);
      const view = picture.kind === "view" ? picture.view : picture.to.view;
      expect(view.space).toBe("fC");
      expect(Math.abs(view.cx)).toBeLessThan(2000);
    }
    expect(single(run(LONG))).toEqual(viewOf("s5"));
    expect(viewOf("s5").space).toBe("fC");
    expect(viewOf("s4").space).toBe("fC");
  });

  it("jumps to a stop, and ignores a stop that is not there", () => {
    const { p, run, viewOf } = setup();
    p.goTo(5);
    expect(p.state.position).toBe(5);
    expect(single(run(LONG))).toEqual(viewOf("s5"));
    for (const index of [-1, 7, 2.5, Number.NaN]) p.goTo(index);
    expect(p.state.position).toBe(5);
    expect(p.state.phase).toBe("stop");
  });

  it("cuts where the stop asks for a cut", () => {
    const doc = document();
    doc.stops["s1"]!.transition = transition(CUT);
    const { p, viewOf } = setup(doc);
    p.next();
    expect(p.state.phase).toBe("stop");
    expect(single(p.picture())).toEqual(viewOf("s1"));
  });

  it("flies where the stop names a transition nobody knows", () => {
    const doc = document();
    doc.stops["s1"]!.transition = transition("other.extension/spin");
    const { p, run, viewOf } = setup(doc);
    p.next();
    expect(p.state.phase).toBe("moving");
    expect(single(run(LONG))).toEqual(viewOf("s1"));
  });

  it("shows the goal when a transition cannot plan or cannot draw", () => {
    for (const type of ["test/failing", "test/stumbling"]) {
      const doc = document();
      doc.stops["s1"]!.transition = transition(type);
      const { p, viewOf, clock } = setup(doc);
      p.next();
      clock.advance(10);
      const picture = p.picture();
      expect(usable(picture)).toBe(true);
      clock.advance(2000);
      expect(single(p.picture())).toEqual(viewOf("s1"));
      expect(p.state.phase).toBe("stop");
    }
  });
});

describe("what a stop shows and hides", () => {
  it("applies the changes on arrival, counted from the start of the route", () => {
    const { p, run, doc } = setup();
    const at = (index: number) => [...hiddenAt(doc, "main", index)].sort();
    // The chart enters at the fourth stop: hidden until then.
    expect(hiddenOf(p.picture())).toEqual(at(0));
    expect(at(0)).toEqual(["chart"]);
    p.goTo(3);
    // During the flight what the last stop showed stays.
    for (let i = 0; i < 10; i++) {
      const picture = run(20);
      if (p.state.phase === "moving" && picture.kind === "view")
        expect(hiddenOf(picture)).toEqual(["chart"]);
    }
    run(LONG);
    expect(hiddenOf(p.picture())).toEqual([]);
    p.goTo(6);
    run(LONG);
    expect(hiddenOf(p.picture())).toEqual(["box"]);
    // A jump back computes the state from the start.
    p.goTo(1);
    run(LONG);
    expect(hiddenOf(p.picture())).toEqual(["chart"]);
  });

  it("fades into what the goal shows in a cross-fade", () => {
    const doc = document();
    doc.stops["s3"]!.transition = transition(FADE);
    const { p, run, clock } = setup(doc);
    p.goTo(2);
    run(LONG);
    p.next();
    clock.advance(300);
    const picture = p.picture();
    expect(picture.kind).toBe("blend");
    if (picture.kind !== "blend") return;
    expect([...picture.from.hidden]).toEqual(["chart"]);
    expect([...picture.to.hidden]).toEqual([]);
    run(LONG);
    expect(hiddenOf(p.picture())).toEqual([]);
  });

  it("keeps the last stop's state while roaming", () => {
    const { p, run } = setup();
    p.goTo(6);
    run(LONG);
    p.pan(300, 0);
    run(1000);
    expect(hiddenOf(p.picture())).toEqual(["box"]);
  });
});

function hiddenOf(picture: Picture): string[] {
  expect(picture.kind).toBe("view");
  return picture.kind === "view" ? [...picture.hidden].sort() : [];
}

describe("free roaming", () => {
  it("pauses the route; back returns to the stop, exactly", () => {
    const { p, run, viewOf } = setup();
    p.next();
    run(LONG);
    p.pan(100, -40);
    expect(p.state.phase).toBe("roaming");
    expect(p.state.position).toBe(1);
    const moved = single(p.picture());
    const home = viewOf("s1");
    expect(moved.cx).toBeCloseTo(home.cx - 100 / home.zoom, 9);
    expect(moved.cy).toBeCloseTo(home.cy + 40 / home.zoom, 9);
    p.back();
    expect(p.state.phase).toBe("moving");
    expect(single(run(LONG))).toEqual(home);
    expect(p.state.phase).toBe("stop");
    expect(p.state.position).toBe(1);
    // At the stop, back does nothing.
    p.back();
    expect(p.state.phase).toBe("stop");
  });

  it("goes on from where the route was left: next is the stop after the last one shown", () => {
    const { p, run, viewOf } = setup();
    p.next();
    run(LONG);
    p.zoomAt({ x: 200, y: 100 }, 3);
    p.pan(-500, 80);
    p.next();
    expect(p.state.position).toBe(2);
    expect(single(run(LONG))).toEqual(viewOf("s2"));
    // "Previous" while roaming returns to the stop shown last.
    p.pan(10, 10);
    p.previous();
    expect(p.state.position).toBe(2);
    expect(single(run(LONG))).toEqual(viewOf("s2"));
    // After the route's last stop, "next" while roaming returns to it.
    p.goTo(6);
    run(LONG);
    p.pan(50, 0);
    p.next();
    expect(p.state.position).toBe(6);
    expect(single(run(LONG))).toEqual(viewOf("s6"));
  });

  it("keeps the point under the pointer when zooming", () => {
    const { p, source } = setup();
    const before = inRoot(source.resolver, single(p.picture()));
    const at = { x: 1000, y: 200 };
    const world = {
      x: before.cx + (at.x - SCREEN.width / 2) / before.zoom,
      y: before.cy + (at.y - SCREEN.height / 2) / before.zoom,
    };
    p.zoomAt(at, 4);
    const after = inRoot(source.resolver, single(p.picture()));
    expect(after.zoom).toBeCloseTo(before.zoom * 4, 12);
    expect((world.x - after.cx) * after.zoom + SCREEN.width / 2).toBeCloseTo(at.x, 6);
    expect((world.y - after.cy) * after.zoom + SCREEN.height / 2).toBeCloseTo(at.y, 6);
    // Two fingers: the point between them follows them.
    p.pinch(at, { x: 900, y: 300 }, 0.5);
    const pinched = inRoot(source.resolver, single(p.picture()));
    expect((world.x - pinched.cx) * pinched.zoom + SCREEN.width / 2).toBeCloseTo(900, 6);
    expect((world.y - pinched.cy) * pinched.zoom + SCREEN.height / 2).toBeCloseTo(300, 6);
  });

  it("takes over in the middle of a flight: the camera follows at once and comes to rest", () => {
    const { p, run, clock, source, viewOf } = setup();
    p.goTo(1);
    run(LONG);
    p.previous();
    clock.advance(400);
    expect(p.state.phase).toBe("moving");
    expect(p.state.position).toBe(0);
    const before = inRoot(source.resolver, single(p.picture()));
    p.pan(120, 0);
    expect(p.state.phase).toBe("roaming");
    // The route is paused at the stop shown last, not the one it was heading to.
    expect(p.state.position).toBe(1);
    // The picture moved by what the presenter moved it, and by nothing else.
    const after = inRoot(source.resolver, single(p.picture()));
    expect(after.zoom).toBeCloseTo(before.zoom, 12);
    expect((before.cx - after.cx) * after.zoom).toBeCloseTo(120, 6);
    expect(after.cy).toBeCloseTo(before.cy, 9);
    // It slows down along its path and stops, without a jump.
    run(BRAKE_DURATION + 50);
    expect(p.moving).toBe(false);
    const rest = single(p.picture());
    clock.advance(500);
    expect(single(p.picture())).toEqual(rest);
    // More roaming goes on from there.
    p.zoomAt({ x: 640, y: 360 }, 2);
    expect(single(p.picture()).zoom).toBeCloseTo(rest.zoom * 2, 12);
    // "Next" goes on with the stop after the last one shown.
    p.next();
    expect(p.state.position).toBe(2);
    expect(single(run(LONG))).toEqual(viewOf("s2"));
  });

  it("takes over while the camera is still slowing down, and goes back from there", () => {
    const { p, run, clock, viewOf } = setup();
    p.next();
    clock.advance(400);
    p.pan(30, 30);
    clock.advance(100);
    p.zoomAt({ x: 100, y: 100 }, 1.5);
    clock.advance(100);
    p.pan(-10, 0);
    // Still slowing down; "back" continues from what is on screen.
    expect(p.moving).toBe(true);
    p.back();
    expect(p.state.phase).toBe("moving");
    expect(p.state.position).toBe(0);
    expect(single(run(LONG))).toEqual(viewOf("s0"));
  });

  it("takes over in the middle of a cross-fade", () => {
    const { p, run, clock } = setup();
    p.next();
    run(LONG);
    p.next();
    clock.advance(250);
    expect(p.picture().kind).toBe("blend");
    p.pan(60, 0);
    expect(p.state.phase).toBe("roaming");
    expect(p.state.position).toBe(1);
    // The fade settles on one of its two views; nothing else is shown.
    run(2000);
    expect(p.moving).toBe(false);
    expect(p.picture().kind).toBe("view");
  });

  it("anchors in the frame it is over, so the whole zoom range is there far from the root", () => {
    const { p, run } = setup();
    p.goTo(5);
    run(LONG);
    const start = single(p.picture());
    // At the root, this far out, the precision budget stops the zoom at 64.
    expect(maxPreciseZoom(FAR, 0)).toBe(64);
    for (let i = 0; i < 20; i++) p.zoomAt({ x: 640, y: 360 }, 4);
    const deep = single(p.picture());
    expect(deep.space).toBe("fD");
    expect(start.zoom).toBe(8);
    expect(deep.zoom).toBe(MAX_ZOOM);
    // Zoomed out it stays anchored where its centre is; moved away, it leaves the frames.
    for (let i = 0; i < 16; i++) p.zoomAt({ x: 640, y: 360 }, 0.25);
    expect(single(p.picture()).space).toBe("fD");
    p.pan(-5000, 0);
    expect(single(p.picture()).space).toBe(null);
    expect(single(p.picture()).zoom).toBe(1);
  });

  it("is all there is when the document has no stops", () => {
    const doc = document();
    doc.routes = {};
    const view = { space: null, cx: 5, cy: 6, zoom: 2 };
    const { p } = setup(doc, { view });
    expect(p.state.route).toBe(null);
    expect(p.state.position).toBe(-1);
    expect(p.state.phase).toBe("roaming");
    expect(single(p.picture())).toEqual(view);
    p.next();
    p.previous();
    p.back();
    p.goTo(0);
    expect(single(p.picture())).toEqual(view);
    p.pan(20, 0);
    expect(single(p.picture()).cx).toBe(-5);
  });
});

describe("routes", () => {
  it("goes on from the same stop in another route that visits it", () => {
    const { p, run, viewOf, doc } = setup();
    p.goTo(2);
    run(LONG);
    p.setRoute("side");
    expect(p.state.route).toBe("side");
    expect(p.state.steps.map((s) => s.stop)).toEqual(["s2", "s6", "s0"]);
    // The camera stays; the new route's own state takes over.
    expect(p.state.position).toBe(0);
    expect(p.state.phase).toBe("stop");
    expect(single(p.picture())).toEqual(viewOf("s2"));
    expect(hiddenOf(p.picture())).toEqual([...hiddenAt(doc, "side", 0)]);
    p.next();
    expect(single(run(LONG))).toEqual(viewOf("s6"));
  });

  it("starts another route from its first stop when it does not visit the stop shown", () => {
    const { p, run, viewOf } = setup();
    p.goTo(4);
    run(LONG);
    p.setRoute("side");
    expect(p.state.phase).toBe("moving");
    expect(p.state.position).toBe(0);
    expect(single(run(LONG))).toEqual(viewOf("s2"));
    // A route that is not there, or the one being played: nothing happens.
    p.setRoute("gone");
    p.setRoute("side");
    expect(p.state.route).toBe("side");
    expect(p.state.phase).toBe("stop");
  });

  it("switches in the middle of a transition and while roaming", () => {
    const { p, run, viewOf, clock } = setup();
    p.goTo(2);
    run(LONG);
    p.next();
    clock.advance(300);
    p.setRoute("side");
    // Back to the stop shown last, which the new route visits.
    expect(p.state.position).toBe(0);
    expect(single(run(LONG))).toEqual(viewOf("s2"));
    p.pan(40, 0);
    p.setRoute("main");
    expect(p.state.phase).toBe("roaming");
    expect(p.state.position).toBe(2);
    p.next();
    expect(single(run(LONG))).toEqual(viewOf("s3"));
  });

  it("leaves the camera to the presenter in a route without stops", () => {
    const { p, run, clock } = setup();
    p.next();
    clock.advance(300);
    p.setRoute("empty");
    expect(p.state.phase).toBe("roaming");
    expect(p.state.position).toBe(-1);
    expect(p.state.steps).toEqual([]);
    run(1000);
    expect(p.moving).toBe(false);
    p.next();
    expect(p.state.phase).toBe("roaming");
    p.setRoute("main");
    expect(p.state.phase).toBe("moving");
    expect(p.state.position).toBe(0);
  });
});

describe("comfort", () => {
  it("cross-fades instead of flying with reduced motion", () => {
    const { p, run, clock, viewOf } = setup();
    expect(p.state.reducedMotion).toBe(false);
    p.setReducedMotion(true);
    expect(p.state.reducedMotion).toBe(true);
    expect(p.state.motionChoice).toBe(true);
    p.next();
    clock.advance(200);
    const picture = p.picture();
    expect(picture.kind).toBe("blend");
    if (picture.kind !== "blend") return;
    expect(picture.from.view).toEqual(viewOf("s0"));
    expect(picture.to.view).toEqual(viewOf("s1"));
    expect(single(run(LONG))).toEqual(viewOf("s1"));
  });

  it("follows the system's setting until the presenter chooses", () => {
    const { p } = setup(document(), { systemReducedMotion: true });
    expect(p.state.reducedMotion).toBe(true);
    expect(p.state.motionChoice).toBe(null);
    p.setReducedMotion(false);
    expect(p.state.reducedMotion).toBe(false);
    p.setReducedMotion(null);
    expect(p.state.reducedMotion).toBe(true);
    p.setSystemReducedMotion(false);
    expect(p.state.reducedMotion).toBe(false);
  });

  it("knows when reduced motion is the system's doing, for the player to say so", () => {
    // At the start, and when the system switches it on during the presentation.
    const { p } = setup();
    expect(p.reducedBySystem).toBe(false);
    p.setSystemReducedMotion(true);
    expect(p.reducedBySystem).toBe(true);
    // The presenter's own choice is not the system's doing, either way.
    p.setReducedMotion(true);
    expect(p.reducedBySystem).toBe(false);
    p.setReducedMotion(false);
    expect(p.reducedBySystem).toBe(false);
    p.setReducedMotion(null);
    expect(p.reducedBySystem).toBe(true);
    p.setSystemReducedMotion(false);
    expect(p.reducedBySystem).toBe(false);
    expect(setup(document(), { systemReducedMotion: true }).p.reducedBySystem).toBe(true);
    // The user chose: reduced motion always, or never. Then nothing is said.
    for (const motion of ["reduce", "allow"] as const)
      for (const systemReducedMotion of [false, true]) {
        const { p: chosen } = setup(document(), {
          systemReducedMotion,
          preferences: { motion, durationScale: 1 },
        });
        expect(chosen.state.reducedMotion).toBe(motion === "reduce");
        expect(chosen.reducedBySystem).toBe(false);
      }
  });

  it("stops a flight where it is when reduced motion is switched on, and fades to the goal", () => {
    const { p, run, clock, viewOf, source } = setup();
    p.next();
    clock.advance(400);
    const onScreen = single(p.picture());
    p.setReducedMotion(true);
    expect(p.state.phase).toBe("moving");
    // From now on only the view that was on screen and the goal are shown.
    const goal = inRoot(source.resolver, viewOf("s1"));
    for (let t = 0; t < 1500; t += 5) {
      const picture = run(5);
      const views =
        picture.kind === "view" ? [picture.view] : [picture.from.view, picture.to.view];
      for (const view of views) {
        const here = inRoot(source.resolver, view);
        const still = viewGap(source.resolver, here, onScreen, SCREEN.width) < 1e-9;
        const there = viewGap(source.resolver, here, goal, SCREEN.width) < 1e-9;
        expect(still || there).toBe(true);
      }
    }
    expect(single(p.picture())).toEqual(viewOf("s1"));
    expect(p.state.phase).toBe("stop");
  });

  it("flies on when reduced motion is switched off in the middle of a cross-fade", () => {
    const { p, run, clock, viewOf } = setup();
    p.setReducedMotion(true);
    p.next();
    clock.advance(300);
    p.setReducedMotion(false);
    expect(single(run(LONG))).toEqual(viewOf("s1"));
  });
});

/** The test document with a long flight (3.6 s) from the first stop to the second. */
function far(): TestDocument {
  const doc = document();
  doc.stops["s1"]!.view = rect(4000, 0, 1600, 900);
  return doc;
}

/** Milliseconds until the camera has arrived, checking every 5 ms that nothing jumps; calls `each` before each step. */
function arrival(
  { p, clock, source, stepLimit }: ReturnType<typeof setup>,
  each: (elapsed: number) => void = () => {},
): number {
  let last = p.picture();
  for (let elapsed = 0; elapsed < LONG; elapsed += 5) {
    each(elapsed);
    if (p.state.phase !== "moving") return elapsed;
    clock.advance(5);
    const next = p.picture();
    expect(usable(next)).toBe(true);
    const { gap } = pictureGap(source.resolver, last, next, SCREEN.width);
    expect(gap).toBeLessThan(stepLimit());
    last = next;
  }
  return Infinity;
}

describe("the surroundings", () => {
  it("flies on undisturbed when the document changes every 200 ms without moving the goal", () => {
    const plain = setup(far());
    plain.p.next();
    const alone = arrival(plain);
    expect(alone).toBeGreaterThan(3000);
    const busy = setup(far());
    busy.p.next();
    const pictures: Picture[] = [];
    const taken = arrival(busy, (elapsed) => {
      if (elapsed % 200 === 0 && elapsed > 0) busy.p.documentChanged();
      pictures.push(busy.p.picture());
    });
    // The same flight, frame by frame, arriving when it would have.
    expect(taken).toBe(alone);
    expect(single(busy.p.picture())).toEqual(busy.viewOf("s1"));
    const again = setup(far());
    again.p.next();
    for (const picture of pictures) {
      expect(picture).toEqual(again.p.picture());
      again.clock.advance(5);
    }
  });

  it("steers onto a goal the document moves a little every 200 ms, and arrives in about the flight's own time", () => {
    const plain = setup(far());
    plain.p.next();
    const alone = arrival(plain);
    const busy = setup(far());
    busy.p.next();
    let x = 4000;
    const taken = arrival(busy, (elapsed) => {
      if (elapsed % 200 !== 0 || elapsed === 0) return;
      x += 8;
      busy.doc.stops["s1"]!.view = rect(x, 0, 1600, 900);
      busy.p.documentChanged();
    });
    expect(taken).toBeLessThanOrEqual(alone + MIN_STEER_MS + 5);
    expect(busy.p.state.phase).toBe("stop");
    expect(single(busy.p.picture())).toEqual(busy.viewOf("s1"));
  });

  it("takes over what the goal hides without touching the flight", () => {
    const plain = setup(far());
    plain.p.next();
    const alone = arrival(plain);
    const busy = setup(far());
    busy.p.next();
    const before = hiddenOf(busy.p.picture());
    const taken = arrival(busy, (elapsed) => {
      if (elapsed !== 300) return;
      busy.doc.stops["s1"]!.visibility = { box: { action: "hide" } };
      busy.p.documentChanged();
      // Not before arrival.
      expect(hiddenOf(busy.p.picture())).toEqual(before);
    });
    expect(taken).toBe(alone);
    expect(hiddenOf(busy.p.picture())).toEqual([...hiddenAt(busy.doc, "main", 1)].sort());
    expect(hiddenOf(busy.p.picture())).toContain("box");
  });

  it("goes on undisturbed when the stop it is on its way to is chosen again", () => {
    const plain = setup(far());
    plain.p.goTo(6);
    const pictures: Picture[] = [];
    const alone = arrival(plain, () => pictures.push(plain.p.picture()));
    const again = setup(far());
    again.p.goTo(6);
    const taken = arrival(again, (elapsed) => {
      if (elapsed % 100 === 0) again.p.goTo(6);
      if (elapsed === 500) again.p.goTo(again.p.state.steps.length - 1);
      expect(again.p.picture()).toEqual(pictures[elapsed / 5]);
    });
    expect(taken).toBe(alone);
  });

  it("flies into a stop at the speed the stop asks for", () => {
    const times: Record<string, number> = {};
    for (const speed of ["calm", "normal", "fast"]) {
      const doc = far();
      doc.stops["s1"]!.transition = { type: FLY, options: { speed } };
      const t = setup(doc);
      t.p.next();
      times[speed] = arrival(t);
      expect(single(t.p.picture())).toEqual(t.viewOf("s1"));
    }
    const plain = setup(far());
    plain.p.next();
    // No transition named: the route's default, at normal speed.
    expect(arrival(plain)).toBe(times["normal"]);
    expect(times["calm"]! / times["normal"]!).toBeCloseTo(1 / 0.7, 1);
    expect(times["fast"]! / times["normal"]!).toBeCloseTo(1 / 1.4, 1);
  });

  it("flies however far apart two stops are; with reduced motion it shows only the two", () => {
    // Two stops a zoom ratio of 2^40 apart, there and back; and the stops of
    // the test document, the farthest of them 2^40 units apart.
    // (Each within the zoom range of one space, 2^-32 to 2^32.)
    const k = 2 ** 20;
    const deep: TestDocument = {
      elements: {},
      stops: {
        z0: stop(rect(-800 * k, -450 * k, 1600 * k, 900 * k)),
        z1: stop(rect(100, 100, 1600 / k, 900 / k)),
      },
      routes: { main: route(["z0", "z1", "z0"]) },
    };
    /** Goes from step `from` to the next, and returns every picture on the way. */
    const go = (
      doc: TestDocument,
      from: number,
      options: Partial<PresentationOptions> = {},
      presenterReduced = false,
    ) => {
      const t = setup(doc, { step: from, ...options });
      const steps = t.p.state.steps;
      const start = t.p.picture();
      // The presenter's toggle (M), before the move.
      if (presenterReduced) t.p.setReducedMotion(true);
      t.p.next();
      const pictures: Picture[] = [];
      let limit = 0;
      let taken = 0;
      let last = start;
      while (t.p.state.phase === "moving" && taken < LONG) {
        t.clock.advance(5);
        taken += 5;
        const next = t.p.picture();
        pictures.push(next);
        limit = Math.max(limit, t.stepLimit());
        // A flight this far is faster than the normal peak speed (it is held
        // to the longest time a flight takes), but it never jumps.
        expect(pictureGap(t.source.resolver, last, next, SCREEN.width).gap).toBeLessThan(
          t.stepLimit(),
        );
        last = next;
      }
      const goal = t.viewOf(steps[from + 1]!.stop);
      expect(single(t.p.picture())).toEqual(goal);
      return { pictures, taken, start: single(start), goal, limit };
    };
    const flights = [go(deep, 0), go(deep, 1), go(document(), 2), go(document(), 3)];
    for (const flight of flights) {
      expect(flight.pictures.every((picture) => picture.kind === "view")).toBe(true);
      expect(flight.taken).toBeGreaterThan(1000);
      expect(flight.taken).toBeLessThanOrEqual(MAX_FLIGHT_DURATION + 5);
    }
    const [zoomIn, , near, far] = flights;
    expect(zoomIn!.goal.zoom / zoomIn!.start.zoom).toBeCloseTo(2 ** 40, -3);
    // The limit on a step follows the flight's speed: the normal one for a
    // flight within the longest time, larger for one that flies faster.
    expect(near!.limit).toBe(MAX_STEP);
    expect(far!.limit).toBeGreaterThan(3 * MAX_STEP);
    expect(zoomIn!.limit).toBeGreaterThan(3 * MAX_STEP);
    // Reduced motion, from the system or the presenter: no picture in
    // between, only a cross-fade of the two.
    for (const step of [0, 1]) {
      for (const reduced of [
        go(deep, step, { systemReducedMotion: true }),
        go(deep, step, {}, true),
      ]) {
        for (const picture of reduced.pictures) {
          const shots = picture.kind === "view" ? [picture] : [picture.from, picture.to];
          for (const shot of shots)
            expect([reduced.start, reduced.goal]).toContainEqual(shot.view);
        }
        expect(reduced.pictures.some((picture) => picture.kind === "blend")).toBe(true);
      }
    }
  });

  it("steers onto the new fit when the screen changes size in the middle of a flight", () => {
    const plain = setup(far());
    plain.p.next();
    const alone = arrival(plain);
    const busy = setup(far());
    busy.p.next();
    // The window is dragged larger, a few pixels every frame, for a second.
    let screen = SCREEN;
    const taken = arrival(busy, (elapsed) => {
      if (elapsed < 200 || elapsed > 1200 || elapsed % 15 !== 0) return;
      screen = { width: screen.width + 4, height: screen.height + 2 };
      busy.p.resize(screen);
    });
    expect(taken).toBeLessThanOrEqual(alone + MIN_STEER_MS + 5);
    expect(single(busy.p.picture())).toEqual(busy.viewOf("s1", screen));
    // Going to full screen in the last moments of a flight is steered too.
    const late = setup(far());
    late.p.next();
    const big = { width: 1920, height: 1080 };
    const lateTaken = arrival(late, (elapsed) => {
      if (elapsed === alone - 20) late.p.resize(big);
    });
    expect(lateTaken).toBeLessThanOrEqual(alone - 20 + MIN_STEER_MS + 5);
    expect(single(late.p.picture())).toEqual(late.viewOf("s1", big));
  });

  it("fits the stop again when the screen changes size", () => {
    const { p, run, viewOf, clock } = setup();
    const tall = { width: 600, height: 1200 };
    p.resize(tall);
    expect(single(p.picture())).toEqual(viewOf("s0", tall));
    expect(single(p.picture()).zoom).toBe(600 / 1600);
    // In the middle of a transition it goes on to the stop as it now fits.
    p.next();
    clock.advance(300);
    p.resize(SCREEN);
    expect(p.state.phase).toBe("moving");
    expect(single(run(LONG))).toEqual(viewOf("s1"));
    // While roaming the camera stays.
    p.pan(10, 0);
    const roaming = single(p.picture());
    p.resize(tall);
    expect(single(p.picture())).toEqual(roaming);
  });

  it("stays at the same visit when the route changes under it", () => {
    const { p, run, viewOf, doc } = setup();
    p.goTo(3);
    run(LONG);
    // The first stop is taken out of the route.
    delete doc.routes["main"]!.entries["e0"];
    p.documentChanged();
    expect(p.state.steps.map((s) => s.stop)).toEqual([
      "s1",
      "s2",
      "s3",
      "s4",
      "s5",
      "s6",
    ]);
    expect(p.state.position).toBe(2);
    expect(p.state.phase).toBe("stop");
    expect(single(p.picture())).toEqual(viewOf("s3"));
    // The stop is changed: the camera shows it as it is now.
    doc.stops["s3"]!.view = rect(0, 0, 320, 180, "fB");
    p.documentChanged();
    expect(single(p.picture())).toEqual(viewOf("s3"));
    expect(single(p.picture()).zoom).toBe(4);
    // The visit itself is taken out: the presentation stays at that place.
    delete doc.routes["main"]!.entries["e3"];
    p.documentChanged();
    expect(p.state.position).toBe(2);
    expect(p.state.steps[2]!.stop).toBe("s4");
    expect(single(p.picture())).toEqual(viewOf("s4"));
  });

  it("goes to the first route when the one being played is gone, and roams when none is left", () => {
    const { p, run, viewOf, doc } = setup(document(), { route: "side" });
    p.next();
    run(LONG);
    delete doc.routes["side"];
    p.documentChanged();
    expect(p.state.route).toBe("main");
    expect(p.state.phase).toBe("stop");
    expect(single(p.picture())).toEqual(viewOf(p.state.steps[p.state.position]!.stop));
    doc.routes = {};
    p.documentChanged();
    expect(p.state.route).toBe(null);
    expect(p.state.phase).toBe("roaming");
    expect(p.state.position).toBe(-1);
  });

  it("re-reads in the middle of a transition", () => {
    const { p, run, viewOf, doc, clock } = setup();
    p.next();
    clock.advance(300);
    doc.stops["s1"]!.view = rect(500, 300, 400, 225);
    p.documentChanged();
    expect(p.state.phase).toBe("moving");
    expect(single(run(LONG))).toEqual(viewOf("s1"));
    expect(single(p.picture()).zoom).toBe(3.2);
  });
});

/**
 * The document of document() with builds: the opening shows one element by
 * itself, the detail three (in the order of their keys, not of their ids),
 * and the frame deep inside the far one shows one.
 */
function withBuilds(): TestDocument {
  const doc = document();
  Object.assign(doc.elements, {
    intro: element({ parent: "fA", pos: { x: 100, y: 100, space: "fA" } }),
    b1: element({ pos: { x: 500, y: 300, space: null } }),
    b2: element({ pos: { x: 600, y: 300, space: null } }),
    b3: element({ pos: { x: 700, y: 300, space: null } }),
    d1: element({ parent: "fD", pos: { x: 10, y: 10, space: "fD" } }),
  });
  doc.stops["s0"]!.builds = { intro: { order: "a0" } };
  doc.stops["s1"]!.builds = {
    b3: { order: "a2" },
    b1: { order: "a0" },
    b2: { order: "a1" },
  };
  doc.stops["s5"]!.builds = { d1: { order: "a0" } };
  return doc;
}

/** Long enough for an element to fade in. */
const FADED = BUILD_FADE + 50;

describe("elements shown one at a time", () => {
  it("starts a stop with none shown, and fades them in one for each press before the route goes on", () => {
    const { p, run, clock, viewOf } = setup(withBuilds());
    expect(p.state.steps.map((s) => s.builds)).toEqual([
      ["intro"],
      ["b1", "b2", "b3"],
      [],
      [],
      [],
      ["d1"],
      [],
    ]);
    expect(p.state.built).toBe(0);
    expect(hiddenOf(p.picture())).toEqual(["b1", "b2", "b3", "chart", "d1", "intro"]);
    let changes = 0;
    p.subscribe(() => changes++);
    p.next();
    // Still at the stop: the element fades in, the camera stays.
    expect(p.state.phase).toBe("stop");
    expect(p.state.position).toBe(0);
    expect(p.state.built).toBe(1);
    expect(changes).toBe(1);
    expect(p.moving).toBe(true);
    expect(hiddenOf(p.picture())).toContain("intro");
    clock.advance(BUILD_FADE / 2);
    const half = p.picture();
    expect(half.kind).toBe("blend");
    if (half.kind !== "blend") return;
    expect(half.mix).toBeCloseTo(0.5);
    expect(half.from.view).toEqual(viewOf("s0"));
    expect(half.to.view).toEqual(viewOf("s0"));
    expect([...half.from.hidden]).toContain("intro");
    expect([...half.to.hidden]).not.toContain("intro");
    expect(single(run(FADED))).toEqual(viewOf("s0"));
    expect(p.moving).toBe(false);
    expect(hiddenOf(p.picture())).toEqual(["b1", "b2", "b3", "chart", "d1"]);
    // All shown: the route goes on, and the next stop begins with none.
    p.next();
    expect(p.state.phase).toBe("moving");
    expect(p.state.position).toBe(1);
    expect(p.state.built).toBe(0);
    expect(single(run(LONG))).toEqual(viewOf("s1"));
    expect(hiddenOf(p.picture())).toEqual(["b1", "b2", "b3", "chart", "d1"]);
    // In the order of the stop's list.
    for (const [i, left] of [["b2", "b3"], ["b3"], []].entries()) {
      p.next();
      expect(p.state.position).toBe(1);
      expect(p.state.built).toBe(i + 1);
      run(FADED);
      expect(hiddenOf(p.picture())).toEqual([...left, "chart", "d1"]);
    }
    p.next();
    expect(p.state.position).toBe(2);
    expect(p.state.built).toBe(0);
  });

  it("takes one back with previous, and comes to a stop from behind with all of them shown", () => {
    const { p, run, clock, viewOf } = setup(withBuilds(), { step: 1 });
    // Started here: what the stops before it show is shown, its own are not.
    expect(p.state.built).toBe(0);
    expect(hiddenOf(p.picture())).toEqual(["b1", "b2", "b3", "chart", "d1"]);
    p.next();
    run(FADED);
    p.next();
    run(FADED);
    expect(hiddenOf(p.picture())).toEqual(["b3", "chart", "d1"]);
    p.previous();
    expect(p.state.position).toBe(1);
    expect(p.state.built).toBe(1);
    clock.advance(BUILD_FADE / 3);
    const fading = p.picture();
    expect(fading.kind).toBe("blend");
    if (fading.kind !== "blend") return;
    // It fades out: from the picture with it to the one without.
    expect([...fading.from.hidden]).not.toContain("b2");
    expect([...fading.to.hidden]).toContain("b2");
    run(FADED);
    expect(hiddenOf(p.picture())).toEqual(["b2", "b3", "chart", "d1"]);
    p.previous();
    run(FADED);
    expect(p.state.built).toBe(0);
    // None left to take back: the stop before, as the route left it.
    p.previous();
    expect(p.state.phase).toBe("moving");
    expect(p.state.position).toBe(0);
    expect(p.state.built).toBe(1);
    expect(single(run(LONG))).toEqual(viewOf("s0"));
    expect(hiddenOf(p.picture())).toEqual(["b1", "b2", "b3", "chart", "d1"]);
    p.previous();
    run(FADED);
    expect(p.state.built).toBe(0);
    expect(hiddenOf(p.picture())).toContain("intro");
    // At the very start nothing happens.
    p.previous();
    expect(p.state.position).toBe(0);
    expect(p.state.built).toBe(0);
    expect(p.moving).toBe(false);
  });

  it("shows all of them after a jump: the same picture as walking there", () => {
    const walked = setup(withBuilds());
    for (let presses = 0; presses < 40; presses++) {
      const { position, built, steps } = walked.p.state;
      if (position === 5 && built === steps[5]!.builds.length) break;
      walked.p.next();
      walked.run(LONG);
    }
    const jumped = setup(withBuilds());
    jumped.p.goTo(5);
    expect(jumped.p.state.position).toBe(5);
    expect(jumped.p.state.built).toBe(1);
    jumped.run(LONG);
    expect(jumped.p.picture()).toEqual(walked.p.picture());
    expect(hiddenOf(jumped.p.picture())).toEqual([]);
    // Back over stops with builds: what comes after the stop is hidden again.
    jumped.p.goTo(1);
    jumped.run(LONG);
    expect(jumped.p.state.built).toBe(3);
    expect(hiddenOf(jumped.p.picture())).toEqual(["chart", "d1"]);
    // A jump to the stop shown shows what is left of it.
    jumped.p.previous();
    jumped.p.previous();
    jumped.run(LONG);
    expect(jumped.p.state.built).toBe(1);
    jumped.p.goTo(1);
    expect(jumped.p.state.phase).toBe("stop");
    expect(jumped.p.state.built).toBe(3);
    jumped.run(LONG);
    expect(hiddenOf(jumped.p.picture())).toEqual(["chart", "d1"]);
    jumped.p.goTo(1);
    expect(jumped.p.moving).toBe(false);
  });

  it("counts every press: a press on the way to a stop fades its first element in when the camera is there, and leaves the flight alone", () => {
    const one = setup(withBuilds());
    const two = setup(withBuilds());
    for (const { p, run } of [one, two]) {
      p.next();
      run(FADED);
      p.next();
    }
    two.clock.advance(100);
    one.clock.advance(100);
    const before = two.p.picture();
    two.p.next();
    expect(two.p.picture()).toEqual(before);
    expect(two.p.state.phase).toBe("moving");
    expect(two.p.state.position).toBe(1);
    expect(two.p.state.built).toBe(1);
    // The same flight as without the press, frame by frame.
    while (one.p.moving) {
      one.clock.advance(20);
      two.clock.advance(20);
      const a = one.p.picture();
      const b = two.p.picture();
      if (one.p.state.phase !== "moving") break;
      expect(single(b)).toEqual(single(a));
      expect(hiddenOf(b)).toEqual(hiddenOf(a));
    }
    // There, with none shown, and then the element fades in as at the stop.
    expect(two.p.state.phase).toBe("stop");
    expect(two.p.moving).toBe(true);
    expect(hiddenOf(one.p.picture())).toEqual(["b1", "b2", "b3", "chart", "d1"]);
    two.clock.advance(BUILD_FADE / 2);
    const fading = two.p.picture();
    expect(fading.kind).toBe("blend");
    if (fading.kind !== "blend") return;
    expect([...fading.from.hidden].sort()).toEqual(["b1", "b2", "b3", "chart", "d1"]);
    expect([...fading.to.hidden].sort()).toEqual(["b2", "b3", "chart", "d1"]);
    two.run(FADED);
    expect(two.p.moving).toBe(false);
    expect(hiddenOf(two.p.picture())).toEqual(["b2", "b3", "chart", "d1"]);
    // And a press back on the way takes it away again.
    two.p.next();
    two.run(LONG);
    two.p.goTo(0);
    two.clock.advance(100);
    expect(two.p.state.built).toBe(1);
    two.p.previous();
    expect(two.p.state.position).toBe(0);
    expect(two.p.state.built).toBe(0);
    two.run(LONG);
    expect(hiddenOf(two.p.picture())).toContain("intro");
  });

  it("turns a fade back from where it is, and fades on to what was asked for meanwhile", () => {
    const { p, run, clock, source } = setup(withBuilds(), { step: 1 });
    p.next();
    clock.advance(100);
    const before = p.picture();
    p.previous();
    // The same picture at the moment of the press, and back in the time it took.
    expect(
      pictureGap(source.resolver, before, p.picture(), SCREEN.width).gap,
    ).toBeCloseTo(0, 12);
    clock.advance(50);
    const back = p.picture();
    expect(back.kind).toBe("blend");
    if (back.kind !== "blend") return;
    expect([...back.to.hidden]).toContain("b1");
    expect(back.mix).toBeCloseTo(1 - 50 / BUILD_FADE);
    run(60);
    expect(p.moving).toBe(false);
    expect(hiddenOf(p.picture())).toEqual(["b1", "b2", "b3", "chart", "d1"]);
    // Two presses in quick succession: the second follows the first.
    p.next();
    clock.advance(100);
    const first = p.picture();
    p.next();
    expect(p.state.built).toBe(2);
    expect(p.picture()).toEqual(first);
    run(BUILD_FADE - 100 + 10);
    const second = p.picture();
    expect(second.kind).toBe("blend");
    if (second.kind !== "blend") return;
    expect([...second.from.hidden].sort()).toEqual(["b2", "b3", "chart", "d1"]);
    expect([...second.to.hidden].sort()).toEqual(["b3", "chart", "d1"]);
    run(FADED);
    expect(p.moving).toBe(false);
    expect(hiddenOf(p.picture())).toEqual(["b3", "chart", "d1"]);
  });

  it("goes on to the next stop when the fade has ended, unless the presenter takes the camera", () => {
    const { p, run, clock, viewOf } = setup(withBuilds());
    p.next();
    clock.advance(100);
    const before = p.picture();
    p.next();
    // The press counts at once; the camera leaves when the element is there.
    expect(p.state.phase).toBe("moving");
    expect(p.state.position).toBe(1);
    expect(p.picture()).toEqual(before);
    clock.advance(BUILD_FADE - 100 - 10);
    const still = p.picture();
    expect(still.kind).toBe("blend");
    if (still.kind !== "blend") return;
    expect(still.to.view).toEqual(viewOf("s0"));
    run(100);
    expect(single(p.picture())).not.toEqual(viewOf("s0"));
    expect(single(run(LONG))).toEqual(viewOf("s1"));
    expect(p.state.phase).toBe("stop");
    // Taking the camera while the next stop waits for a fade pauses the route here.
    p.next();
    clock.advance(100);
    p.next();
    expect(p.state.position).toBe(1);
    expect(p.state.built).toBe(2);
    p.goTo(4);
    expect(p.state.position).toBe(4);
    p.pan(40, 0);
    expect(p.state.phase).toBe("roaming");
    expect(p.state.position).toBe(1);
    expect(p.state.built).toBe(2);
    run(LONG);
    expect(p.state.phase).toBe("roaming");
    p.back();
    expect(single(run(LONG))).toEqual(viewOf("s1"));
    expect(hiddenOf(p.picture())).toEqual(["b3", "chart", "d1"]);
  });

  it("shows an element at once with reduced motion", () => {
    const { p } = setup(withBuilds());
    p.setReducedMotion(true);
    p.next();
    expect(p.state.built).toBe(1);
    expect(p.moving).toBe(false);
    expect(hiddenOf(p.picture())).toEqual(["b1", "b2", "b3", "chart", "d1"]);
    p.previous();
    expect(p.moving).toBe(false);
    expect(hiddenOf(p.picture())).toContain("intro");
  });

  it("goes back to the stop to show the next element after roaming", () => {
    const { p, run, viewOf } = setup(withBuilds(), { step: 1 });
    p.next();
    run(FADED);
    p.pan(200, 50);
    run(100);
    p.next();
    expect(p.state.phase).toBe("moving");
    expect(p.state.position).toBe(1);
    expect(p.state.built).toBe(2);
    expect(single(run(LONG))).toEqual(viewOf("s1"));
    expect(hiddenOf(p.picture())).toEqual(["b3", "chart", "d1"]);
    // Previous while roaming goes back to the stop as it was left.
    p.pan(200, 50);
    p.previous();
    run(LONG);
    expect(p.state.built).toBe(2);
    expect(hiddenOf(p.picture())).toEqual(["b3", "chart", "d1"]);
  });

  it("does not play an element that is gone, nor one the route has shown already", () => {
    const doc = withBuilds();
    delete doc.elements["b2"];
    // The opening's element is in the detail's list too: shown there already.
    doc.stops["s1"]!.builds["intro"] = { order: "a00" };
    const { p } = setup(doc);
    expect(p.state.steps[1]!.builds).toEqual(["b1", "b3"]);
    // The side route comes to the opening last, and plays its element there.
    const side = setup(doc, { route: "side" });
    expect(side.p.state.steps.map((s) => s.builds)).toEqual([[], [], ["intro"]]);
    expect(hiddenOf(side.p.picture())).toEqual(["intro"]);
  });

  it("keeps its place among the elements when the document changes", () => {
    const { p, run, doc } = setup(withBuilds(), { step: 1 });
    p.next();
    run(FADED);
    // One more in the list, after the one shown: one is still shown.
    doc.elements["b4"] = element({ pos: { x: 800, y: 300, space: null } });
    doc.stops["s1"]!.builds["b4"] = { order: "a3" };
    p.documentChanged();
    expect(p.state.steps[1]!.builds).toEqual(["b1", "b2", "b3", "b4"]);
    expect(p.state.built).toBe(1);
    expect(hiddenOf(p.picture())).toEqual(["b2", "b3", "b4", "chart", "d1"]);
    p.goTo(1);
    run(FADED);
    expect(p.state.built).toBe(4);
    // With all shown, a new one is shown too; fewer leave no more than there are.
    doc.elements["b5"] = element({ pos: { x: 900, y: 300, space: null } });
    doc.stops["s1"]!.builds["b5"] = { order: "a4" };
    p.documentChanged();
    expect(p.state.built).toBe(5);
    expect(hiddenOf(p.picture())).toEqual(["chart", "d1"]);
    p.previous();
    run(FADED);
    doc.stops["s1"]!.builds = { b1: { order: "a0" } };
    p.documentChanged();
    expect(p.state.built).toBe(1);
    expect(hiddenOf(p.picture())).toEqual(["chart", "d1"]);
  });

  it("goes on fading when the document changes elsewhere or the screen changes size", () => {
    const { p, run, clock, source, viewOf } = setup(withBuilds());
    p.next();
    clock.advance(100);
    const before = p.picture();
    p.documentChanged();
    expect(pictureGap(source.resolver, before, p.picture(), SCREEN.width)).toEqual({
      gap: 0,
      popped: false,
      shift: 0,
    });
    const wide = { width: 1440, height: 810 };
    p.resize(wide);
    const after = p.picture();
    expect(after.kind).toBe("blend");
    if (after.kind !== "blend") return;
    expect(after.mix).toBeCloseTo(100 / BUILD_FADE);
    expect(after.to.view).toEqual(viewOf("s0", wide));
    run(FADED);
    expect(p.moving).toBe(false);
    expect(hiddenOf(p.picture())).not.toContain("intro");
  });

  it("goes on fading through a change elsewhere that changes what is hidden, which shows at once in both pictures", () => {
    const { p, run, clock, doc } = setup(withBuilds());
    p.next();
    clock.advance(100);
    doc.stops["s0"]!.visibility = { box: { action: "hide" } };
    p.documentChanged();
    const during = p.picture();
    expect(during.kind).toBe("blend");
    if (during.kind !== "blend") return;
    expect(during.mix).toBeCloseTo(100 / BUILD_FADE);
    expect(during.from.hidden.has("intro")).toBe(true);
    expect(during.to.hidden.has("intro")).toBe(false);
    expect(during.from.hidden.has("box")).toBe(true);
    expect(during.to.hidden.has("box")).toBe(true);
    // And back, during a second fade asked for meanwhile (the element taken back).
    p.previous();
    clock.advance(50);
    doc.stops["s0"]!.visibility = {};
    p.documentChanged();
    const back = p.picture();
    expect(back.kind).toBe("blend");
    if (back.kind !== "blend") return;
    expect(back.from.hidden.has("box")).toBe(false);
    expect(back.to.hidden.has("box")).toBe(false);
    run(FADED + BUILD_FADE);
    expect(p.moving).toBe(false);
    expect(hiddenOf(p.picture())).toContain("intro");
    expect(hiddenOf(p.picture())).not.toContain("box");
  });

  it("ends a fade at once when the change is of the element that fades", () => {
    const { p, run, clock, doc } = setup(withBuilds());
    // Fading in, and no longer shown by itself: it goes on fading in, to
    // where it is shown with the slide.
    p.next();
    clock.advance(100);
    doc.stops["s0"]!.builds = {};
    p.documentChanged();
    expect(p.picture().kind).toBe("blend");
    run(FADED);
    expect(hiddenOf(p.picture())).not.toContain("intro");
    // Fading out, and no longer shown by itself: shown with the slide, at once.
    doc.stops["s0"]!.builds = { intro: { order: "a0" } };
    p.documentChanged();
    p.previous();
    clock.advance(100);
    expect(p.picture().kind).toBe("blend");
    doc.stops["s0"]!.builds = {};
    p.documentChanged();
    expect(p.moving).toBe(false);
    expect(hiddenOf(p.picture())).not.toContain("intro");
  });

  it("shows all the elements of a stop that another route goes on from", () => {
    const { p, run } = setup(withBuilds(), { route: "side", step: 2 });
    expect(p.state.built).toBe(0);
    expect(hiddenOf(p.picture())).toEqual(["box", "intro"]);
    p.setRoute("main");
    run(LONG);
    expect(p.state.position).toBe(0);
    expect(p.state.built).toBe(1);
    expect(hiddenOf(p.picture())).toEqual(["b1", "b2", "b3", "chart", "d1"]);
  });
});

describe("detours", () => {
  /** The view that shows all the content, as a stop that is an overview does. */
  const overviewOf = (source: { resolver: Resolver }, screen = SCREEN): CameraView =>
    viewOfRegion(
      viewRegion(source.resolver, { kind: "overview", padding: OVERVIEW_PADDING })!,
      screen,
    );

  it("flies out to show all the content, with the route paused at the stop", () => {
    const { p, run, source, viewOf } = setup(withBuilds());
    p.goTo(6);
    run(LONG);
    let changes = 0;
    p.subscribe(() => changes++);
    const before = p.picture();
    p.overview();
    expect(p.picture()).toEqual(before);
    expect(p.state.phase).toBe("roaming");
    expect(p.state.detour).toBe("overview");
    expect(p.state.position).toBe(6);
    expect(changes).toBe(1);
    expect(p.moving).toBe(true);
    expect(single(run(LONG))).toEqual(overviewOf(source));
    expect(p.moving).toBe(false);
    // What the stop hides stays hidden out here.
    expect(hiddenOf(p.picture())).toEqual(["box"]);
    p.back();
    expect(p.state.phase).toBe("moving");
    expect(p.state.detour).toBe(null);
    expect(single(run(LONG))).toEqual(viewOf("s6"));
    expect(p.state.phase).toBe("stop");
  });

  it("goes back to the stop when the overview is asked for again, and out again after the presenter moved the camera", () => {
    const { p, run, source, viewOf } = setup();
    p.overview();
    run(700);
    // Also on the way out.
    p.overview();
    expect(p.state.phase).toBe("moving");
    expect(single(run(LONG))).toEqual(viewOf("s0"));
    p.overview();
    run(LONG);
    p.pan(30, 0);
    expect(p.state.detour).toBe(null);
    expect(p.state.phase).toBe("roaming");
    p.overview();
    expect(p.state.detour).toBe("overview");
    expect(single(run(LONG))).toEqual(overviewOf(source));
    // The route goes on from the stop shown last.
    p.next();
    expect(p.state.position).toBe(1);
    expect(single(run(LONG))).toEqual(viewOf("s1"));
  });

  it("zooms to an element as a stop that follows it would show it", () => {
    const { p, run, source, viewOf } = setup(withBuilds(), { step: 1 });
    const follows = (id: string, padding: number): CameraView =>
      viewOfRegion(
        viewRegion(source.resolver, { kind: "element", element: id, padding })!,
        SCREEN,
      );
    expect(p.zoomTo("fB")).toBe(true);
    expect(p.state.phase).toBe("roaming");
    expect(p.state.detour).toBe("element");
    expect(p.state.position).toBe(1);
    // A frame without a margin, another element with some air.
    expect(single(run(LONG))).toEqual(follows("fB", 0));
    expect(p.zoomTo("box")).toBe(true);
    expect(single(run(LONG))).toEqual(follows("box", 0.1));
    // Deep inside the far frame: in the frame's own space.
    expect(p.zoomTo("d1")).toBe(true);
    const deep = single(run(LONG));
    expect(deep).toEqual(follows("d1", 0.1));
    expect(deep.space).toBe("fD");
    // The stop's own elements are as they were left.
    expect(hiddenOf(p.picture())).toEqual(["b1", "b2", "b3", "chart", "d1"]);
    expect(p.zoomTo("nothing")).toBe(false);
    expect(p.moving).toBe(false);
    p.back();
    expect(single(run(LONG))).toEqual(viewOf("s1"));
    expect(p.state.built).toBe(0);
  });

  it("leaves the route in the middle of a transition without a jump, paused at the stop shown last", () => {
    const { p, run, clock, source, viewOf } = setup();
    p.next();
    clock.advance(300);
    const before = p.picture();
    p.overview();
    expect(p.picture()).toEqual(before);
    expect(p.state.phase).toBe("roaming");
    expect(p.state.position).toBe(0);
    expect(single(run(LONG))).toEqual(overviewOf(source));
    // From the overview on to an element, and back to the stop from there.
    p.zoomTo("fB");
    clock.advance(200);
    p.back();
    expect(single(run(LONG))).toEqual(viewOf("s0"));
  });

  it("goes on from where a broken-off cross-fade came to rest with what that view showed", () => {
    // From a view the presenter moved to, a jump into the slide that
    // cross-fades, broken off near its end by the overview and at once by
    // the way back to the slide shown last: the cross-fade ends at the
    // slide's view, which goes on with what it showed while the camera
    // flies back.
    const { p, clock, run, viewOf } = setup(withBuilds(), { step: 1 });
    p.pan(200, 100);
    run(LONG);
    p.goTo(2);
    let last = p.picture();
    while (!(last.kind === "blend" && last.mix > 0.97)) {
      clock.advance(5);
      last = p.picture();
    }
    p.overview();
    clock.advance(5);
    p.overview();
    expect(p.state.position).toBe(1);
    let ended = false;
    for (let t = 0; t < LONG && !ended; t += 5) {
      clock.advance(5);
      const picture = p.picture();
      if (last.kind === "blend" && picture.kind === "view") {
        ended = true;
        expect(last.to.view).toEqual(viewOf("s2"));
        expect(p.state.phase).toBe("moving");
        expect(hiddenOf(picture)).toEqual([...last.to.hidden].sort());
      }
      last = picture;
    }
    expect(ended).toBe(true);
    // Back at the slide shown last, as it was left.
    expect(single(run(LONG))).toEqual(viewOf("s1"));
    expect(hiddenOf(p.picture())).toEqual(["b1", "b2", "b3", "chart", "d1"]);
  });

  it("is fitted to the screen it arrives on", () => {
    const { p, run, clock, source } = setup();
    const wide = { width: 1440, height: 810 };
    p.overview();
    clock.advance(400);
    p.resize(wide);
    expect(single(run(LONG))).toEqual(overviewOf(source, wide));
    // At rest out there, the camera stays when the screen changes size.
    p.resize(SCREEN);
    expect(single(p.picture())).toEqual(overviewOf(source, wide));
  });

  it("is the camera's when the document has no stops, and nothing on an empty canvas", () => {
    const { p, run, source } = setup({
      elements: { only: element({ pos: { x: 0, y: 0, space: null } }) },
      stops: {},
      routes: {},
    });
    p.overview();
    expect(p.state.detour).toBe("overview");
    expect(single(run(LONG))).toEqual(overviewOf(source));
    // Nowhere to go back to.
    p.overview();
    expect(p.moving).toBe(false);
    const empty = setup({ elements: {}, stops: {}, routes: {} });
    empty.p.overview();
    expect(empty.p.state.detour).toBe(null);
    expect(empty.p.moving).toBe(false);
  });
});

/**
 * Seeds of the test with random input: 60 by default; GALATSA_PLAYER_SEEDS
 * runs more, once, by hand.
 */
describe("links to stops", () => {
  it("go to the stop's step in the route, or to a stop it does not visit as a detour", () => {
    const doc = document();
    doc.stops["lone"] = stop(rect(5000, 5000, 800, 450));
    const { p, run, viewOf } = setup(doc, { route: "side" });
    run(LONG);
    // The route "side" visits s6 second.
    expect(p.goToStop("s6")).toBe(true);
    run(LONG);
    expect(p.state.position).toBe(1);
    expect(single(p.picture())).toEqual(viewOf("s6"));
    // A stop the route does not visit: a detour there, the route paused.
    expect(p.goToStop("lone")).toBe(true);
    run(LONG);
    expect(p.state.phase).toBe("roaming");
    expect(p.state.position).toBe(1);
    expect(single(p.picture())).toEqual(viewOf("lone"));
    p.back();
    run(LONG);
    expect(single(p.picture())).toEqual(viewOf("s6"));
    // No such stop: nothing happens.
    expect(p.goToStop("nowhere")).toBe(false);
  });
});

const RANDOM_SEEDS = Number(
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.GALATSA_PLAYER_SEEDS ?? 60,
);

describe("input at any time", () => {
  /** What an input may do to the document and the screen. */
  interface World {
    readonly doc: TestDocument;
    resize(screen: { width: number; height: number }): void;
  }
  type Input = (
    p: Presentation,
    random: () => number,
    world: World,
  ) => "roam" | "cut" | "route";

  const SCREENS = [SCREEN, { width: 1200, height: 800 }, { width: 1440, height: 810 }];

  const INPUTS: readonly Input[] = [
    (p) => (p.next(), "route"),
    (p) => (p.next(), "route"),
    (p) => (p.previous(), "route"),
    (p) => (p.back(), "route"),
    (p, random) => (p.goTo(Math.floor(random() * p.state.steps.length)), "route"),
    (p, random) => (p.setRoute(random() < 0.5 ? "main" : "side"), "route"),
    (p, random) => (p.setReducedMotion(random() < 0.5 ? random() < 0.5 : null), "route"),
    (p, random) => (p.pan((random() - 0.5) * 400, (random() - 0.5) * 300), "roam"),
    (p, random) => (
      p.zoomAt({ x: random() * 1280, y: random() * 720 }, 2 ** (random() * 2 - 1)),
      "roam"
    ),
    (p, random) => (
      p.pinch(
        { x: random() * 1280, y: random() * 720 },
        { x: random() * 1280, y: random() * 720 },
        2 ** (random() - 0.5),
      ),
      "roam"
    ),
    // The document changes somewhere else (another window, another user).
    (p) => (p.documentChanged(), "route"),
    // A stop is moved a little, or somewhere else: at rest a cut, in a
    // transition it goes on to the stop where it now is.
    (p, random, { doc }) => {
      const view = doc.stops["s1"]!.view as { x: number; y: number };
      const small = random() < 0.7;
      doc.stops["s1"]!.view = rect(
        small ? view.x + (random() - 0.5) * 20 : random() * 2000 - 500,
        small ? view.y + (random() - 0.5) * 20 : random() * 1000 - 200,
        800,
        450,
      );
      p.documentChanged();
      return "cut";
    },
    // The window changes size: at rest a cut, in a transition it is steered.
    (_p, random, { resize }) => (
      resize(SCREENS[Math.floor(random() * SCREENS.length)]!),
      "cut"
    ),
    // Detours: the overview (and back from it), and an element to zoom to.
    (p) => (p.overview(), "route"),
    (p, random) => (p.zoomTo(ZOOMED[Math.floor(random() * ZOOMED.length)]!), "route"),
    // A click on the notes' map: the camera flies there, off the path.
    (p, random) => (
      p.lookAt({ x: random() * 2000 - 500, y: random() * 1000 - 200 }),
      "route"
    ),
  ];
  /** Elements a detour zooms to: at the root, in a frame, deep in the far frame, and none. */
  const ZOOMED = ["fB", "box", "chart", "b2", "d1", "fD", "nothing"];

  /**
   * The elements hidden in one picture and not in the other, when both are
   * one view each; null when either is a cross-fade.
   */
  const hiddenChange = (a: Picture, b: Picture): Set<string> | null => {
    if (a.kind !== "view" || b.kind !== "view") return null;
    const out = new Set<string>();
    for (const id of a.hidden) if (!b.hidden.has(id)) out.add(id);
    for (const id of b.hidden) if (!a.hidden.has(id)) out.add(id);
    return out;
  };

  it(`never jumps and never locks, whatever is pressed and whenever (${RANDOM_SEEDS} seeds)`, () => {
    for (let seed = 1; seed <= RANDOM_SEEDS; seed++) {
      const random = seeded(seed);
      const { p, clock, source, viewOf, doc, stepLimit } = setup(withBuilds());
      let screen = SCREEN;
      const world: World = {
        doc,
        resize: (next) => {
          screen = next;
          p.resize(next);
        },
      };
      let last = p.picture();
      for (let i = 0; i < 50; i++) {
        // Wait a random while, often too short for the transition to end.
        // (Often shorter than a fade, so that presses come during one.)
        const roll = random();
        const wait =
          roll < 0.3 ? random() * 200 : roll < 0.75 ? random() * 700 : random() * 5000;
        for (let t = 0; t < wait; t += 5) {
          // A transition of the camera runs: on the route (also one that
          // waits for a fade to end), or on a detour (not a fade of elements
          // at rest, which is a cross-fade of one view).
          const phaseThen = p.state.phase;
          const flying =
            p.moving &&
            (phaseThen === "moving" ||
              !(last.kind === "blend" && sameView(last.from.view, last.to.view)));
          clock.advance(5);
          const picture = p.picture();
          expect(usable(picture)).toBe(true);
          const { gap, popped, shift } = pictureGap(
            source.resolver,
            last,
            picture,
            screen.width,
          );
          if (gap >= stepLimit())
            throw new Error(
              `seed ${seed}, input ${i}: the picture jumped by ${gap} in 5 ms`,
            );
          // Between presses nothing appears or disappears without a fade,
          // except on arrival: where a transition ends, or a broken-off one
          // comes to rest at a view it was going to, with the camera there.
          // (Also an element too small for the light it moves to count.)
          const changed = popped || (hiddenChange(last, picture)?.size ?? 0) > 0;
          // (A flight steered by a new screen size can land with a last
          // step a little longer: 0.00215 of the width in one case found.)
          const arrived = flying && shift < 0.003;
          if (changed && !arrived)
            throw new Error(
              `seed ${seed}, input ${i}: what is hidden changed without a fade ${flying ? "in mid-flight" : "at rest"}`,
            );
          // Where a cross-fade ends and the camera goes on (it has not
          // arrived), the side that filled the screen goes on with what it
          // showed.
          const goesOn = p.moving && p.state.phase === phaseThen;
          if (goesOn && last.kind === "blend" && picture.kind === "view") {
            const side = last.mix < 0.5 ? last.from : last.to;
            const near =
              pictureGap(
                source.resolver,
                { kind: "view", ...side },
                { kind: "view", view: picture.view, hidden: side.hidden },
                screen.width,
              ).gap < 0.002;
            if (near && (hiddenChange({ kind: "view", ...side }, picture)?.size ?? 0) > 0)
              throw new Error(
                `seed ${seed}, input ${i}: where a cross-fade ended, what is hidden changed`,
              );
          }
          last = picture;
        }
        const routeBefore = p.state.route;
        const phaseBefore = p.state.phase;
        const stopBefore = p.state.steps[p.state.position]?.stop;
        const kind = INPUTS[Math.floor(random() * INPUTS.length)]!(p, random, world);
        const picture = p.picture();
        expect(usable(picture)).toBe(true);
        // What the presenter moves by hand moves at once; nothing else may
        // change the picture at the moment it is pressed. (A change of route
        // at a stop both routes visit changes what is hidden there; a stop
        // that moved, or a new screen size, is shown at once at rest.)
        if (kind === "route" || (kind === "cut" && phaseBefore !== "stop")) {
          const { gap, popped } = pictureGap(
            source.resolver,
            last,
            picture,
            screen.width,
          );
          if (gap > 1e-9)
            throw new Error(
              `seed ${seed}, input ${i}: pressing made the picture jump by ${gap}`,
            );
          // What is hidden changes at once in three cases only: another
          // route that visits the stop shown, at that stop or roaming from
          // it; an element a stop shows by itself, with reduced motion, at
          // the stop (only such elements); and a stop the camera is at
          // already (after a detour to its frame), which it arrives at with
          // the press.
          if (popped || (hiddenChange(last, picture)?.size ?? 0) > 0) {
            const otherRoute =
              p.state.route !== routeBefore &&
              phaseBefore !== "moving" &&
              stopBefore !== undefined &&
              p.state.steps.some((step) => step.stop === stopBefore);
            const change = hiddenChange(last, picture);
            const own = new Set<string>(p.state.steps[p.state.position]?.builds ?? []);
            const atOnce =
              p.state.route === routeBefore &&
              p.state.reducedMotion &&
              phaseBefore === "stop" &&
              change !== null &&
              [...change].every((id) => own.has(id));
            const arrived =
              p.state.route === routeBefore &&
              phaseBefore !== "stop" &&
              p.state.phase === "stop";
            if (!otherRoute && !atOnce && !arrived)
              throw new Error(
                `seed ${seed}, input ${i}: pressing changed what is hidden (${phaseBefore} -> ${p.state.phase}${p.state.route !== routeBefore ? ", another route" : ""})`,
              );
          }
        }
        last = picture;
        const state = p.state;
        expect(state.position).toBeGreaterThanOrEqual(-1);
        expect(state.position).toBeLessThan(state.steps.length);
        expect(state.built).toBeGreaterThanOrEqual(0);
        expect(state.built).toBeLessThanOrEqual(
          state.steps[state.position]?.builds.length ?? 0,
        );
      }
      // Never locked: a jump is always obeyed, and ends exactly at the stop.
      world.resize(SCREEN);
      last = p.picture();
      const steps = p.state.steps;
      const index = Math.floor(random() * steps.length);
      p.goTo(index);
      for (let t = 0; t < LONG; t += 5) {
        clock.advance(5);
        const picture = p.picture();
        const { gap } = pictureGap(source.resolver, last, picture, SCREEN.width);
        if (gap >= stepLimit())
          throw new Error(
            `seed ${seed}, final jump: the picture jumped by ${gap} in 5 ms`,
          );
        last = picture;
      }
      expect(p.state.phase).toBe("stop");
      expect(p.state.position).toBe(index);
      expect(p.state.built).toBe(steps[index]!.builds.length);
      expect(p.moving).toBe(false);
      const end = p.picture();
      expect(single(end)).toEqual(viewOf(steps[index]!.stop));
      expect(hiddenOf(end)).toEqual(
        [...hiddenAt(doc, p.state.route!, steps[index]!.place)].sort(),
      );
    }
  }, 120_000);

  it("changes what is hidden only where the camera is at rest or fading", () => {
    for (let seed = 100; seed < 130; seed++) {
      const random = seeded(seed);
      const { p, clock, source } = setup(withBuilds());
      let last = p.picture();
      for (let i = 0; i < 40; i++) {
        const wait = random() * 1200;
        for (let t = 0; t < wait; t += 5) {
          clock.advance(5);
          const picture = p.picture();
          const { popped, shift } = pictureGap(
            source.resolver,
            last,
            picture,
            SCREEN.width,
          );
          // Elements appear and disappear on arrival, never in mid-flight
          // (those a stop shows by itself fade, which is not a view that
          // changed what it hides).
          if (popped) expect(shift).toBeLessThan(0.002);
          last = picture;
        }
        INPUTS[Math.floor(random() * 5)]!(p, random, {
          doc: document(),
          resize: () => {},
        });
        last = p.picture();
      }
    }
  }, 120_000);

  it("shows the same picture at a stop however it got there", () => {
    for (let seed = 200; seed < 230; seed++) {
      const random = seeded(seed);
      const { p, run, viewOf, doc } = setup(withBuilds());
      for (let i = 0; i < 40; i++) {
        const roll = random();
        if (roll < 0.45) p.next();
        else if (roll < 0.7) p.previous();
        else if (roll < 0.8) p.setRoute(random() < 0.5 ? "main" : "side");
        else if (roll < 0.9) {
          // A detour, or the camera by hand, and back.
          if (random() < 0.5) p.overview();
          else p.pan(random() * 200, random() * 100);
          run(random() * 800);
          p.back();
          // Nowhere to go back to, in a route none of whose stops was shown yet.
          if (p.state.position < 0) p.goTo(0);
        } else p.goTo(Math.floor(random() * p.state.steps.length));
        // Sometimes pressed again before it has come to rest.
        if (random() < 0.3) {
          run(random() * 400);
          continue;
        }
        run(LONG);
        const { position, built, steps, route, phase } = p.state;
        expect(phase).toBe("stop");
        const step = steps[position]!;
        const picture = p.picture();
        expect(single(picture)).toEqual(viewOf(step.stop));
        expect(hiddenOf(picture)).toEqual(
          [...hiddenAt(doc, route!, step.place, built)].sort(),
        );
      }
    }
  }, 120_000);

  it("obeys input in the middle of every kind of transition between every pair of stops", () => {
    const { p: probe } = setup();
    const count = probe.state.steps.length;
    for (let from = 0; from < count; from++) {
      for (let to = 0; to < count; to++) {
        if (from === to) continue;
        for (const when of [1, 120, 450]) {
          const { p, clock, viewOf, run } = setup(withBuilds(), { step: from });
          p.goTo(to);
          clock.advance(when);
          const third = (to + 3) % count;
          p.goTo(third);
          expect(p.state.position).toBe(third);
          expect(single(run(LONG))).toEqual(viewOf(p.state.steps[third]!.stop));
          expect(sameView(single(p.picture()), viewOf(`s${third}`))).toBe(true);
        }
      }
    }
  }, 120_000);
});

describe("the notes' map", () => {
  it("gives the canvas, each step's region and the view, and flies to a point off the path", () => {
    const { p, run } = setup(withBuilds());
    p.goTo(1);
    run(LONG);
    const map = p.map();
    expect(map.canvas).not.toBeNull();
    expect(map.steps.length).toBe(p.state.steps.length);
    const view = map.view!;
    expect(view.w).toBeGreaterThan(0);
    // A point to the right of the view: the camera goes there, at the same zoom.
    const point = { x: view.x + view.w * 2, y: view.y + view.h / 2 };
    expect(p.lookAt(point)).toBe(true);
    expect(p.state.phase).toBe("roaming");
    expect(p.state.detour).toBe("place");
    run(LONG);
    const there = p.map().view!;
    expect(there.x + there.w / 2).toBeCloseTo(point.x, 3);
    expect(there.y + there.h / 2).toBeCloseTo(point.y, 3);
    expect(there.w).toBeCloseTo(view.w, 3);
    p.back();
    run(LONG);
    expect(p.state.phase).toBe("stop");
  });
});
