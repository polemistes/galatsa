// SPDX-License-Identifier: GPL-3.0-or-later

// The built-in transitions: durations, the speed profile in the metric of van
// Wijk and Nuij, flights however far apart start and goal are, reduced
// motion, the extreme cases and breaking off a transition midway.

import type { CameraView } from "@galatsa/core";
import {
  DEFAULT_COMFORT,
  EXTENSION_API_VERSION,
  guardComfort,
  readTransitionValue,
  ViewHost,
  type AnyTransition,
  type CameraMotion,
  type ComfortSettings,
  type MotionFrame,
} from "@galatsa/extension-api";
import { describe, expect, it } from "vitest";
import { smoothProgress } from "./easing.ts";
import { flightPath, metricDistance } from "./flight.ts";
import {
  cannotFly,
  cut,
  DEFAULT_TRANSITION,
  fade,
  FADE_DURATION,
  FLIGHT_PEAK_SPEED,
  FLIGHT_SPEED,
  flightDuration,
  FLIGHT_SPEEDS,
  fly,
  MAX_FLIGHT_DURATION,
  MIN_FLIGHT_DURATION,
  readFlightSpeed,
  restingView,
  transitionsExtension,
} from "./transitions.ts";

const VIEWPORT = { width: 1000, height: 600 };

function plan(
  from: CameraView,
  to: CameraView,
  comfort: ComfortSettings = DEFAULT_COMFORT,
): CameraMotion {
  return fly.plan({ from, to, options: fly.read(null), comfort, viewport: VIEWPORT });
}

/** Every frame at whole milliseconds, and the last one. */
function everyFrame(motion: CameraMotion): MotionFrame[] {
  const out: MotionFrame[] = [];
  for (let t = 0; t < motion.duration; t++) out.push(motion.frame(t));
  out.push(motion.frame(motion.duration));
  return out;
}

function viewsOf(frame: MotionFrame): CameraView[] {
  return frame.kind === "view" ? [frame.view] : [frame.from, frame.to];
}

function isFinite(view: CameraView): boolean {
  return (
    Number.isFinite(view.cx) && Number.isFinite(view.cy) && Number.isFinite(view.zoom)
  );
}

/** Only the start and the goal are ever shown. */
function expectNoMotion(motion: CameraMotion, from: CameraView, to: CameraView): void {
  for (const frame of everyFrame(motion)) {
    for (const view of viewsOf(frame)) expect([from, to]).toContainEqual(view);
    if (frame.kind === "blend") {
      expect(frame.from).toEqual(from);
      expect(frame.to).toEqual(to);
      expect(frame.mix).toBeGreaterThanOrEqual(0);
      expect(frame.mix).toBeLessThanOrEqual(1);
    }
  }
}

const A: CameraView = { space: null, cx: 0, cy: 0, zoom: 1 };

describe("comfort defaults", () => {
  it("move the camera at normal speed, at a calm pace", () => {
    expect(DEFAULT_COMFORT).toEqual({ reducedMotion: false, durationScale: 1 });
    // The mean speed in the metric: the peak times 1 - the ramp share.
    expect(FLIGHT_PEAK_SPEED).toBe(0.85);
    expect(FLIGHT_SPEED).toBeCloseTo(0.6375, 15);
    expect(MIN_FLIGHT_DURATION).toBe(500);
    expect(FADE_DURATION).toBe(700);
  });
});

describe("the flight", () => {
  it("takes as long as its length at the calm speed", () => {
    // One screen width to the side: length 2 asinh(1) / sqrt(2).
    const pan = plan(A, { space: null, cx: 1000, cy: 0, zoom: 1 });
    expect(pan.duration).toBeCloseTo((1.246450480280461 / 0.6375) * 1000, 9);
    expect(pan.duration).toBeCloseTo(1955.2164396556252, 9);
    // A zoom by four: ln(4) / sqrt(2).
    const zoom = plan(A, { space: null, cx: 0, cy: 0, zoom: 4 });
    expect(zoom.duration).toBeCloseTo(1537.6598328918387, 9);
    // Slower when the viewer asks for it.
    const slow = plan(
      A,
      { space: null, cx: 0, cy: 0, zoom: 4 },
      {
        ...DEFAULT_COMFORT,
        durationScale: 2,
      },
    );
    expect(slow.duration).toBeCloseTo(2 * 1537.6598328918387, 9);
    // A short move still takes half a second, so it is not abrupt.
    expect(plan(A, { space: null, cx: 1, cy: 0, zoom: 1 }).duration).toBe(500);
    expect(flightDuration(0, 1)).toBe(0);
    expect(flightDuration(0.001, 1)).toBe(500);
    expect(flightDuration(1.275, 1)).toBeCloseTo(2000, 9);
    expect(flightDuration(1.275, 0.5)).toBeCloseTo(1000, 9);
  });

  it("starts and ends exactly at the start and the goal", () => {
    const to: CameraView = { space: null, cx: 1234.5, cy: -987.25, zoom: 3.75 };
    const motion = plan(A, to);
    expect(motion.frame(0)).toEqual({ kind: "view", view: A });
    expect(motion.frame(motion.duration)).toEqual({ kind: "view", view: to });
    expect(motion.frame(-10)).toEqual({ kind: "view", view: A });
    expect(motion.frame(motion.duration + 10)).toEqual({ kind: "view", view: to });
    expect(motion.frame(Number.NaN)).toEqual({ kind: "view", view: A });
  });

  it("follows the smooth speed profile in the metric", () => {
    const to: CameraView = { space: null, cx: 1500, cy: 500, zoom: 4 };
    const motion = plan(A, to, DEFAULT_COMFORT);
    const length = metricDistance(A, to, VIEWPORT.width);
    expect(motion.duration).toBeCloseTo((length / FLIGHT_SPEED) * 1000, 9);
    const n = 500;
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const t1 = (motion.duration * i) / n;
      const t2 = (motion.duration * (i + 1)) / n;
      const f1 = motion.frame(t1);
      const f2 = motion.frame(t2);
      expect(f1.kind).toBe("view");
      if (f1.kind !== "view" || f2.kind !== "view") continue;
      const step = metricDistance(f1.view, f2.view, VIEWPORT.width);
      const expected =
        length *
        (smoothProgress(t2 / motion.duration) - smoothProgress(t1 / motion.duration));
      expect(Math.abs(step - expected), `step ${i}`).toBeLessThan(
        1e-7 * expected + 1e-12,
      );
      peak = Math.max(peak, step / (t2 - t1));
    }
    // Never faster than 0.85 metric units per second.
    expect(peak).toBeLessThanOrEqual(0.85 / 1000 + 1e-9);
    expect(peak).toBeGreaterThan(0.849 / 1000);
  });

  it("is the same flight backwards", () => {
    const b: CameraView = { space: null, cx: -800, cy: 1500, zoom: 0.4 };
    const forth = plan(A, b);
    const back = plan(b, A);
    expect(back.duration).toBe(forth.duration);
    for (let k = 0; k <= 40; k++) {
      const t = (forth.duration * k) / 40;
      const p = forth.frame(t);
      const q = back.frame(forth.duration - t);
      if (p.kind !== "view" || q.kind !== "view") throw new Error("not a view");
      expect(metricDistance(p.view, q.view, VIEWPORT.width)).toBeLessThan(1e-9);
    }
  });

  it("approaches the goal as precisely as it leaves the start", () => {
    // The goal is at the origin, so the offset of a view from it keeps its
    // relative precision however small it is. The last moments of a flight
    // must mirror the first moments of the flight back, also when the
    // remaining share of the way is far below the precision of a share near 1.
    const goal: CameraView = { space: null, cx: 0, cy: 0, zoom: 2 };
    const starts: CameraView[] = [
      { space: null, cx: 1500, cy: -400, zoom: 0.5 },
      { space: null, cx: 2 ** -20, cy: 0, zoom: 2 ** 40 },
      { space: null, cx: -3e5, cy: 2e5, zoom: 2 ** -20 },
    ];
    for (const start of starts) {
      const forth = plan(start, goal, DEFAULT_COMFORT);
      const back = plan(goal, start, DEFAULT_COMFORT);
      expect(back.duration).toBe(forth.duration);
      for (const tau of [100, 1, 1e-3, 1e-5]) {
        const late = forth.frame(forth.duration - tau);
        const early = back.frame(tau);
        if (late.kind !== "view" || early.kind !== "view") throw new Error("not a view");
        expect(early.view.cx).not.toBe(0);
        const relative = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);
        expect(relative(late.view.cx, early.view.cx), `${tau}`).toBeLessThan(1e-6);
        expect(relative(late.view.cy || 1, early.view.cy || 1), `${tau}`).toBeLessThan(
          1e-6,
        );
        expect(relative(late.view.zoom, early.view.zoom)).toBeLessThan(1e-12);
      }
    }
  });

  it("is a cut when start and goal are the same", () => {
    const motion = plan(A, { ...A });
    expect(motion.duration).toBe(0);
    expect(motion.frame(0)).toEqual({ kind: "view", view: A });
  });

  it("handles only a zoom, and only a pan", () => {
    const zoom = plan(A, { space: null, cx: 0, cy: 0, zoom: 1 / 30 });
    for (const frame of everyFrame(zoom)) {
      if (frame.kind !== "view") throw new Error("not a view");
      expect(frame.view.cx).toBe(0);
      expect(frame.view.cy).toBe(0);
      expect(frame.view.zoom).toBeLessThanOrEqual(1);
      expect(frame.view.zoom).toBeGreaterThanOrEqual(1 / 30);
    }
    const pan = plan(A, { space: null, cx: 0, cy: -2500, zoom: 1 });
    for (const frame of everyFrame(pan)) {
      if (frame.kind !== "view") throw new Error("not a view");
      expect(frame.view.cx).toBe(0);
      expect(frame.view.cy).toBeLessThanOrEqual(0);
      expect(frame.view.cy).toBeGreaterThanOrEqual(-2500);
      expect(frame.view.zoom).toBeLessThanOrEqual(1);
    }
  });

  it("flies a zoom ratio of 2^60 without NaN, infinity or jumps", () => {
    const from: CameraView = { space: "deep", cx: 0.5, cy: 0.25, zoom: 2 ** -30 };
    const to: CameraView = { space: "deep", cx: 0.5 + 2 ** -25, cy: 0.25, zoom: 2 ** 30 };
    const motion = plan(from, to);
    const length = flightPath(from, to, VIEWPORT.width).length;
    // At the normal speed it would take 46 s: it flies faster, in the longest
    // time a flight takes.
    const natural = (length / 0.6375) * 1000;
    expect(natural).toBeGreaterThan(40_000);
    expect(motion.duration).toBe(MAX_FLIGHT_DURATION);
    const peak = FLIGHT_PEAK_SPEED * (natural / motion.duration);
    expect(motion.frame(motion.duration)).toEqual({ kind: "view", view: to });
    let last = 0;
    let previous: CameraView = from;
    const n = 4000;
    for (let i = 0; i <= n; i++) {
      const frame = motion.frame((motion.duration * i) / n);
      if (frame.kind !== "view") throw new Error("not a view");
      expect(isFinite(frame.view)).toBe(true);
      expect(frame.view.zoom).toBeGreaterThanOrEqual(last);
      last = frame.view.zoom;
      // No step is longer than the peak speed allows.
      expect(metricDistance(previous, frame.view, VIEWPORT.width)).toBeLessThanOrEqual(
        (motion.duration / n / 1000) * peak * (1 + 1e-3),
      );
      previous = frame.view;
    }
  });
});

describe("how far a flight goes", () => {
  /** Every frame of the motion is a view of the camera: it flies, and never cross-fades. */
  function expectFlight(motion: CameraMotion, to: CameraView): void {
    expect(motion.duration).toBeGreaterThan(0);
    expect(motion.duration).toBeLessThanOrEqual(MAX_FLIGHT_DURATION);
    for (let i = 0; i <= 200; i++) {
      const frame = motion.frame((motion.duration * i) / 200);
      expect(frame.kind).toBe("view");
      if (frame.kind === "view") expect(isFinite(frame.view)).toBe(true);
    }
    expect(motion.frame(motion.duration)).toEqual({ kind: "view", view: to });
  }

  it("flies however far apart the start and the goal are", () => {
    const far: CameraView[] = [
      // A zoom ratio of 2^40, in and out.
      { space: null, cx: 0, cy: 0, zoom: 2 ** 40 },
      { space: null, cx: 0, cy: 0, zoom: 2 ** -40 },
      // Zoomed in by 2^40 on a place a million screen widths away.
      { space: null, cx: 1e9, cy: -3e8, zoom: 2 ** 40 },
      // Panning ten billion screen widths.
      { space: null, cx: 1e13, cy: 0, zoom: 1 },
      // Zoomed in by 2^40 on a point just off a round number, where precision counts.
      { space: null, cx: 0.5 + 2 ** -45, cy: 0.25, zoom: 2 ** 40 },
    ];
    for (const to of far) {
      expect(cannotFly(A, to, VIEWPORT)).toBe(false);
      expectFlight(plan(A, to), to);
      expectFlight(plan(to, A), A);
    }
    // The flights that used to cross-fade at 33 times zoom or 3 screen widths
    // fly at their own pace.
    const at33: CameraView = { space: null, cx: 0, cy: 0, zoom: 33 };
    const zoom = plan(A, at33);
    expectFlight(zoom, at33);
    expect(zoom.duration).toBeCloseTo(
      (metricDistance(A, at33, VIEWPORT.width) / FLIGHT_SPEED) * 1000,
      6,
    );
  });

  it("takes at most the longest time a flight takes, flying faster instead", () => {
    const to: CameraView = { space: null, cx: 0, cy: 0, zoom: 2 ** 40 };
    const length = metricDistance(A, to, VIEWPORT.width);
    // At the normal speed it would take about 31 s.
    expect((length / FLIGHT_SPEED) * 1000).toBeGreaterThan(30_000);
    expect(plan(A, to).duration).toBe(MAX_FLIGHT_DURATION);
    // A viewer who slowed transitions down gets it slower.
    expect(plan(A, to, { ...DEFAULT_COMFORT, durationScale: 2 }).duration).toBe(
      2 * MAX_FLIGHT_DURATION,
    );
  });

  it("keeps calm calmer and fast faster also for a flight held to the longest time", () => {
    const duration = (to: CameraView, speed: string, comfort = DEFAULT_COMFORT) =>
      fly.plan({
        from: A,
        to,
        options: fly.read({ speed }),
        comfort,
        viewport: VIEWPORT,
      }).duration;
    // A zoom by 2^40, and a pan of twenty screen widths: both held to the
    // longest time at every speed.
    for (const to of [
      { space: null, cx: 0, cy: 0, zoom: 2 ** 40 },
      { space: null, cx: 20_000, cy: 0, zoom: 1 },
    ]) {
      const calm = duration(to, "calm");
      const normal = duration(to, "normal");
      const fast = duration(to, "fast");
      expect(normal).toBe(MAX_FLIGHT_DURATION);
      expect(calm).toBeCloseTo(MAX_FLIGHT_DURATION / FLIGHT_SPEEDS.calm, 9);
      expect(fast).toBeCloseTo(MAX_FLIGHT_DURATION / FLIGHT_SPEEDS.fast, 9);
      expect(calm).toBeGreaterThan(normal);
      expect(normal).toBeGreaterThan(fast);
      // Slowed down by the viewer: all of them slower, and fast no faster
      // than normal.
      const slower = { ...DEFAULT_COMFORT, durationScale: 2 };
      expect(duration(to, "calm", slower)).toBeCloseTo(2 * calm, 9);
      expect(duration(to, "fast", slower)).toBe(duration(to, "normal", slower));
    }
    // A pan of five widths, below the longest time at every speed (with one
    // longest time for all speeds, calm was held to it and nearly normal).
    const five: CameraView = { space: null, cx: 5000, cy: 0, zoom: 1 };
    expect(duration(five, "calm")).toBeGreaterThan(duration(five, "normal"));
    expect(duration(five, "normal")).toBeGreaterThan(duration(five, "fast"));
  });

  it("cross-fades only where no flight can be computed", () => {
    // Between views in different spaces (the caller carries them into one).
    const other: CameraView = { space: "frame", cx: 10, cy: 0, zoom: 1 };
    expect(cannotFly(A, other, VIEWPORT)).toBe(true);
    expectNoMotion(plan(A, other), A, other);
    // So far apart that the numbers of a flight would overflow.
    const beyond: CameraView = { space: null, cx: 1e96, cy: 0, zoom: 1 };
    expect(cannotFly(A, beyond, VIEWPORT)).toBe(true);
    const crossFade = plan(A, beyond);
    expect(crossFade.duration).toBe(FADE_DURATION);
    expectNoMotion(crossFade, A, beyond);
    expect(mixOf(crossFade.frame(350))).toBeCloseTo(0.5, 15);
  });

  it("cut when a view is not a view, and never to a goal that is not one", () => {
    const broken: CameraView[] = [
      ...[0, -1, Number.NaN, Infinity].map((zoom) => ({
        space: null,
        cx: 10,
        cy: 0,
        zoom,
      })),
      { space: null, cx: Number.NaN, cy: 0, zoom: 1 },
      { space: null, cx: 0, cy: Infinity, zoom: 1 },
    ];
    for (const to of broken) {
      // The camera stays where it is rather than giving the renderer NaN.
      for (const transition of [fly, fade, cut] as AnyTransition[]) {
        const motion = transition.plan({
          from: A,
          to,
          options: transition.read(null),
          comfort: DEFAULT_COMFORT,
          viewport: VIEWPORT,
        });
        expect(motion.duration).toBe(0);
        expect(motion.frame(0)).toEqual({ kind: "view", view: A });
      }
      // From a start that is not usable to a goal that is: a cut to the goal.
      const motion = plan(to, A);
      expect(motion.duration).toBe(0);
      expect(motion.frame(0)).toEqual({ kind: "view", view: A });
    }
  });
});

function mixOf(frame: MotionFrame): number {
  if (frame.kind !== "blend") throw new Error("not a blend");
  return frame.mix;
}

function at(cx: number): CameraView {
  return { space: null, cx, cy: 0, zoom: 1 };
}

describe("reduced motion", () => {
  const comfort = { ...DEFAULT_COMFORT, reducedMotion: true };
  const cases: Array<[CameraView, CameraView]> = [
    [A, at(1000)],
    [A, { space: null, cx: 0, cy: 0, zoom: 4 }],
    [A, { space: null, cx: 5e5, cy: 0, zoom: 2 ** 20 }],
    [
      { space: "f", cx: 1, cy: 1, zoom: 2 ** 30 },
      { space: "f", cx: 1, cy: 1.5, zoom: 2 ** -30 },
    ],
  ];

  it("shows nothing but the start and the goal, in every frame of every transition", () => {
    for (const transition of [fly, fade, cut] as AnyTransition[]) {
      for (const [from, to] of cases) {
        const motion = transition.plan({
          from,
          to,
          options: transition.read(null),
          comfort,
          viewport: VIEWPORT,
        });
        expectNoMotion(motion, from, to);
        // The guard has nothing to change.
        const guarded = guardComfort(motion, from, to, comfort);
        expect(guarded.duration).toBe(motion.duration);
        const frames = everyFrame(motion);
        everyFrame(guarded).forEach((frame, i) => expect(frame).toEqual(frames[i]));
      }
    }
  });

  it("makes the flight a cross-fade", () => {
    const motion = plan(A, at(10), comfort);
    expect(motion.duration).toBe(FADE_DURATION);
    expect(motion.frame(0)).toEqual({ kind: "view", view: A });
    expect(motion.frame(FADE_DURATION / 2)).toMatchObject({
      kind: "blend",
      from: A,
      to: at(10),
    });
    expect(mixOf(motion.frame(FADE_DURATION / 2))).toBeCloseTo(0.5, 15);
    expect(motion.frame(FADE_DURATION)).toEqual({ kind: "view", view: at(10) });
  });
});

describe("the cross-fade and the cut", () => {
  it("cross-fade smoothly and scale with the duration setting", () => {
    const to = at(10);
    const motion = fade.plan({
      from: A,
      to,
      options: fade.read(null),
      comfort: DEFAULT_COMFORT,
      viewport: VIEWPORT,
    });
    expect(motion.duration).toBe(700);
    let last = 0;
    for (const frame of everyFrame(motion).slice(1, -1)) {
      if (frame.kind !== "blend") throw new Error("not a blend");
      expect(frame.mix).toBeGreaterThanOrEqual(last);
      last = frame.mix;
    }
    // Starts and ends slowly: the opacity follows a raised cosine.
    expect(motion.frame(70)).toMatchObject({ mix: (1 - Math.cos(Math.PI * 0.1)) / 2 });
    const slow = fade.plan({
      from: A,
      to,
      options: null,
      comfort: { ...DEFAULT_COMFORT, durationScale: 2 },
      viewport: VIEWPORT,
    });
    expect(slow.duration).toBe(1400);
    // The same view needs no cross-fade.
    expect(
      fade.plan({
        from: A,
        to: { ...A },
        options: null,
        comfort: DEFAULT_COMFORT,
        viewport: VIEWPORT,
      }).duration,
    ).toBe(0);
  });

  it("cut at once", () => {
    const motion = cut.plan({
      from: A,
      to: at(10),
      options: cut.read(null),
      comfort: DEFAULT_COMFORT,
      viewport: VIEWPORT,
    });
    expect(motion.duration).toBe(0);
    expect(motion.frame(0)).toEqual({ kind: "view", view: at(10) });
  });
});

describe("breaking off a transition", () => {
  it("continues from the view on screen without a jump", () => {
    const b: CameraView = { space: null, cx: 2000, cy: 0, zoom: 2 };
    const c: CameraView = { space: null, cx: -500, cy: 800, zoom: 0.5 };
    const first = plan(A, b);
    for (const share of [0.01, 0.25, 0.5, 0.5001, 0.77, 0.999]) {
      const frame = first.frame(first.duration * share);
      const here = restingView(frame);
      expect(frame).toEqual({ kind: "view", view: here });
      const second = plan(here, c);
      expect(second.frame(0)).toEqual({ kind: "view", view: here });
      expect(second.frame(second.duration)).toEqual({ kind: "view", view: c });
      for (const next of everyFrame(second))
        for (const view of viewsOf(next)) expect(isFinite(view)).toBe(true);
      // Back to where it was going works too.
      expect(plan(here, b).frame(0)).toEqual({ kind: "view", view: here });
    }
  });

  it("continues a cross-fade from the view that dominates", () => {
    const far: CameraView = { space: null, cx: 0, cy: 0, zoom: 1000 };
    const crossFade = plan(A, far, { ...DEFAULT_COMFORT, reducedMotion: true });
    expect(restingView(crossFade.frame(100))).toEqual(A);
    expect(restingView(crossFade.frame(600))).toEqual(far);
  });
});

describe("the extension", () => {
  it("loads into a viewing host with all its texts", () => {
    const host = new ViewHost();
    expect(host.load([transitionsExtension])).toEqual([]);
    expect(transitionsExtension.api).toBe(EXTENSION_API_VERSION);
    const value = readTransitionValue({ type: DEFAULT_TRANSITION, options: null });
    expect(value?.type).toBe("galatsa.transitions/fly");
    expect(host.transition(DEFAULT_TRANSITION)).toBe(fly);
    expect(host.transition("galatsa.transitions/fade")).toBe(fade);
    expect(host.transition("galatsa.transitions/cut")).toBe(cut);
    expect(host.transitions("quick").map((t) => t.definition.name)).toEqual([
      "fly",
      "fade",
      "cut",
    ]);
  });

  it("reads any stored options", () => {
    for (const options of [null, 3, "x", [1], { duration: 5 }]) {
      expect(() => fly.read(options)).not.toThrow();
      expect(() => fade.read(options)).not.toThrow();
      expect(() => cut.read(options)).not.toThrow();
    }
  });
});

describe("the speed of a flight into a stop", () => {
  const far: CameraView = { space: null, cx: 2500, cy: 0, zoom: 1 };
  const near: CameraView = { space: null, cx: 1, cy: 0, zoom: 1 };
  const at = (speed: unknown, to: CameraView, comfort = DEFAULT_COMFORT) =>
    fly.plan({
      from: A,
      to,
      options: fly.read(speed as never),
      comfort,
      viewport: VIEWPORT,
    });

  it("is read from the stop's options; anything else is normal", () => {
    expect(readFlightSpeed({ speed: "calm" })).toBe("calm");
    expect(readFlightSpeed({ speed: "fast" })).toBe("fast");
    expect(readFlightSpeed({ speed: "normal" })).toBe("normal");
    expect(readFlightSpeed(null)).toBe("normal");
    expect(readFlightSpeed({ speed: "warp" })).toBe("normal");
    expect(readFlightSpeed(["fast"])).toBe("normal");
    expect(fly.read(null)).toBe("normal");
  });

  it("changes how long the flight takes: calm longer, fast shorter, by the speed", () => {
    const normal = at(null, far).duration;
    expect(normal).toBeGreaterThan(2 * MIN_FLIGHT_DURATION);
    expect(at({ speed: "normal" }, far).duration).toBe(normal);
    expect(at({ speed: "calm" }, far).duration).toBeCloseTo(
      normal / FLIGHT_SPEEDS.calm,
      6,
    );
    expect(at({ speed: "fast" }, far).duration).toBeCloseTo(
      normal / FLIGHT_SPEEDS.fast,
      6,
    );
    // The same path, only faster or slower: halfway in time is halfway along it.
    const slow = at({ speed: "calm" }, far);
    const quick = at({ speed: "fast" }, far);
    expect(slow.frame(slow.duration / 2)).toEqual(quick.frame(quick.duration / 2));
  });

  it("keeps a short move from being abrupt, and a calm one calmer", () => {
    expect(at({ speed: "fast" }, near).duration).toBe(MIN_FLIGHT_DURATION);
    expect(at({ speed: "calm" }, near).duration).toBeCloseTo(
      MIN_FLIGHT_DURATION / FLIGHT_SPEEDS.calm,
      9,
    );
  });

  it("gives way to the comfort settings", () => {
    // A viewer who slowed transitions down gets no flight faster than normal.
    const slower = { ...DEFAULT_COMFORT, durationScale: 2 };
    expect(at({ speed: "fast" }, far, slower).duration).toBe(
      at(null, far, slower).duration,
    );
    expect(at({ speed: "calm" }, far, slower).duration).toBeCloseTo(
      at(null, far, slower).duration / FLIGHT_SPEEDS.calm,
      6,
    );
    // Reduced motion still makes it a cross-fade, at any speed.
    for (const speed of ["calm", "fast"]) {
      const reduced = at({ speed }, far, { ...DEFAULT_COMFORT, reducedMotion: true });
      expect(reduced.duration).toBe(FADE_DURATION);
      expect(reduced.frame(reduced.duration / 2).kind).toBe("blend");
    }
  });
});
