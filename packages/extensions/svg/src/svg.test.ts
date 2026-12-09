// SPDX-License-Identifier: GPL-3.0-or-later

// Converting SVG images to shapes (docs/adr/0054): the XML reader, colours
// and style rules, path data and transforms, the reader's drawing and its
// notices, placing a drawing over its image, and the commands against the
// real document model: one undo step, the image's place in the stacking
// order and on slides taken over, a cancel that leaves nothing.

import {
  Resolver,
  type AssetId,
  type AssetInfo,
  type ElementId,
  type ExtensionElement,
  type Fragment,
} from "@galatsa/core";
import {
  addAsset,
  addRoute,
  addStop,
  createUndoManager,
  initDocument,
  insertRouteEntry,
  pasteFragment,
  setBuild,
  stopsAndRoutesOf,
  toSnapshot,
  yLookup,
} from "@galatsa/core/ydoc";
import {
  buildFragment,
  CancelledError,
  EditorHost,
  type AssetStore,
  type CommandEnvironment,
  type ImportContext,
} from "@galatsa/extension-api/editing";
import { createTestServices } from "@galatsa/extension-api/testing";
import { IMAGE_TYPE, imageExtension, imageView } from "@galatsa/extension-image";
import { SHAPE_TYPE, shapeExtension, type PathNodes } from "@galatsa/extension-shape";
import { TEXT_TYPE, textExtension } from "@galatsa/extension-text";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { colorHex, parseColor, parseStyleSheet } from "./css.ts";
import { evenOddAsNonzero, parsePathData, parseTransform } from "./geometry.ts";
import { SVG_REPLACE, SVG_TO_SHAPES, svgExtension } from "./index.ts";
import { apply } from "./matrix.ts";
import type { DrawingItem, ShapeItem, TextItem } from "./model.ts";
import { placeDrawing } from "./place.ts";
import { readSvg } from "./read.ts";
import { parseXml, textOf } from "./xml.ts";

const close = (a: number, b: number, digits = 6) => expect(a).toBeCloseTo(b, digits);

describe("XML", () => {
  it("reads elements, attributes, entities and CDATA, and skips the document type", () => {
    const { root, complete } = parseXml(
      `\uFEFF<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]><!-- c -->` +
        `<svg a="1 &amp; 2" b='&#x41;'><t>x &lt; y<![CDATA[<b>]]></t><e/></svg>`,
    );
    expect(complete).toBe(true);
    expect(root?.name).toBe("svg");
    expect(root?.attributes.get("a")).toBe("1 & 2");
    expect(root?.attributes.get("b")).toBe("A");
    expect(textOf(root!)).toBe("x < y<b>");
  });

  it("never throws, and reads what it can of broken text", () => {
    for (const text of [
      "",
      "<",
      "<svg",
      "<svg><g><rect></svg",
      "</x><svg a=b></svg>",
      "<<<>>>",
    ])
      expect(() => parseXml(text)).not.toThrow();
    const { root, complete } = parseXml("<svg><g><rect/>");
    expect(complete).toBe(false);
    expect(root?.children).toHaveLength(1);
  });
});

describe("colours and style rules", () => {
  it("reads the colours SVG files use", () => {
    expect(parseColor("#f00")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor("#00ff0080")?.a).toBeCloseTo(128 / 255);
    expect(parseColor("CornflowerBlue")).toEqual({ r: 100, g: 149, b: 237, a: 1 });
    expect(parseColor("rgb(100%, 0%, 50%)")).toMatchObject({ r: 255, g: 0 });
    expect(parseColor("rgba(0 0 255 / 0.5)")).toEqual({ r: 0, g: 0, b: 255, a: 0.5 });
    expect(parseColor("hsl(120, 100%, 50%)")).toEqual({ r: 0, g: 255, b: 0, a: 1 });
    expect(parseColor("nonsense")).toBeNull();
    expect(colorHex({ r: 255, g: 0, b: 0, a: 1 }, 0.5)).toBe("#ff000080");
  });

  it("keeps simple selectors and counts the rest", () => {
    const { rules, skipped } = parseStyleSheet(
      "@import url(x.css); .a{fill:red} rect.b, #c {stroke:blue} g > path{fill:none} @media print{.a{fill:blue}}",
    );
    expect(rules.map((r) => r.selector.specificity)).toEqual([100, 101, 10000]);
    expect(skipped).toBe(3);
  });
});

describe("path data and transforms", () => {
  it("reads lines, relative moves, closes and implicit lines", () => {
    const runs = parsePathData("M10 10 20 10 v10 h-10 z m5 5 l1 0");
    expect(runs).toHaveLength(2);
    expect(runs[0]).toEqual({
      closed: true,
      points: [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
        { x: 20, y: 20 },
        { x: 10, y: 20 },
      ],
    });
    expect(runs[1]!.points).toEqual([
      { x: 15, y: 15 },
      { x: 16, y: 15 },
    ]);
  });

  it("makes quadratic curves, reflections and arcs into cubic curves", () => {
    const [q] = parsePathData("M0 0 Q 3 3 6 0");
    expect(q!.points[0]!.out).toEqual({ x: 2, y: 2 });
    expect(q!.points[1]!.in).toEqual({ x: 4, y: 2 });
    const [s] = parsePathData("M0 0 C 0 1 1 1 1 0 S 2 -1 2 0");
    expect(s!.points[1]!.out).toEqual({ x: 1, y: -1 });
    // A half circle of radius 10, flags written together.
    const [arc] = parsePathData("M0 0 a10 10 0 0010 10");
    const end = arc!.points[arc!.points.length - 1]!;
    close(end.x, 10);
    close(end.y, 10);
    for (const p of arc!.points) {
      const r = Math.hypot(p.x - 0, p.y - 10);
      const r2 = Math.hypot(p.x - 10, p.y - 0);
      expect(Math.min(Math.abs(r - 10), Math.abs(r2 - 10))).toBeLessThan(1e-9);
    }
  });

  it("keeps what came before an error", () => {
    expect(parsePathData("M0 0 L10 0 L 5 x 20 20")[0]!.points).toHaveLength(2);
    expect(parsePathData("L10 10")).toEqual([]);
  });

  it("reads transforms, and refuses broken ones", () => {
    const m = parseTransform("translate(10,20) rotate(90) scale(2)")!;
    const p = apply(m, { x: 1, y: 0 });
    close(p.x, 10);
    close(p.y, 22);
    const r = apply(parseTransform("rotate(180 5 5)")!, { x: 0, y: 0 });
    close(r.x, 10);
    close(r.y, 10);
    expect(parseTransform("matrix(1 0 0 1 3 4)")).toEqual([1, 0, 0, 1, 3, 4]);
    expect(parseTransform("translate(10")).toBeNull();
    expect(parseTransform("spin(3)")).toBeNull();
  });

  it("turns even-odd holes so that the nonzero rule leaves them empty", () => {
    const square = (s: number, o: number) =>
      parsePathData(`M${o} ${o} h${s} v${s} h${-s} z`)[0]!;
    const { runs, exact } = evenOddAsNonzero([square(10, 0), square(4, 3)]);
    expect(exact).toBe(true);
    const area = (points: readonly { x: number; y: number }[]) =>
      points.reduce((a, p, i) => {
        const q = points[(i + 1) % points.length]!;
        return a + p.x * q.y - q.x * p.y;
      }, 0);
    expect(Math.sign(area(runs[0]!.points))).toBe(-Math.sign(area(runs[1]!.points)));
  });
});

/** The leaves of a drawing, back to front. */
function leaves(items: readonly DrawingItem[]): DrawingItem[] {
  return items.flatMap((i) => (i.kind === "group" ? leaves(i.children) : [i]));
}

const keys = (notices: readonly { key: string }[]) =>
  [...new Set(notices.map((n) => n.key))].sort();

describe("the reader", () => {
  it("fits the viewBox to the image and bakes transforms into the points", () => {
    const read = readSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50">
        <g transform="translate(10 0)"><rect x="0" y="10" width="20" height="10" fill="#ff0000" stroke="blue" stroke-width="2"/></g>
      </svg>`,
      { width: 200, height: 100 },
    );
    expect(read.notices).toEqual([]);
    const [rect] = leaves(read.items!) as ShapeItem[];
    expect(rect!.fill).toBe("#ff0000");
    expect(rect!.stroke).toBe("#0000ff");
    expect(rect!.strokeWidth).toBe(4);
    expect(rect!.runs[0]!.points.map((p) => [p.x, p.y])).toEqual([
      [20, 20],
      [60, 20],
      [60, 40],
      [20, 40],
    ]);
  });

  it("uses width and height without a viewBox, as the program draws the file", () => {
    const read = readSvg(
      `<svg width="100" height="100"><circle cx="50" cy="50" r="50"/></svg>`,
      {
        width: 100,
        height: 100,
      },
    );
    const [circle] = read.items as ShapeItem[];
    expect(circle!.fill).toBe("#000000");
    expect(circle!.runs[0]!.points[0]).toMatchObject({ x: 100, y: 50 });
  });

  it("follows the cascade: style attribute over rules over attributes, and inheritance", () => {
    const read = readSvg(
      `<svg viewBox="0 0 10 10"><style>.a{fill:green} rect{fill:yellow} #r{stroke:red}</style>
        <g fill="blue" stroke-width="3">
          <rect id="r" class="a" width="1" height="1" fill="black"/>
          <rect width="1" height="1" style="fill: purple"/>
          <circle r="1" fill-opacity="0.5"/>
        </g></svg>`,
      { width: 10, height: 10 },
    );
    const [a, b, c] = leaves(read.items!) as ShapeItem[];
    expect(a!.fill).toBe("#008000");
    expect(a!.stroke).toBe("#ff0000");
    expect(a!.strokeWidth).toBe(3);
    expect(b!.fill).toBe("#800080");
    expect(c!.fill).toBe("#0000ff80");
  });

  it("tells what it leaves out or approximates", () => {
    const read = readSvg(
      `<svg viewBox="0 0 10 10" xmlns:xlink="http://www.w3.org/1999/xlink">
        <defs><linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset=".5" stop-color="lime"/><stop offset="1" stop-color="blue"/></linearGradient>
        <pattern id="p"/></defs>
        <path d="M0 0 L5 5" stroke="black" stroke-dasharray="2 1" marker-end="url(#m)"/>
        <rect width="5" height="5" fill="url(#g)" filter="url(#f)"/>
        <rect width="5" height="5" fill="url(#p) red" mask="url(#m)" clip-path="url(#c)"/>
        <image href="https://example.org/x.png" width="1" height="1"/>
        <foreignObject/><text><textPath>a</textPath></text>
        <text font-family="Comic Sans MS">b</text>
      </svg>`,
      { width: 10, height: 10 },
    );
    expect(keys(read.notices)).toEqual([
      "notice.clip",
      "notice.dashes",
      "notice.external-image",
      "notice.filter",
      "notice.font",
      "notice.foreign-object",
      "notice.gradient-stops",
      "notice.markers",
      "notice.mask",
      "notice.pattern",
      "notice.text-path",
    ]);
    const shapes = leaves(read.items!).filter((i) => i.kind === "shape") as ShapeItem[];
    expect(shapes[1]!.fill).toEqual({
      kind: "linear",
      from: "#ff0000",
      to: "#0000ff",
      angle: 90,
    });
    expect(shapes[2]!.fill).toBe("#ff0000");
  });

  it("reads text with its spans, anchor and look", () => {
    const read = readSvg(
      `<svg viewBox="0 0 100 100"><text x="50" y="40" font-size="10" text-anchor="middle" font-weight="bold" fill="#123456">
        Hello <tspan font-style="italic" fill="red">big</tspan>
        <tspan x="50" y="60">world</tspan></text></svg>`,
      { width: 100, height: 100 },
    );
    const [text] = read.items as TextItem[];
    expect(text!.align).toBe("center");
    expect(text!.bold).toBe(true);
    expect(text!.fontSize).toBe(10);
    expect(text!.lines.map((l) => l.map((s) => s.text).join(""))).toEqual([
      "Hello big",
      "world",
    ]);
    expect(text!.lines[0]![1]).toMatchObject({ italic: true, color: "#ff0000" });
    expect(text!.color).toBe("#123456");
  });

  it("follows use and symbol, and never loops", () => {
    const read = readSvg(
      `<svg viewBox="0 0 100 100" xmlns:xlink="http://www.w3.org/1999/xlink">
        <defs><symbol id="s" viewBox="0 0 10 10"><rect width="10" height="10"/></symbol>
        <g id="loop"><use href="#loop"/><circle r="1"/></g></defs>
        <use xlink:href="#s" x="10" y="10" width="20" height="20"/>
        <use href="#loop"/></svg>`,
      { width: 100, height: 100 },
    );
    const shapes = leaves(read.items!) as ShapeItem[];
    expect(shapes).toHaveLength(2);
    expect(shapes[0]!.runs[0]!.points[0]).toEqual({ x: 10, y: 10 });
    expect(shapes[0]!.runs[0]!.points[2]).toEqual({ x: 30, y: 30 });
  });

  it("keeps embedded raster images and never loads others", () => {
    // A 2 by 1 PNG header is enough for its size.
    const header = new Uint8Array(33);
    header.set([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
    ]);
    new DataView(header.buffer).setUint32(16, 2);
    new DataView(header.buffer).setUint32(20, 1);
    const base64 = btoa(String.fromCharCode(...header));
    const read = readSvg(
      `<svg viewBox="0 0 10 10"><image href="data:image/png;base64,${base64}" x="1" y="1" width="4" height="4"/></svg>`,
      { width: 10, height: 10 },
    );
    expect(read.images).toHaveLength(1);
    const [image] = read.items!;
    expect(image).toMatchObject({
      kind: "image",
      asset: "embedded:0",
      rect: { x: 1, y: 2, w: 4, h: 2 },
    });
  });

  it("stops past the limit, and refuses what is not SVG", () => {
    const many = Array.from({ length: 2001 }, () => `<rect width="1" height="1"/>`).join(
      "",
    );
    const read = readSvg(`<svg>${many}</svg>`, { width: 10, height: 10 });
    expect(read.withinLimit).toBe(false);
    expect(read.items).toEqual([]);
    expect(readSvg("<html/>", { width: 1, height: 1 }).items).toBeNull();
    expect(readSvg("not xml", { width: 1, height: 1 }).items).toBeNull();
  });

  it("leaves out what is not drawn", () => {
    const read = readSvg(
      `<svg viewBox="0 0 10 10" xmlns:inkscape="x"><rect width="1" height="1" display="none"/>
        <g style="display:none"><rect width="1" height="1"/></g><inkscape:thing/>
        <rect width="1" height="1" fill="none"/><rect width="0" height="1"/>
        <rect width="1" height="1" visibility="hidden"/><g/></svg>`,
      { width: 10, height: 10 },
    );
    expect(read.items).toEqual([]);
  });
});

describe("open runs", () => {
  it("fills a polyline as SVG does, and leaves a line unfilled", () => {
    const read = readSvg(
      `<svg viewBox="0 0 10 10"><polyline points="0,0 10,0 10,10" stroke="red"/>
        <line x2="10" y2="10" stroke="blue"/></svg>`,
      { width: 10, height: 10 },
    );
    const shapes = read.items as ShapeItem[];
    expect(shapes.map((s) => [s.fill, s.stroke, s.runs[0]!.closed])).toEqual([
      ["#000000", null, true],
      [null, "#ff0000", false],
      [null, "#0000ff", false],
    ]);
  });
});

describe("placing", () => {
  const square: ShapeItem = {
    kind: "shape",
    runs: [
      {
        closed: true,
        points: [
          { x: 10, y: 10 },
          { x: 30, y: 10 },
          { x: 30, y: 30 },
          { x: 10, y: 30 },
        ],
      },
    ],
    fill: "#ff0000",
    stroke: null,
    strokeWidth: 0,
    join: "miter",
    cap: "butt",
    opacity: 1,
  };

  it("puts the image's pixels where its box shows them", () => {
    const placed = placeDrawing(
      { items: [square], assets: {} },
      {
        box: { x: 100, y: 200, w: 200, h: 100, rot: 0 },
        crop: { x: 0, y: 0, w: 100, h: 50 },
        opacity: 0.5,
      },
      "Logo",
    )!;
    expect(placed.notices).toEqual([]);
    expect(placed.node).toMatchObject({
      type: SHAPE_TYPE,
      x: 120,
      y: 220,
      w: 40,
      h: 40,
      rot: 0,
    });
    expect((placed.node as unknown as { data: { opacity: number } }).data.opacity).toBe(
      0.5,
    );
  });

  it("clips with a frame where the drawing reaches past a crop, and tells when it cannot", () => {
    const place = (rot: number) =>
      placeDrawing(
        {
          items: [
            square,
            {
              ...square,
              runs: [
                {
                  closed: true,
                  points: [
                    { x: 0, y: 0 },
                    { x: 5, y: 5 },
                    { x: 0, y: 5 },
                  ],
                },
              ],
            },
          ],
          assets: {},
        },
        {
          box: { x: 0, y: 0, w: 20, h: 20, rot },
          crop: { x: 10, y: 10, w: 20, h: 20 },
          opacity: 1,
        },
        "Cropped",
      )!;
    const flat = place(0);
    expect(flat.node).toMatchObject({
      container: "frame",
      name: "Cropped",
      w: 20,
      h: 20,
      data: { clip: true },
    });
    const turned = place(0.5);
    expect(turned.node).toMatchObject({ container: "group", name: "Cropped" });
    expect(turned.notices).toEqual(["notice.clip-lost"]);
  });

  it("turns text boxes with their transform and anchors them on the baseline", () => {
    const text: TextItem = {
      kind: "text",
      lines: [[{ text: "Hi", bold: false, italic: false, color: "#000000" }]],
      x: 50,
      y: 50,
      matrix: [0, 1, -1, 0, 100, 0],
      fontSize: 10,
      fontFamily: "sans",
      bold: false,
      italic: false,
      color: "#000000",
      align: "center",
    };
    const placed = placeDrawing(
      { items: [text], assets: {} },
      {
        box: { x: 0, y: 0, w: 100, h: 100, rot: 0 },
        crop: { x: 0, y: 0, w: 100, h: 100 },
        opacity: 1,
      },
      "T",
    )!;
    const node = placed.node as {
      x: number;
      y: number;
      w: number;
      h: number;
      rot: number;
    };
    close(node.rot, Math.PI / 2);
    // The anchor (50, 50) goes to (50, 50); the baseline is 9 in from the top, which faces right.
    const cx = node.x + node.w / 2;
    const cy = node.y + node.h / 2;
    close(cx, 50 + 9 - node.h / 2);
    close(cy, 50);
  });
});

// ---------------------------------------------------------------------------
// The commands
// ---------------------------------------------------------------------------

function memoryAssets(): AssetStore & { readonly stored: Map<AssetId, Uint8Array> } {
  const stored = new Map<AssetId, Uint8Array>();
  let next = 0;
  return {
    stored,
    async put(content, facts) {
      const bytes = new Uint8Array(await content.arrayBuffer());
      const id = `sha256-${(next++).toString(16).padStart(64, "0")}` as AssetId;
      stored.set(id, bytes);
      return { id, info: { ...facts, byteLength: bytes.length } as AssetInfo };
    },
    get: async (id) => {
      const bytes = stored.get(id);
      return bytes && new Blob([bytes as Uint8Array<ArrayBuffer>]);
    },
  };
}

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50">
  <rect x="0" y="0" width="50" height="50" fill="#ff0000"/>
  <circle cx="75" cy="25" r="20" fill="#0000ff" stroke-dasharray="1" stroke="black"/>
  <text x="10" y="40" font-size="10">Hi</text>
</svg>`;

async function setup(svg = LOGO) {
  const doc = new Y.Doc();
  initDocument(doc);
  const undo = createUndoManager(doc);
  const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  expect(
    host.load([shapeExtension, textExtension, imageExtension, svgExtension]),
  ).toEqual([]);
  const services = createTestServices(doc);
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = host.commands.execute<R>(id, env(), args);
    if (!outcome.ok)
      throw new Error(`${id} failed: ${outcome.reason} ${String(outcome.error)}`);
    return outcome.value;
  };
  const assets = memoryAssets();
  const bytes = new TextEncoder().encode(svg);
  const { id: asset, info } = await assets.put(new Blob([bytes]), {
    mediaType: "image/svg+xml",
    name: "logo.svg",
    width: 200,
    height: 100,
  });
  addAsset(doc, asset, info);
  const fragment: Fragment = buildFragment([
    { type: IMAGE_TYPE, view: imageView, x: 0, y: 0, w: 10, h: 10, data: {} },
    {
      type: IMAGE_TYPE,
      view: imageView,
      x: 100,
      y: 100,
      w: 400,
      h: 200,
      data: { asset, crop: null, opacity: 1 },
    },
    { type: IMAGE_TYPE, view: imageView, x: 0, y: 0, w: 10, h: 10, data: {} },
  ]);
  undo.stopCapturing();
  const pasted = pasteFragment(doc, fragment);
  const [below, image, above] = fragment.roots.map((id) => pasted.ids.get(id)!) as [
    ElementId,
    ElementId,
    ElementId,
  ];
  undo.clear();
  const context: ImportContext = {
    assets,
    cancellation: { cancelled: false, onCancel: () => () => {} },
    progress: () => {},
  };
  return {
    doc,
    undo,
    host,
    services,
    env,
    must,
    assets,
    asset,
    image,
    below,
    above,
    context,
  };
}

describe("the commands", () => {
  it("replaces the image with editable elements where it was, as one undo step", async () => {
    const t = await setup();
    t.services.selection.set([t.image]);
    const enabled = t.host.commands.isEnabled(SVG_TO_SHAPES, t.env(), { ids: [t.image] });
    expect(enabled).toBe(true);
    expect(t.must<boolean>(SVG_TO_SHAPES, { ids: [t.image] })).toBe(true);
    const [work] = t.services.state.imports;
    const result = await work!.read(t.context);
    expect(result.command).toBe(SVG_REPLACE);
    expect(result.notices.map((n) => n.message)).toEqual(["galatsa.svg:notice.dashes"]);
    // Nothing changes until the command runs.
    expect(toSnapshot(t.doc).elements[t.image]).toBeDefined();
    const root = t.must<ElementId>(result.command!, result.args);
    const snap = toSnapshot(t.doc);
    const live = () => new Resolver(yLookup(t.doc));
    expect(live().isGone(t.image)).toBe(true);
    const kids = Object.entries(snap.elements).filter(([, e]) => e.parent === root);
    expect(kids.map(([, e]) => e.type).sort()).toEqual([
      SHAPE_TYPE,
      SHAPE_TYPE,
      TEXT_TYPE,
    ]);
    // The red square: (0, 0) to (50, 50) in the file, the left half of the box.
    const [, red] = kids.find(
      ([, e]) => e.type === SHAPE_TYPE && e.data["fill"] === "#ff0000",
    )!;
    const redEl = red as ExtensionElement;
    expect(redEl.size).toEqual({ w: 200, h: 200 });
    expect((redEl.data["nodes"] as unknown as PathNodes)[0]!.points).toHaveLength(4);
    // In the image's place in the stacking order.
    const order = Object.entries(snap.elements)
      .filter(([id, e]) => e.parent === null && !live().isGone(id))
      .sort(([, a], [, b]) => (a.order < b.order ? -1 : 1))
      .map(([id]) => id);
    expect(order).toEqual([t.below, root, t.above]);
    expect(t.services.selection.get()).toEqual([root]);
    t.undo.undo();
    const back = Object.keys(toSnapshot(t.doc).elements).filter(
      (id) => !live().isGone(id),
    );
    expect(back.sort()).toEqual([t.above, t.below, t.image].sort());
  });

  it("moves the image's slides, visibility and builds to the drawing", async () => {
    const t = await setup();
    const route = addRoute(t.doc, { name: "Talk" });
    const stop = addStop(t.doc, {
      name: "Logo",
      view: { kind: "element", element: t.image, padding: 0.1 },
    });
    const other = addStop(t.doc, {
      name: "All",
      view: { kind: "overview", padding: 0.1 },
    });
    insertRouteEntry(t.doc, route, stop);
    setBuild(t.doc, other, t.below);
    setBuild(t.doc, other, t.image);
    setBuild(t.doc, other, t.above);
    t.must(SVG_TO_SHAPES, { ids: [t.image] });
    const result = await t.services.state.imports[0]!.read(t.context);
    const root = t.must<ElementId>(result.command!, result.args);
    const { stops } = stopsAndRoutesOf(t.doc);
    expect(stops[stop]!.view).toEqual({ kind: "element", element: root, padding: 0.1 });
    const builds = Object.entries(stops[other]!.builds)
      .sort(([, a], [, b]) => (a.order < b.order ? -1 : 1))
      .map(([id]) => id);
    expect(builds).toEqual([t.below, root, t.above]);
  });

  it("is offered only for one SVG image, and refuses a changed image", async () => {
    const t = await setup();
    expect(t.host.commands.isEnabled(SVG_TO_SHAPES, t.env(), { ids: [t.below] })).toBe(
      false,
    );
    expect(
      t.host.commands.isEnabled(SVG_TO_SHAPES, t.env(), { ids: [t.image, t.above] }),
    ).toBe(false);
    t.must(SVG_TO_SHAPES, { ids: [t.image] });
    const result = await t.services.state.imports[0]!.read(t.context);
    const args = result.args as { asset: AssetId };
    expect(
      t.host.commands.isEnabled(SVG_REPLACE, t.env(), {
        ...args,
        asset: `sha256-${"f".repeat(64)}`,
      }),
    ).toBe(false);
  });

  it("refuses a drawing past the limit, and stops when cancelled", async () => {
    const many = Array.from({ length: 2001 }, () => `<rect width="1" height="1"/>`).join(
      "",
    );
    const t = await setup(`<svg viewBox="0 0 10 10">${many}</svg>`);
    t.must(SVG_TO_SHAPES, { ids: [t.image] });
    const result = await t.services.state.imports[0]!.read(t.context);
    expect(result.command).toBeNull();
    expect(result.notices.map((n) => n.message)).toEqual(["galatsa.svg:notice.too-many"]);
    const cancelled = await setup();
    cancelled.must(SVG_TO_SHAPES, { ids: [cancelled.image] });
    await expect(
      cancelled.services.state.imports[0]!.read({
        ...cancelled.context,
        cancellation: { cancelled: true, onCancel: () => () => {} },
      }),
    ).rejects.toBeInstanceOf(CancelledError);
  });
});
