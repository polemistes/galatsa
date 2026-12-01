// SPDX-License-Identifier: GPL-3.0-or-later

// Clicks of the mouse in a presentation: a single click goes on when the
// limit for a double click is out, a double click zooms, and a double click
// never goes on, whatever comes before or after it.

import { describe, expect, it } from "vitest";
import { Clicks, DOUBLE_CLICK_MS, DOUBLE_CLICK_SLOP, type Point } from "./clicks.ts";

/** Clicks over a clock of its own, with what they did, in order. */
function setUp() {
  let now = 1000;
  let timers: { at: number; work: () => void; id: number }[] = [];
  let ids = 0;
  const done: string[] = [];
  const clicks = new Clicks(
    {
      now: () => now,
      later: (ms, work) => {
        const id = ++ids;
        timers.push({ at: now + ms, work, id });
        return id;
      },
      cancel: (handle) => {
        timers = timers.filter((timer) => timer.id !== handle);
      },
    },
    {
      next: () => done.push("next"),
      zoom: (at) => done.push(`zoom ${at.x},${at.y}`),
    },
  );
  /** Lets `ms` pass, running the timers that are due, in order. */
  const wait = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const due = timers[0];
      if (due === undefined || due.at > end) break;
      timers.shift();
      now = due.at;
      due.work();
    }
    now = end;
  };
  const click = (at: Point = { x: 100, y: 100 }): void => clicks.click(at);
  return { clicks, done, wait, click, pending: () => timers.length };
}

describe("clicks of the mouse in a presentation", () => {
  it("goes on with a single click when the limit is out, and not before", () => {
    const { done, wait, click } = setUp();
    click();
    wait(DOUBLE_CLICK_MS - 1);
    expect(done).toEqual([]);
    wait(1);
    expect(done).toEqual(["next"]);
    wait(1000);
    expect(done).toEqual(["next"]);
  });

  it("zooms with a double click, which never goes on", () => {
    const { done, wait, click } = setUp();
    click({ x: 100, y: 100 });
    wait(200);
    click({ x: 100 + DOUBLE_CLICK_SLOP, y: 100 });
    expect(done).toEqual([`zoom ${100 + DOUBLE_CLICK_SLOP},100`]);
    wait(2000);
    expect(done).toEqual([`zoom ${100 + DOUBLE_CLICK_SLOP},100`]);
  });

  it("takes a second click too late, or elsewhere, as a new single click", () => {
    const late = setUp();
    late.click();
    late.wait(DOUBLE_CLICK_MS + 1);
    late.click();
    late.wait(1000);
    expect(late.done).toEqual(["next", "next"]);
    const far = setUp();
    far.click({ x: 100, y: 100 });
    far.wait(100);
    far.click({ x: 100 + DOUBLE_CLICK_SLOP + 1, y: 100 });
    expect(far.done).toEqual(["next"]);
    far.wait(1000);
    expect(far.done).toEqual(["next", "next"]);
  });

  it("swallows a third click (and more) in the limit after a double click", () => {
    const { done, wait, click } = setUp();
    click();
    wait(150);
    click();
    wait(150);
    click();
    wait(150);
    click();
    wait(2000);
    expect(done).toEqual(["zoom 100,100"]);
    // Once the limit is out after the last of them, a click is a click again.
    click();
    wait(2000);
    expect(done).toEqual(["zoom 100,100", "next"]);
  });

  it("does nothing with a second click after one that lifted the black screen", () => {
    const { clicks, done, wait, click } = setUp();
    // Pressed, then released 80 ms later: the limit counts from the release.
    clicks.spend({ x: 100, y: 100 });
    wait(80);
    clicks.spend({ x: 100, y: 100 });
    wait(DOUBLE_CLICK_MS);
    click();
    wait(2000);
    expect(done).toEqual([]);
    // Later, a click goes on.
    click();
    wait(2000);
    expect(done).toEqual(["next"]);
  });

  it("lets a waiting click go on first when other input comes, and forgets it", () => {
    const { clicks, done, wait, click, pending } = setUp();
    click();
    wait(100);
    // A key, the wheel, a drag or a button: the click goes on now, before it.
    clicks.flush();
    done.push("key");
    expect(done).toEqual(["next", "key"]);
    expect(pending()).toBe(0);
    wait(2000);
    expect(done).toEqual(["next", "key"]);
    // A click after the other input is not the second of a double click.
    click();
    wait(100);
    clicks.flush();
    click();
    wait(2000);
    expect(done).toEqual(["next", "key", "next", "next"]);
  });

  it("does not go on with a double click when other input follows it", () => {
    const { clicks, done, wait, click } = setUp();
    click();
    wait(100);
    click();
    clicks.flush();
    wait(2000);
    expect(done).toEqual(["zoom 100,100"]);
  });

  it("goes on with nothing after it ends", () => {
    const { clicks, done, wait, click, pending } = setUp();
    click();
    clicks.dispose();
    expect(pending()).toBe(0);
    wait(2000);
    expect(done).toEqual([]);
  });

  it("never goes on with a double click, whatever comes around it (random input)", () => {
    // Random clicks, near and far, quick and slow, with other input between:
    // every click that is the second of a double click (or a later one at the
    // same place in time) must not be followed by a "next" of its own.
    let seed = 7;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let round = 0; round < 200; round++) {
      const { clicks, done, wait, click } = setUp();
      let clicksMade = 0;
      for (let i = 0; i < 30; i++) {
        const r = random();
        if (r < 0.75) {
          click({ x: 100 + Math.floor(random() * 3) * 5, y: 100 });
          clicksMade++;
        } else if (r < 0.85) clicks.flush();
        else clicks.spend({ x: 100, y: 100 });
        wait(Math.floor(random() * 2 * DOUBLE_CLICK_MS));
      }
      wait(2000);
      const doubles = done.filter((d) => d.startsWith("zoom")).length;
      const nexts = done.filter((d) => d === "next").length;
      // Each double click uses (at least) two clicks, and none of them goes on.
      expect(nexts + 2 * doubles).toBeLessThanOrEqual(clicksMade);
    }
  });
});
