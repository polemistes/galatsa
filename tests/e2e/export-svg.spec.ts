// SPDX-License-Identifier: GPL-3.0-or-later

// The SVG export (docs/adr/0045-export-to-svg.md): a slide with every
// element type and frame style (frames of the three styles, one clipping
// with a radial fill, one dotted, every kind of shape and two free shapes,
// a stroke of a pen with pressure and a highlighter, a right-angle line
// fastened to two shapes,
// a pattern in a colour of the palette with a dashed outline, a text in serif italic and Greek,
// a table with a header row and merged cells, a chart, an image file
// adjusted and masked, a video's still picture, a map with an area hatched as
// disputed) and the canvas's gradient background, exported as PNG and
// as SVG at the same width. The SVG drawn by the browser is the PNG within
// a threshold, and its text is text. Runs in the "chromium",
// "editor-firefox" and "editor-webkit" projects.

import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";
import {
  CREDIT_COLOUR,
  MAP_COLOURS,
  SCALE_COLOUR,
  TERRAIN_COLOURS,
  insertMap,
} from "./map-support.ts";
import { differingShare, nearestTo } from "./picture-support.ts";
import { WEB_PORT } from "./playwright.config.ts";
import { sizeCharacters } from "./text-support.ts";

// Advanced mode, for the conversion to a free shape.
const PAGE = `http://localhost:${WEB_PORT}/?scene=empty&lang=en&mode=advanced`;
const WIDTH = 960;
/**
 * The share of pixels that may differ (perceptually, threshold 0.1): the
 * vectors are smoothed at their edges by another drawing path than the
 * canvas's, and text is set by the SVG renderer at the canvas's widths.
 * Measured when this was written: 0.69 % in Chromium, 0.07 % in Firefox
 * (docs/adr/0045). Three times the most measured, rounded: a tripwire for a
 * part drawn wrong or missing (an element, a clip, a gradient, the text),
 * not a limit of what is good enough.
 */
const MOST_DIFFERING = 0.02;

interface DevEditor {
  run(command: string, args?: unknown): { ok: boolean; value?: unknown };
  importFiles(files: File[], at?: { x: number; y: number }): Promise<boolean>;
  live: { ids(): Iterable<string> };
  services: {
    selection: { set(ids: string[]): void };
    camera: { set(view: unknown): void };
  };
}

async function run(page: Page, command: string, args?: unknown): Promise<unknown> {
  const result = await page.evaluate(
    ([command, args]) => {
      const editor = (
        window as unknown as { galatsaDev: { editor(): DevEditor } }
      ).galatsaDev.editor();
      return editor.run(command as string, args);
    },
    [command, args] as const,
  );
  if (!result.ok) throw new Error(`${command} was refused`);
  return result.value;
}

function saveOverPrivateFiles(): void {
  const w = window as unknown as { showSaveFilePicker?: unknown };
  if (typeof w.showSaveFilePicker !== "function") return;
  w.showSaveFilePicker = async (options: { suggestedName: string }) => {
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle(options.suggestedName, { create: true });
  };
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Export" });

async function exportSlide(
  page: Page,
  testInfo: TestInfo,
  format: "PNG image" | "SVG drawing",
  name: string,
): Promise<Buffer> {
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: format }).click();
  const box = dialog(page);
  await expect(box).toBeVisible();
  const width = box.locator('[data-option="width"] input');
  await width.fill(String(WIDTH));
  await width.press("Tab");
  await box.locator('[data-id="export-file-name"]').fill(name.replace(/\.\w+$/, ""));
  const click = () => box.getByRole("button", { name: "Export" }).click();
  const inPlace = await page.evaluate(
    () =>
      typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker ===
      "function",
  );
  if (inPlace) {
    await click();
    await expect(page.locator(".galatsa-ui")).toContainText(`Exported to “${name}”.`, {
      timeout: 60_000,
    });
    const bytes = await page.evaluate(async (file) => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle(file);
      return [...new Uint8Array(await (await handle.getFile()).arrayBuffer())];
    }, name);
    return Buffer.from(bytes);
  }
  const [download] = await Promise.all([page.waitForEvent("download"), click()]);
  const path = testInfo.outputPath(name);
  await download.saveAs(path);
  return readFileSync(path);
}

async function scene(page: Page): Promise<void> {
  await run(page, "editor.canvas/set-background", {
    fill: { kind: "linear", from: "#fde68a", to: "#1e3a8a", angle: 30 },
  });
  const frame = (await run(page, "galatsa.basics/frame", {
    rect: { x: 0, y: 0, w: 1600, h: 900 },
    style: "rect",
  })) as string;
  const set = (id: string, key: string, value: unknown) =>
    run(page, "galatsa.basics/set-frame", { ids: [id], key, value });
  await set(frame, "fill", "#ffffffcc");
  await set(frame, "stroke", "#1e3a8a");
  await set(frame, "strokeWidth", 12);
  const oval = (await run(page, "galatsa.basics/frame", {
    rect: { x: 1100, y: 80, w: 420, h: 320 },
    style: "ellipse",
    parent: frame,
  })) as string;
  await set(oval, "fill", { kind: "radial", from: "#fef9c3", to: "#38bdf8" });
  await set(oval, "clip", true);
  await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: -60,
    y: -60,
    w: 260,
    h: 200,
    parent: oval,
    style: { fill: "#dc2626", stroke: null },
  });
  const brackets = (await run(page, "galatsa.basics/frame", {
    rect: { x: 1100, y: 460, w: 420, h: 360 },
    style: "brackets",
    parent: frame,
  })) as string;
  await set(brackets, "stroke", "#7c3aed");
  await set(brackets, "strokeWidth", 10);
  // Dotted (docs/adr/0059).
  await set(brackets, "strokeDash", "dot");
  const kinds = [
    "rect",
    "ellipse",
    "triangle",
    "line",
    "arrow",
    "bracket",
    "speech-bubble",
    "block-arrow",
    "star",
    "polygon",
    "parallelogram",
    "cross",
    "cloud",
  ];
  const shapes: string[] = [];
  for (const [i, kind] of kinds.entries()) {
    shapes.push(
      (await run(page, "galatsa.shape/insert", {
        kind,
        x: 80 + (i % 7) * 140,
        y: 400 + Math.floor(i / 7) * 160,
        w: 110,
        h: 100,
        parent: frame,
        style: { fill: "#22c55e", stroke: "#14532d" },
      })) as string,
    );
  }
  // A pattern in a colour of the palette, and a dashed outline in another
  // (docs/adr/0059), in the free place at the end of the second row.
  await run(page, "editor.canvas/set-palette-color", { index: 5, color: "#0e7490" });
  await run(page, "galatsa.shape/insert", {
    kind: "rect",
    x: 80 + 6 * 140,
    y: 560,
    w: 110,
    h: 100,
    parent: frame,
    style: {
      fill: {
        kind: "pattern",
        pattern: "stripes",
        color: "palette:5",
        background: "#fef3c7",
        scale: 20,
        angle: 0,
      },
      stroke: "palette:6",
      strokeWidth: 6,
      strokeDash: "dash",
    },
  });
  // Free shapes (docs/adr/0053): one drawn with a curve and an open run
  // beside a closed one, and the arrow made a free shape, its head a mark.
  await run(page, "galatsa.shape/insert", {
    kind: "path",
    x: 80,
    y: 720,
    w: 250,
    h: 100,
    parent: frame,
    style: { fill: "#f97316", stroke: "#7c2d12" },
    params: {
      nodes: [
        {
          closed: true,
          points: [
            { x: 0, y: 1 },
            { x: 0.2, y: 0, out: { x: 0.4, y: 0 } },
            { x: 0.4, y: 1 },
          ],
        },
        {
          closed: false,
          points: [
            { x: 0.5, y: 0.5, out: { x: 0.7, y: -0.2 } },
            { x: 1, y: 0.5, in: { x: 0.8, y: 1.2 } },
          ],
        },
      ],
    },
  });
  await run(page, "galatsa.shape/to-path", { ids: [shapes[kinds.indexOf("arrow")]!] });
  // A right-angle line with a head, fastened to the rectangle and the star
  // (docs/adr/0063).
  await run(page, "galatsa.shape/insert", {
    kind: "elbow",
    x: 0,
    y: 0,
    w: 1,
    h: 0,
    parent: frame,
    style: { stroke: "#be123c", strokeWidth: 5 },
    params: {
      fromEl: shapes[kinds.indexOf("rect")],
      toEl: shapes[kinds.indexOf("star")],
      endHead: "arrow",
    },
  });
  // A curved arrow in a colour of the palette, half opaque, and a front line
  // with half circles round a sharp corner (docs/adr/0076).
  await run(page, "galatsa.shape/insert", {
    kind: "sweep",
    x: 560,
    y: 250,
    w: 420,
    h: 110,
    parent: frame,
    style: { stroke: "palette:4", strokeWidth: 40, opacity: 0.5 },
  });
  await run(page, "galatsa.shape/insert", {
    kind: "front",
    x: 90,
    y: 250,
    w: 380,
    h: 110,
    parent: frame,
    style: { stroke: "#9a3412", strokeWidth: 6 },
    params: {
      nodes: [
        {
          closed: false,
          points: [
            { x: 0, y: 1, out: { x: 0.1, y: 0.2 } },
            { x: 0.5, y: 0, in: { x: 0.4, y: 0 } },
            { x: 0.3, y: 1 },
            { x: 1, y: 0.8 },
          ],
        },
      ],
      tooth: "round",
      toothSize: 4,
      toothGap: 0.5,
    },
  });
  // Strokes drawn by hand (docs/adr/0062): a pen whose pressure grows along
  // a wave, drawn as a filled band, and a see-through highlighter across it
  // in a colour of the palette.
  const wave = (n: number): number[] =>
    Array.from({ length: n }, (_, i) => [
      i / (n - 1),
      0.5 + 0.4 * Math.sin((i / (n - 1)) * Math.PI * 3),
      0.1 + (0.9 * i) / (n - 1),
    ]).flat();
  for (const stroke of [
    { y: 700, points: wave(40), color: "#1e3a8a", width: 12, kind: "pen" },
    {
      y: 740,
      points: [0, 0.5, 0.5, 1, 0.5, 0.5],
      color: "palette:3",
      width: 36,
      kind: "highlight",
    },
  ])
    await run(page, "galatsa.freehand/insert", {
      parent: frame,
      x: 380,
      w: 620,
      h: 140,
      smoothing: 0.5,
      ...stroke,
    });
  const greeting = (await run(page, "galatsa.text/insert", {
    x: 80,
    y: 80,
    w: 900,
    scale: 1,
    fontSize: 64,
    fontFamily: "serif",
    italic: true,
    parent: frame,
    text: "Καλημέρα, Galatsa",
  })) as string;
  // A word half as large again as the rest (docs/adr/0070-character-sizes.md).
  await sizeCharacters(page, greeting, 10, 7, 96);
  // A table with a header row (docs/adr/0048-tables.md).
  const table = (await run(page, "galatsa.table/insert", {
    x: 80,
    y: 200,
    w: 500,
    scale: 1,
    parent: frame,
    headerRow: true,
    cells: [
      ["Frukt", "Pris", "Antall"],
      ["Blåbær", "49", "2"],
      ["Sum over to celler", "", "2"],
    ],
    // Two cells merged: no line between them (docs/adr/0049-table-paste.md).
    merges: [{ row: 2, col: 0, rows: 1, cols: 2 }],
  })) as string;
  await run(page, "galatsa.table/set", { ids: [table], key: "fill", value: "#fefce8" });
  // A chart beside it, with its values written (docs/adr/0050-charts.md).
  const chart = (await run(page, "galatsa.chart/insert", {
    x: 620,
    y: 160,
    w: 440,
    h: 210,
    scale: 0.6,
    parent: frame,
    title: "Salg",
    sheet: {
      categories: ["Vår", "Sommer", "Høst"],
      series: [
        { name: "2025", values: [12, 30, -4] },
        { name: "2026", values: [15, 26, 8] },
      ],
      truncated: false,
    },
  })) as string;
  await run(page, "galatsa.chart/set", { ids: [chart], key: "valueLabels", value: true });
  // An image file: a small picture of four colours, inside the bracket frame.
  await page.evaluate(async (parentFrame) => {
    const canvas = new OffscreenCanvas(64, 48);
    const ctx = canvas.getContext("2d")!;
    const colours = ["#ef4444", "#3b82f6", "#eab308", "#10b981"];
    colours.forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.fillRect((i % 2) * 32, Math.floor(i / 2) * 24, 32, 24);
    });
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const editor = (
      window as unknown as { galatsaDev: { editor(): DevEditor } }
    ).galatsaDev.editor();
    await editor.importFiles([new File([blob], "four.png", { type: "image/png" })]);
    void parentFrame;
  }, brackets);
  // Adjusted and masked (docs/adr/0051-image-adjustments-and-masks.md): the
  // SVG embeds the adjusted pixels and clips them as the PNG does.
  const image = await page.evaluate(
    () =>
      (
        window as unknown as {
          galatsaDev: { editor(): { selection: readonly string[] } };
        }
      ).galatsaDev.editor().selection[0]!,
  );
  for (const [key, value] of [
    ["filter", "sepia"],
    ["contrast", 0.4],
    ["tint", "#2563eb80"],
    ["mask", "ellipse"],
  ] as const)
    await run(page, "galatsa.image/set-style", { ids: [image], key, value });
  // A video (docs/adr/0064), shown by its still picture, stored as reduced
  // versions when it came in: the SVG embeds that picture as the PNG draws it.
  await insertVideo(page, frame, { x: 1180, y: 640, w: 320, h: 180 });
  // A map (docs/adr/0073-the-map-element.md): areas, lines and the hatching,
  // height bands and the relief, a picture (docs/adr/0079-map-topography.md).
  const map = await insertMap(page, {
    parent: frame,
    x: 1020,
    y: 420,
    w: 360,
    h: 203,
    recognition: "eu",
    terrain: true,
    credit: "© The makers of the map",
  });
  // Its names large enough to be read here (docs/adr/0080-names-on-a-map.md), one of
  // them on a colour it could not be read on without a line round its letters.
  await run(page, "galatsa.map/colour-areas", {
    id: map,
    parts: ["c:BBB"],
    fill: "#301010",
  });
  await run(page, "galatsa.map/set-layers", {
    ids: [map],
    entries: { "countryNames/size": 3, "seaNames/size": 3 },
  });
  // An area over a part of it, hatched, with a name in its middle and a line round
  // the letters (docs/adr/0084-areas-on-a-map.md).
  const area = await run(page, "galatsa.shape/insert", {
    kind: "path",
    ...{ x: 1040, y: 440, w: 150, h: 160, parent: frame },
    style: {
      fill: {
        kind: "pattern",
        pattern: "hatch",
        ...{ color: "#a81e1eb3", background: "#a81e1e2e", scale: 7, angle: 135 },
      },
      stroke: "#a81e1e",
      strokeWidth: 2,
    },
    params: {
      nodes: [
        {
          closed: true,
          points: [
            { x: 0, y: 0.1 },
            { x: 0.8, y: 0 },
            { x: 1, y: 0.9 },
            { x: 0.1, y: 1 },
          ],
        },
      ],
    },
  });
  await run(page, "galatsa.shape/write-name", { ids: [area] });
  await page.keyboard.type("Riket");
  await page.keyboard.press("Escape");
  await run(page, "galatsa.routes/add-stops-from-elements", { ids: [frame] });
}

/**
 * Imports the test video (fixtures/media) and puts it at a place in a frame:
 * the import's element, sized to the view, goes, and one of the same asset
 * is inserted where asked.
 */
async function insertVideo(
  page: Page,
  parent: string,
  rect: { x: number; y: number; w: number; h: number },
): Promise<string> {
  const bytes = [...readFileSync(new URL("./fixtures/media/clip.webm", import.meta.url))];
  return page.evaluate(
    async ([b, p, r]) => {
      const editor = (
        window as unknown as {
          galatsaDev: {
            editor(): DevEditor & {
              importing: boolean;
              live: { get(id: string): { type: string } | undefined };
              scene: {
                element(id: string): { data: Record<string, unknown> } | undefined;
              };
              doc: { getMap(name: string): { get(key: string): unknown } };
            };
          };
        }
      ).galatsaDev.editor();
      const before = new Set(editor.live.ids());
      await editor.importFiles([
        new File([new Uint8Array(b as number[])], "clip.webm", { type: "video/webm" }),
      ]);
      for (let i = 0; i < 200 && editor.importing; i++)
        await new Promise((done) => setTimeout(done, 50));
      const imported = [...editor.live.ids()].find(
        (i) => !before.has(i) && editor.live.get(i)?.type === "galatsa.media/video",
      );
      if (imported === undefined) throw new Error("No video imported");
      const asset = editor.scene.element(imported)!.data["asset"] as string;
      const info = editor.doc.getMap("assets").get(asset);
      const placed = editor.run("galatsa.media/insert", {
        kind: "video",
        asset,
        info,
        parent: p,
        ...(r as object),
      });
      if (!placed.ok) throw new Error("No video inserted");
      if (!editor.run("galatsa.basics/delete", { ids: [imported] }).ok)
        throw new Error("Not deleted");
      return placed.value as string;
    },
    [bytes, parent, rect] as const,
  );
}

test("an SVG of a slide is the PNG of it, drawn as vectors", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(saveOverPrivateFiles);
  await page.goto(PAGE);
  await page.waitForFunction(
    () =>
      Boolean(
        (
          window as unknown as { galatsaDev?: { editor(): unknown } }
        ).galatsaDev?.editor(),
      ),
    null,
    { timeout: 90_000 },
  );
  await scene(page);
  await page.evaluate(() =>
    (window as unknown as { galatsaDev: { editor(): DevEditor } }).galatsaDev
      .editor()
      .services.selection.set([]),
  );

  const png = await exportSlide(page, testInfo, "PNG image", "slide.png");
  const svg = await exportSlide(page, testInfo, "SVG drawing", "slide.svg");
  const size = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  expect(size.width).toBe(WIDTH);
  const text = svg.toString("utf8");
  expect(text).toMatch(new RegExp(`<svg [^>]*width="${WIDTH}" height="${size.height}"`));
  // Text is text, with its font embedded; the image file is embedded.
  expect(text).toContain("Καλημέρα");
  // The word in its own size is drawn half as large again: the size of a
  // text in the file is its font size times the scale of its matrix.
  const drawnSize = (word: string): number => {
    const tag = new RegExp(
      `<text [^>]*transform="matrix\\(([^)]*)\\)"[^>]*font-size="([\\d.]+)"[^>]*>${word}</text>`,
    ).exec(text);
    expect(tag, word).not.toBeNull();
    const [a, b] = tag![1]!.split(" ").map(Number);
    return Number(tag![2]) * Math.hypot(a!, b!);
  };
  expect(drawnSize("Galatsa") / drawnSize("Καλημέρα,")).toBeCloseTo(1.5, 1);
  expect(text).toContain("Sommer");
  expect(text).toContain("@font-face");
  expect(text).toContain("data:image/png;base64,");
  // The names on the map are text too, over the line round their letters, where they
  // have one, that is not read out.
  const tagsOf = (words: RegExp): string[] =>
    [...text.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)]
      .filter(([, , said]) => words.test(said!))
      .map(([, attributes]) => attributes!);
  expect(tagsOf(/^A-?land$/)).toHaveLength(1);
  const [under, over, ...more] = tagsOf(/^B-?land$/);
  expect(under).toMatch(/aria-hidden="true" fill="none" stroke="#[0-9a-f]{6}"/);
  expect(over).not.toContain("stroke");
  expect(more).toEqual([]);
  // Where its data comes from, and its scale, are written on it, as text too
  // (docs/adr/0087-drawing-fine-maps.md).
  for (const [words, colour] of [
    [/^© The makers of the map$/, CREDIT_COLOUR],
    [/^\d+ km$/, SCALE_COLOUR],
  ] as const) {
    const [, letters, ...none] = tagsOf(words);
    expect(letters).toContain(`fill="${colour}"`);
    expect(none).toEqual([]);
    expect(await nearestTo(page, png, colour)).toBeLessThan(40);
  }
  // The map is paths in its own colours, thinned to the size of the picture.
  for (const { colour } of [MAP_COLOURS.sea, TERRAIN_COLOURS.plain])
    expect(text).toContain(colour);
  // The image file, the video's still picture and the map's relief.
  expect(text.match(/<image\b/g)?.length ?? 0).toBeGreaterThanOrEqual(3);

  const share = await differingShare(
    page,
    [
      { bytes: png, mediaType: "image/png" },
      { bytes: svg, mediaType: "image/svg+xml" },
    ],
    size,
    0.1,
  );
  testInfo.annotations.push({ type: "differing share", description: share.toFixed(4) });
  expect(share).toBeLessThan(MOST_DIFFERING);
});
