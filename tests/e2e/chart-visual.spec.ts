// SPDX-License-Identifier: GPL-3.0-or-later

// Pictures of charts as the canvas draws them (docs/adr/0050-charts.md),
// made from data as the shape gallery's are (docs/adr/0010) and compared
// with the stored pictures, chart-visual.spec.ts-snapshots/<name>-<project>-<platform>.png:
//
// - chart-kinds: bars, stacked bars, lines with a gap, and a pie, with a
//   title and a legend;
// - chart-options: negative values with the axis's ends set and no
//   gridlines, values written in the Norwegian format with one decimal, a
//   series' own colour, an empty bar chart and an empty pie, one category,
//   and 200 categories.
//
// As drawn-text-visual.spec.ts: the program's own fonts, the pixels from
// the canvas, pictures for Chromium and Firefox on Linux only (README.md,
// "Pictures"); new ones are made with --update-snapshots=missing, looked at
// and checked in.

import { expect, test, type Page } from "@playwright/test";
import { frames, openEmpty, type Dev, type DevEditor } from "./text-support.ts";

interface Editor extends DevEditor {
  screen: { width: number; height: number };
}

async function run(page: Page, command: string, args?: unknown): Promise<string> {
  return page.evaluate(
    ([id, a]) => {
      const outcome = ((window as unknown as Dev).galatsaDev.editor() as Editor).run(
        id,
        a,
      );
      if (!outcome.ok) throw new Error(`${id} refused`);
      return outcome.value as string;
    },
    [command, args] as const,
  );
}

interface Sheet {
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
  truncated: false;
}

const W = 340;
const H = 220;

/** A chart at a place of a grid of two columns, with its keys set. */
async function chart(
  page: Page,
  at: number,
  sheet: Sheet,
  keys: Record<string, unknown> = {},
  kind = "bar",
): Promise<string> {
  const id = await run(page, "galatsa.chart/insert", {
    x: (at % 2) * (W + 20),
    y: Math.floor(at / 2) * (H + 20),
    w: W,
    h: H,
    scale: 0.5,
    kind,
    sheet,
  });
  for (const [key, value] of Object.entries(keys))
    await run(page, "galatsa.chart/set", { ids: [id], key, value });
  return id;
}

async function canvasPng(page: Page): Promise<Buffer> {
  await page.evaluate(() => {
    const editor = (window as unknown as Dev).galatsaDev.editor() as Editor;
    editor.services.selection.set([]);
    editor.renderer.setOverlay(null);
  });
  await page.evaluate(() => document.fonts.ready);
  await frames(page);
  const data = await page.evaluate(() =>
    document
      .querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!
      .toDataURL("image/png")
      .replace(/^data:image\/png;base64,/, ""),
  );
  return Buffer.from(data, "base64");
}

/** The camera on the grid's rows from `row` on, so they fill the canvas. */
async function look(page: Page, rows: number, from = 0): Promise<void> {
  await page.evaluate(
    ([r, f, w, h]) => {
      const editor = (window as unknown as Dev).galatsaDev.editor() as Editor;
      const { width, height } = editor.screen;
      const gridW = 2 * w + 20;
      const gridH = r * (h + 20);
      const zoom = Math.min(width / (gridW + 40), height / (gridH + 40));
      editor.services.camera.set({
        space: null,
        cx: gridW / 2,
        cy: f * (h + 20) + gridH / 2,
        zoom,
      });
    },
    [rows, from, W, H] as const,
  );
}

const SAME = { threshold: 0.01, maxDiffPixels: 16 };

const MONTHS: Sheet = {
  categories: ["Jan", "Feb", "Mar", "Apr", "Mai"],
  series: [
    { name: "Oslo", values: [49, 36, 47, 41, 53] },
    { name: "Bergen", values: [190, 152, 170, 114, 106] },
    { name: "Tromsø", values: [101, 86, 83, 61, 49] },
  ],
  truncated: false,
};

test("pictures of charts: each kind, and each option", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = await openEmpty(page);

  // The kinds.
  await chart(page, 0, MONTHS, { title: "Nedbør (mm)" });
  await chart(page, 1, MONTHS, { title: "Stablet", stacked: true });
  await chart(
    page,
    2,
    {
      ...MONTHS,
      series: [MONTHS.series[0]!, { name: "Bergen", values: [190, 152, null, 114, 106] }],
    },
    { title: "Linjer med et hull" },
    "line",
  );
  await chart(
    page,
    3,
    {
      categories: ["Buss", "Bane", "Sykkel", "Gange", "Bil"],
      series: [{ name: "Reiser", values: [32, 21, 9, 14, 24] }],
      truncated: false,
    },
    { title: "Kake", valueLabels: true },
    "pie",
  );
  await look(page, 2);
  expect(await canvasPng(page)).toMatchSnapshot("chart-kinds.png", SAME);

  // The options, under the kinds.
  await chart(
    page,
    4,
    {
      categories: ["2022", "2023", "2024", "2025"],
      series: [
        { name: "Resultat", values: [-12.5, 4, -3, 18] },
        { name: "Mål", values: [5, 5, 5, 5] },
      ],
      truncated: false,
    },
    {
      title: "Aksen fra -15 til 20, uten rutenett",
      axisMin: -15,
      axisMax: 20,
      gridlines: false,
      "color.2": "#94a3b8",
    },
  );
  await chart(
    page,
    5,
    {
      categories: ["Q1", "Q2", "Q3"],
      series: [{ name: "Salg", values: [1234.5, 2500, 980.25] }],
      truncated: false,
    },
    {
      title: "Tall på grafen, norsk format",
      valueLabels: true,
      decimal: ",",
      group: " ",
      decimals: 1,
      legend: false,
    },
  );
  await chart(
    page,
    6,
    { categories: [], series: [], truncated: false },
    { title: "Tom" },
  );
  await chart(
    page,
    7,
    { categories: [], series: [], truncated: false },
    { title: "Tom kake" },
    "pie",
  );
  await chart(
    page,
    8,
    { categories: ["Alene"], series: [{ name: "Én", values: [3] }], truncated: false },
    { title: "Én kategori" },
  );
  const many = Array.from({ length: 200 }, (_, i) => `Dag ${i + 1}`);
  await chart(
    page,
    9,
    {
      categories: many,
      series: [
        {
          name: "Måling",
          values: many.map((_, i) => Math.round(50 + 40 * Math.sin(i / 9))),
        },
      ],
      truncated: false,
    },
    { title: "200 kategorier", legend: false },
    "line",
  );
  await look(page, 3, 2);
  expect(await canvasPng(page)).toMatchSnapshot("chart-options.png", SAME);
  expect(errors).toEqual([]);
});
