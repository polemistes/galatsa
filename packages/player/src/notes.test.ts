// SPDX-License-Identifier: GPL-3.0-or-later

// What the presenter's notes show pictures of: the stop the presentation is
// at, as the audience sees it, and what the next press shows. The drawing is
// the renderer's (its thumbnails); this is what is asked of it. See
// docs/adr/0015-presentation.md.

import { hiddenAt, stopRegion } from "@galatsa/core";
import { createI18n } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import { playerMessages } from "./messages/index.ts";
import { sourceFromSnapshot } from "./model.ts";
import { NOTES_PICTURE_WIDTH, notesPictures, upcomingText } from "./notes.ts";
import { Presentation } from "./presentation.ts";
import {
  element,
  frame,
  rect,
  route,
  stop,
  testClock,
  type TestDocument,
} from "./test-support.ts";

const SCREEN = { width: 1280, height: 720 };
/** Long enough for any transition, and for an element to fade in. */
const LONG = 8000;

/** Three stops: a frame that shows two of its elements one at a time, an area, and a frame. */
function document(): TestDocument {
  return {
    elements: {
      fA: frame(0, 0, 1600, 900, null, { name: "Opening" }),
      a1: element({ parent: "fA", pos: { x: 100, y: 100, space: "fA" } }),
      a2: element({ parent: "fA", pos: { x: 300, y: 100, space: "fA" } }),
      fC: frame(5000, 0, 800, 450),
      late: element({ parent: "fC", pos: { x: 10, y: 10, space: "fC" } }),
    },
    stops: {
      sA: stop(
        { kind: "element", element: "fA", padding: 0 },
        { builds: { a1: { order: "a0" }, a2: { order: "a1" } } },
      ),
      sB: stop(rect(2000, 0, 800, 450), { name: "Detail" }),
      sC: stop(
        { kind: "element", element: "fC", padding: 0 },
        { visibility: { late: { action: "show" } } },
      ),
    },
    routes: { main: route(["sA", "sB", "sC"]) },
  };
}

function setup() {
  const doc = document();
  const clock = testClock();
  const source = sourceFromSnapshot(doc);
  const p = new Presentation({ source, screen: SCREEN, now: clock.now });
  /** What the notes ask for of step `index` with `built` of its elements shown. */
  const picture = (index: number, built?: number) => ({
    region: stopRegion(doc, source.resolver, p.state.steps[index]!.stop),
    hidden: hiddenAt(doc, "main", index, built),
    width: NOTES_PICTURE_WIDTH,
    height: 270,
  });
  const rest = (): void => {
    clock.advance(LONG);
    p.picture();
  };
  return { p, clock, picture, rest };
}

const t = createI18n({ dev: false, locale: "en" }).translator(playerMessages);

describe("the pictures of the notes", () => {
  it("show the stop as the audience sees it and what the next press shows", () => {
    const { p, picture } = setup();
    const at = notesPictures(p);
    // The first stop, with neither of its elements yet; the next press shows one.
    expect(at.now).toEqual(picture(0, 0));
    expect([...at.now!.hidden!].sort()).toEqual(["a1", "a2", "late"]);
    expect(at.next).toEqual(picture(0, 1));
    expect(upcomingText(t, p.state)).toBe("Next: element 1 of 2 on this slide");
  });

  it("follow next: the elements one at a time, then the next stop", () => {
    const { p, picture, rest } = setup();
    p.next();
    // At once, also while the element is fading in.
    expect(notesPictures(p)).toEqual({ now: picture(0, 1), next: picture(0, 2) });
    expect(upcomingText(t, p.state)).toBe("Next: element 2 of 2 on this slide");
    p.next();
    rest();
    expect(notesPictures(p)).toEqual({ now: picture(0, 2), next: picture(1) });
    expect(upcomingText(t, p.state)).toBe("Next: Detail");
    p.next();
    // On the way there, the notes show where the camera is heading.
    expect(p.state.phase).toBe("moving");
    expect(notesPictures(p)).toEqual({ now: picture(1), next: picture(2) });
    expect(upcomingText(t, p.state)).toBe("Next: Slide 3");
    rest();
    expect(notesPictures(p)).toEqual({ now: picture(1), next: picture(2) });
    p.next();
    rest();
    // The last stop shows what it shows on arrival; nothing comes after it.
    const last = notesPictures(p);
    expect(last.now).toEqual(picture(2));
    expect([...last.now!.hidden!]).toEqual([]);
    expect(last.next).toBe(null);
    expect(upcomingText(t, p.state)).toBe("This is the last slide.");
  });

  it("follow previous: a stop come to from behind has all its elements, and gives them back one at a time", () => {
    const { p, picture, rest } = setup();
    p.goTo(1);
    rest();
    p.previous();
    expect(notesPictures(p)).toEqual({ now: picture(0, 2), next: picture(1) });
    rest();
    p.previous();
    expect(notesPictures(p)).toEqual({ now: picture(0, 1), next: picture(0, 2) });
    p.previous();
    rest();
    expect(notesPictures(p)).toEqual({ now: picture(0, 0), next: picture(0, 1) });
  });

  it("follow a jump: the stop with all its elements, and the stop after it", () => {
    const { p, picture, rest } = setup();
    p.goTo(2);
    expect(notesPictures(p)).toEqual({ now: picture(2), next: null });
    rest();
    p.goTo(0);
    expect(notesPictures(p)).toEqual({ now: picture(0, 2), next: picture(1) });
    rest();
    expect(notesPictures(p)).toEqual({ now: picture(0, 2), next: picture(1) });
  });

  it("stay on the stop while the presenter roams, and show where next goes from there", () => {
    const { p, picture, rest } = setup();
    p.next();
    rest();
    p.overview();
    rest();
    expect(p.state.phase).toBe("roaming");
    expect(notesPictures(p)).toEqual({ now: picture(0, 1), next: picture(0, 2) });
    p.goTo(2);
    rest();
    p.pan(100, 0);
    // From the last stop, next goes back to it.
    expect(notesPictures(p)).toEqual({ now: picture(2), next: picture(2) });
    expect(upcomingText(t, p.state)).toBe("Next: Slide 3");
  });

  it("have the shape of the screen, and are none without stops", () => {
    const { p } = setup();
    p.resize({ width: 1200, height: 900 });
    const { now } = notesPictures(p);
    expect([now!.width, now!.height]).toEqual([480, 360]);
    expect(notesPictures(p, 200).now).toMatchObject({ width: 200, height: 150 });
    const empty = new Presentation({
      source: sourceFromSnapshot({ elements: {}, stops: {}, routes: {} }),
      screen: SCREEN,
    });
    expect(notesPictures(empty)).toEqual({ now: null, next: null });
    expect(upcomingText(t, empty.state)).toBe("");
  });

  it("count the elements shown with one element and with several, in both languages", () => {
    const nb = createI18n({ dev: false, locale: "nb" }).translator(playerMessages);
    expect(t("notes.builds", { number: 1, count: 1 })).toBe("Shown now: 1 of 1 element");
    expect(t("notes.builds", { number: 0, count: 3 })).toBe("Shown now: 0 of 3 elements");
    expect(nb("notes.builds", { number: 1, count: 1 })).toBe("Vises nå: 1 av 1 element");
    expect(nb("notes.builds", { number: 2, count: 3 })).toBe(
      "Vises nå: 2 av 3 elementer",
    );
  });
});
