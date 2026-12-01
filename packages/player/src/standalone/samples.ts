// SPDX-License-Identifier: GPL-3.0-or-later
// i18n-ignore-file: sample documents for the tests; their text is what a user wrote, not the program's

// Sample documents for the tests of the standalone player: written as a
// document for sharing is (docs/adr/0001, section 5.8), as plain JSON, so
// that a script in Node can put them in a page without Yjs. Not part of the
// player (nothing it builds imports this). samples.test.ts reads each with
// the format's grammar and checks that nothing in them is out of place.

import type {
  AssetId,
  DocumentSnapshot,
  Element,
  ElementId,
  Json,
  Route,
  Stop,
  StopView,
} from "@galatsa/core";

/** An image file a sample shows: the page puts its bytes in a part. */
export interface SampleImage {
  readonly id: AssetId;
  readonly mediaType: string;
  readonly width: number;
  readonly height: number;
  readonly byteLength: number;
}

/** The colours of the main sample's slides, which the tests read back from the screen. */
export const SAMPLE_COLORS = {
  /** The first frame, slide 1. */
  first: "#ef4444",
  /** The second frame, slide 2, before its first element is shown. */
  second: "#22c55e",
  /** The element slide 2 shows first, over the middle of its frame. */
  build: "#facc15",
  /** The third frame, slide 3, once the white box over its middle is hidden. */
  third: "#3b82f6",
  /** The box slide 3 hides. */
  hidden: "#ffffff",
} as const;

/** The paths' and slides' names in the main sample. */
export const SAMPLE_NAMES = {
  main: "Hovedsti",
  short: "Kort sti",
  first: "Velkommen",
  second: "Ett om gangen",
  third: "Bildefil",
  title: "Galatsa: avspilleren alene",
  notes: "Notat til det første bildet.",
} as const;

let order = 0;
const nextOrder = (): string => `a${String(order++).padStart(3, "0")}5`;

function base(type: string, parent: ElementId | null, x: number, y: number) {
  return {
    type,
    typeVersion: 1,
    parent,
    order: nextOrder(),
    pos: { x, y, space: parent },
    rebase: null,
    name: "",
    locked: false,
    rev: { s: 1 },
    deleted: {},
    dissolved: false,
    purged: false,
    refs: [] as string[],
    ext: {},
  };
}

function frame(
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  parent: ElementId | null = null,
): Element {
  return {
    ...base("core/frame", parent, x, y),
    name,
    data: { style: "rect", fill, stroke: null, clip: true },
    size: { w, h },
  } as Element;
}

function text(
  parent: ElementId | null,
  x: number,
  y: number,
  w: number,
  h: number,
  content: string,
  style: "title" | "subtitle" | "body" = "body",
  name = "",
): Element {
  return {
    ...base("galatsa.text/text", parent, x, y),
    name,
    data: { text: { $y: "text", delta: [{ insert: `${content}\n` }] }, style },
    size: { w, h },
    rot: 0,
  } as Element;
}

function shape(
  parent: ElementId | null,
  x: number,
  y: number,
  w: number,
  h: number,
  kind: string,
  fill: string,
): Element {
  return {
    ...base("galatsa.shape/shape", parent, x, y),
    data: { kind, fill, stroke: null, strokeWidth: 0, cornerRadius: 0, opacity: 1 },
    size: { w, h },
    rot: 0,
  } as Element;
}

function image(
  parent: ElementId | null,
  x: number,
  y: number,
  w: number,
  h: number,
  asset: AssetId,
): Element {
  return {
    ...base("galatsa.image/image", parent, x, y),
    data: { asset, crop: null, opacity: 1 },
    size: { w, h },
    rot: 0,
  } as Element;
}

function notes(content: string): Stop["notes"] {
  return { $y: "text", delta: content === "" ? [] : [{ insert: content }] };
}

function stop(view: StopView, more: Partial<Stop> = {}): Stop {
  return {
    name: "",
    view,
    notes: notes(""),
    visibility: {},
    builds: {},
    transition: null,
    rev: { s: 1 },
    deleted: {},
    ext: {},
    ...more,
  };
}

function follow(element: ElementId): StopView {
  return { kind: "element", element, padding: 0 };
}

function route(name: string, stops: readonly string[], at: string): Route {
  const entries: Route["entries"] = {};
  stops.forEach((id, i) => {
    entries[`${at}${i}`] = { stop: id, order: `a${String(i).padStart(3, "0")}5` };
  });
  return {
    name,
    order: at === "m" ? "a0" : "a1",
    entries,
    rev: { s: 1 },
    deleted: {},
    ext: {},
  };
}

function snapshot(
  title: string,
  elements: DocumentSnapshot["elements"],
  more: Partial<DocumentSnapshot> = {},
): DocumentSnapshot {
  return {
    schemaVersion: 1,
    minReaderVersion: 1,
    id: "sample",
    title,
    settings: {},
    elements,
    stops: {},
    routes: {},
    assets: {},
    ...more,
  };
}

/**
 * The main sample: two paths over three frames and an overview. Slide 1 is a
 * red frame with a title and text in three scripts, and notes; slide 2 a
 * green frame whose yellow box and purple circle are shown one at a time;
 * slide 3 a blue frame with an image file, where a white box over its middle
 * is hidden on arrival, reached with a cross-fade; slide 4 the overview.
 * The short path visits slide 3 and then slide 1. The canvas's background is
 * a gradient.
 */
export function mainSample(picture?: SampleImage): DocumentSnapshot {
  order = 0;
  const c = SAMPLE_COLORS;
  const n = SAMPLE_NAMES;
  const elements: Record<string, Element> = {
    fa: frame(n.first, 0, 0, 1600, 900, c.first),
    ta: text("fa", 100, 80, 1400, 160, n.title, "title"),
    tb: text(
      "fa",
      100,
      300,
      1400,
      400,
      "Norsk: blåbærsyltetøy på skjærgården. English: a presentation from a file. Ελληνικά: καλημέρα.",
    ),
    fb: frame(n.second, 2000, 0, 1600, 900, c.second),
    tc: text("fb", 100, 60, 1400, 120, "Elementer ett om gangen", "subtitle"),
    sb: shape("fb", 500, 250, 600, 400, "rect", c.build),
    sc: shape("fb", 100, 600, 250, 250, "ellipse", "#a855f7"),
    fc: frame(n.third, 0, 1200, 1600, 900, c.third),
    sw: shape("fc", 600, 300, 400, 300, "rect", c.hidden),
    td: text("fc", 1100, 80, 450, 200, "Bildefila til venstre er lagt inn i sida."),
  };
  if (picture !== undefined) elements["im"] = image("fc", 80, 300, 400, 300, picture.id);
  const stops: Record<string, Stop> = {
    s1: stop(follow("fa"), { notes: notes(n.notes) }),
    s2: stop(follow("fb"), {
      builds: { sb: { order: "a0" }, sc: { order: "a1" } },
    }),
    s3: stop(follow("fc"), {
      visibility: { sw: { action: "hide" } },
      transition: { type: "galatsa.transitions/fade", options: null } as Json,
    }),
    s4: stop({ kind: "overview", padding: 0.05 }, { name: "Oversikt" }),
  };
  return snapshot(n.title, elements, {
    settings: {
      "core.background": { kind: "linear", from: "#f8fafc", to: "#cbd5e1", angle: 180 },
    },
    stops,
    routes: {
      rm: route(n.main, ["s1", "s2", "s3", "s4"], "m"),
      rs: route(n.short, ["s3", "s1"], "s"),
    },
    assets:
      picture === undefined
        ? {}
        : {
            [picture.id]: {
              mediaType: picture.mediaType,
              byteLength: picture.byteLength,
              width: picture.width,
              height: picture.height,
              name: "sample.png",
            },
          },
  });
}

/** Elements and no path: the presentation is free from the start. */
export function freeSample(): DocumentSnapshot {
  order = 0;
  return snapshot("Uten sti", {
    fa: frame("Ramme", 0, 0, 800, 450, "#0ea5e9"),
    ta: text("fa", 40, 40, 720, 120, "Et lerret uten sti", "title"),
    sa: shape(null, 900, 0, 300, 300, "ellipse", "#f97316"),
  });
}

/** Nothing at all, and no title. */
export function emptySample(): DocumentSnapshot {
  order = 0;
  return snapshot("", {});
}

/** What a hostile document would try: markup and the end of a script element in its text. */
export const HOSTILE_TEXT =
  '</script><script>window.__galatsaPwned = 1</script><!-- <img src=x onerror="window.__galatsaPwned = 2"> &amp; \u2028 \u2029';

/** A document whose title, names, text and notes try to become markup or script. */
export function hostileSample(): DocumentSnapshot {
  order = 0;
  return snapshot(
    HOSTILE_TEXT,
    {
      fa: frame(HOSTILE_TEXT, 0, 0, 1600, 900, "#64748b"),
      ta: text("fa", 100, 100, 1400, 600, HOSTILE_TEXT, "body", HOSTILE_TEXT),
    },
    {
      stops: {
        s1: stop(follow("fa"), { name: HOSTILE_TEXT, notes: notes(HOSTILE_TEXT) }),
      },
      routes: { rm: route(HOSTILE_TEXT, ["s1"], "m") },
    },
  );
}

/** The samples by name, as the test pages are named. */
export function samples(picture?: SampleImage): Record<string, DocumentSnapshot> {
  return {
    main: mainSample(picture),
    free: freeSample(),
    empty: emptySample(),
    hostile: hostileSample(),
  };
}
