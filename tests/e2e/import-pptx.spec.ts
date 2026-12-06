// SPDX-License-Identifier: GPL-3.0-or-later

// The PowerPoint importer in a real browser (docs/adr/0055-import-powerpoint.md,
// docs/adr/0056-import-powerpoint-shapes-and-tables.md),
// on the editor's development page with an empty document:
//
// - a file of ten slides becomes ten frames with their titles, texts, a
//   cropped picture, a table, a shape and a chart as a marked box, and a path
//   through them in order with the notes, as one undo step, without a request
//   outside the page's own server; the texts' heights and line breaking are
//   fitted where they are pasted;
// - what the import changed or left out is listed in the report, by slide;
// - an older .ppt file is told, and nothing is inserted.
//
// The file is written here, laid out as PowerPoint writes it: the slides'
// placeholders take their place from the master. Runs in "chromium",
// "editor-firefox" and "editor-webkit".

import { deflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { WEB_PORT } from "./playwright.config.ts";

const ORIGIN = `http://localhost:${WEB_PORT}`;
const URL = `${ORIGIN}/?lang=en&scene=empty`;
const FRAME = "core/frame";
const TEXT = "galatsa.text/text";
const IMAGE = "galatsa.image/image";
const SHAPE = "galatsa.shape/shape";
const TABLE_TYPE = "galatsa.table/table";

interface Editor {
  live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    logicalParentOf(id: string): string | null;
  };
  scene: {
    element(id: string): { type: string; data: Record<string, unknown> } | undefined;
  };
  importing: boolean;
  notice: { message: string } | null;
  undo: { undo(): void };
  importFiles(files: File[]): Promise<boolean>;
  doc: { getMap(name: string): { toJSON(): Record<string, unknown> } };
}

interface Dev {
  galatsaDev: { ready: Promise<unknown>; editor(): Editor | null };
}

// ---------------------------------------------------------------------------
// Writing the file
// ---------------------------------------------------------------------------

/** A PNG of one colour, written by hand. */
function png(width: number, height: number, rgb: [number, number, number]): Uint8Array {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const b of bytes) c = table[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) rows.set(rgb, y * (width * 3 + 1) + 1 + x * 3);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(rows)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function rels(entries: [string, string, string][]): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    entries
      .map(
        ([id, type, target]) =>
          `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`,
      )
      .join("") +
    "</Relationships>"
  );
}

const TREE_START =
  '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';

function placeholder(id: number, ph: string, xfrm: string, body: string): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Placeholder ${id}"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr>` +
    `<p:spPr>${xfrm}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${body}</p:txBody></p:sp>`
  );
}

const para = (text: string, props = "") =>
  `<a:p><a:r><a:rPr lang="en-GB"${props}/><a:t>${text}</a:t></a:r></a:p>`;

/** A table in PowerPoint's default style, two by two. */
const TABLE =
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
  `<p:xfrm><a:off x="1000000" y="3000000"/><a:ext cx="6000000" cy="740000"/></p:xfrm>` +
  `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl>` +
  `<a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr>` +
  `<a:tblGrid><a:gridCol w="3000000"/><a:gridCol w="3000000"/></a:tblGrid>` +
  ["Name", "Count", "Apples", "3"]
    .reduce<string[]>((rows, text, i) => {
      const cell = `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-GB"/><a:t>${text}</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>`;
      if (i % 2 === 0) rows.push(cell);
      else rows[rows.length - 1] += cell;
      return rows;
    }, [])
    .map((cells) => `<a:tr h="370000">${cells}</a:tr>`)
    .join("") +
  `</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;

/** An ellipse filled red. */
const ELLIPSE =
  `<p:sp><p:nvSpPr><p:cNvPr id="6" name="Oval"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
  `<p:spPr><a:xfrm><a:off x="8000000" y="3000000"/><a:ext cx="2000000" cy="1000000"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>` +
  `<a:solidFill><a:srgbClr val="DC2626"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="7F1D1D"/></a:solidFill></a:ln></p:spPr></p:sp>`;

/** A chart, which the importer keeps as a marked box with its name. */
const CHART =
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="7" name="Chart 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
  `<p:xfrm><a:off x="1000000" y="3000000"/><a:ext cx="4000000" cy="2000000"/></p:xfrm>` +
  `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>`;

/** Ten slides: a title and a body text each, a cropped picture on the third, notes on the first. */
function writePptx(): Buffer {
  const files: { [name: string]: Uint8Array } = {};
  const put = (name: string, text: string) => (files[name] = strToU8(text));
  const count = 10;
  put(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
  );
  put("_rels/.rels", rels([["rId1", "officeDocument", "ppt/presentation.xml"]]));
  put(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8"?><p:presentation ${NS}><p:sldIdLst>` +
      Array.from(
        { length: count },
        (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 10}"/>`,
      ).join("") +
      `</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
  );
  put(
    "ppt/_rels/presentation.xml.rels",
    rels(
      Array.from({ length: count }, (_, i): [string, string, string] => [
        `rId${i + 10}`,
        "slide",
        `slides/slide${i + 1}.xml`,
      ]),
    ),
  );
  put(
    "ppt/theme/theme1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><a:theme ${NS}><a:themeElements><a:clrScheme name="T"><a:dk1><a:srgbClr val="1F2937"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1></a:clrScheme>` +
      `<a:fontScheme name="T"><a:majorFont><a:latin typeface="Calibri Light"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`,
  );
  put(
    "ppt/slideMasters/slideMaster1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${TREE_START}` +
      placeholder(
        2,
        '<p:ph type="title"/>',
        '<a:xfrm><a:off x="838200" y="365125"/><a:ext cx="10515600" cy="1325563"/></a:xfrm>',
        "<a:p/>",
      ) +
      placeholder(
        3,
        '<p:ph type="body" idx="1"/>',
        '<a:xfrm><a:off x="838200" y="1825625"/><a:ext cx="10515600" cy="4351338"/></a:xfrm>',
        "<a:p/>",
      ) +
      `</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2"/><p:txStyles>` +
      `<p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle>` +
      `<p:bodyStyle><a:lvl1pPr><a:buChar char="•"/><a:defRPr sz="2800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:bodyStyle>` +
      `</p:txStyles></p:sldMaster>`,
  );
  put(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    rels([["rId1", "theme", "../theme/theme1.xml"]]),
  );
  put(
    "ppt/slideLayouts/slideLayout1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><p:sldLayout ${NS}><p:cSld>${TREE_START}` +
      placeholder(2, '<p:ph type="title"/>', "", "<a:p/>") +
      placeholder(3, '<p:ph idx="1"/>', "", "<a:p/>") +
      `</p:spTree></p:cSld></p:sldLayout>`,
  );
  put(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]),
  );
  files["ppt/media/image1.png"] = png(80, 60, [37, 99, 235]);
  for (let n = 1; n <= count; n++) {
    const picture =
      n === 3
        ? `<p:pic><p:nvPicPr><p:cNvPr id="4" name="Blue"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:srcRect l="25000" r="25000"/><a:stretch/></p:blipFill>` +
          `<p:spPr><a:xfrm><a:off x="6000000" y="3000000"/><a:ext cx="2000000" cy="3000000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr></p:pic>`
        : "";
    put(
      `ppt/slides/slide${n}.xml`,
      `<?xml version="1.0" encoding="UTF-8"?><p:sld ${NS}><p:cSld>${TREE_START}` +
        placeholder(2, '<p:ph type="title"/>', "", para(`Slide ${n}`)) +
        placeholder(
          3,
          '<p:ph idx="1"/>',
          "",
          para(
            `Point one of slide ${n}, long enough to wrap onto a second line in its box when it is laid out`,
          ) + para("Point two", ' b="1"'),
        ) +
        picture +
        (n === 2 ? TABLE : "") +
        (n === 4 ? ELLIPSE : "") +
        (n === 5 ? CHART : "") +
        `</p:spTree></p:cSld></p:sld>`,
    );
    const slideRels: [string, string, string][] = [
      ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
    ];
    if (n === 3) slideRels.push(["rId2", "image", "../media/image1.png"]);
    if (n === 1) {
      slideRels.push(["rId3", "notesSlide", "../notesSlides/notesSlide1.xml"]);
      put(
        "ppt/notesSlides/notesSlide1.xml",
        `<?xml version="1.0" encoding="UTF-8"?><p:notes ${NS}><p:cSld>${TREE_START}` +
          placeholder(2, '<p:ph type="body" idx="1"/>', "", para("Say hello first.")) +
          `</p:spTree></p:cSld></p:notes>`,
      );
    }
    put(`ppt/slides/_rels/slide${n}.xml.rels`, rels(slideRels));
  }
  return Buffer.from(zipSync(files));
}

// ---------------------------------------------------------------------------
// In the page
// ---------------------------------------------------------------------------

async function start(page: Page): Promise<void> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(URL);
  await page.evaluate(async () => {
    await (window as unknown as Dev).galatsaDev.ready;
  });
  await page.waitForFunction(
    () => (window as unknown as Dev).galatsaDev.editor() !== null,
  );
  expect(errors).toEqual([]);
}

async function importFile(page: Page, name: string, bytes: Buffer): Promise<void> {
  await page.evaluate(
    ({ name, base64 }) => {
      const binary = atob(base64);
      const data = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
      void (window as unknown as Dev).galatsaDev
        .editor()!
        .importFiles([new File([data], name, { type: "" })]);
    },
    { name, base64: bytes.toString("base64") },
  );
}

interface Seen {
  frames: {
    id: string;
    name: string;
    children: { type: string; data: Record<string, unknown> }[];
  }[];
  routes: number;
}

async function seen(page: Page): Promise<Seen> {
  return page.evaluate(
    ({ FRAME }) => {
      const editor = (window as unknown as Dev).galatsaDev.editor()!;
      const ids = [...editor.live.ids()].filter((id) => !editor.live.isGone(id));
      const elements = editor.doc.getMap("elements").toJSON() as Record<
        string,
        { name: string }
      >;
      return {
        frames: ids
          .filter((id) => editor.scene.element(id)?.type === FRAME)
          .map((id) => ({
            id,
            name: elements[id]!.name,
            children: ids
              .filter((child) => editor.live.logicalParentOf(child) === id)
              .map((child) => {
                const element = editor.scene.element(child)!;
                return { type: element.type, data: element.data };
              }),
          })),
        // A route undone is marked deleted, not taken out of the map.
        routes: Object.values(
          editor.doc.getMap("routes").toJSON() as Record<string, { deleted?: object }>,
        ).filter((route) => Object.keys(route.deleted ?? {}).length === 0).length,
      };
    },
    { FRAME },
  );
}

test("ten slides become ten frames with their texts and picture, and a path, as one undo step", async ({
  page,
}) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (!url.startsWith(`${ORIGIN}/`) && !/^(data|blob):/.test(url)) outside.push(url);
  });
  await start(page);
  await importFile(page, "Lecture.pptx", writePptx());
  await expect
    .poll(async () => (await seen(page)).frames.length, { timeout: 30_000 })
    .toBe(10);
  await page.waitForFunction(
    () => !(window as unknown as Dev).galatsaDev.editor()!.importing,
  );

  const { frames } = await seen(page);
  // Each frame has its title and body text (the fifth also its chart's name);
  // the third its picture, cropped to its middle half.
  for (const frame of frames) {
    const texts = frame.children.filter((c) => c.type === TEXT);
    expect(texts).toHaveLength(frame.name === "Slide 5" ? 3 : 2);
    // Fitted where it was pasted: the line breaking is stored with the text.
    for (const text of texts) expect(text.data["layout"]).toBeDefined();
  }
  const third = frames.find((f) => f.name === "Slide 3")!;
  const picture = third.children.find((c) => c.type === IMAGE)!;
  expect(picture.data["crop"]).toEqual({ x: 20, y: 0, w: 40, h: 60 });
  // The table, the shape and the chart's marked box.
  const second = frames.find((f) => f.name === "Slide 2")!;
  expect(second.children.filter((c) => c.type === TABLE_TYPE)).toHaveLength(1);
  const fourth = frames.find((f) => f.name === "Slide 4")!;
  const oval = fourth.children.find((c) => c.type === SHAPE)!;
  expect(oval.data["kind"]).toBe("ellipse");
  expect(oval.data["fill"]).toBe("#dc2626");
  const fifth = frames.find((f) => f.name === "Slide 5")!;
  expect(fifth.children.filter((c) => c.type === SHAPE)).toHaveLength(1);

  // The path, named after the file, through the slides in order, with the notes.
  const route = await page.evaluate(() => {
    const doc = (window as unknown as Dev).galatsaDev.editor()!.doc;
    const routes = doc.getMap("routes").toJSON() as Record<
      string,
      { name: string; entries: Record<string, { stop: string; order: string }> }
    >;
    const stops = doc.getMap("stops").toJSON() as Record<
      string,
      { view: { element: string }; notes: string }
    >;
    const elements = doc.getMap("elements").toJSON() as Record<string, { name: string }>;
    const [only] = Object.values(routes);
    const ordered = Object.values(only!.entries)
      .sort((a, b) => (a.order < b.order ? -1 : 1))
      .map((e) => stops[e.stop]!);
    return {
      name: only!.name,
      names: ordered.map((s) => elements[s.view.element]!.name),
      notes: ordered[0]!.notes,
    };
  });
  expect(route).toEqual({
    name: "Lecture",
    names: Array.from({ length: 10 }, (_, i) => `Slide ${i + 1}`),
    notes: "Say hello first.",
  });

  // The report lists the fonts that were stood in for, and the chart left out, by slide.
  const report = page.locator('[data-id="import-report"]');
  await expect(report).toBeVisible();
  await expect(report).toContainText("Calibri");
  await expect(report).toContainText("Charts");
  await expect(report).toContainText("(slide 5)");
  await report.getByRole("button").click();
  await expect(report).toBeHidden();
  expect(outside).toEqual([]);

  // One undo step takes it all away.
  await page.evaluate(() => (window as unknown as Dev).galatsaDev.editor()!.undo.undo());
  expect(await seen(page)).toEqual({ frames: [], routes: 0 });
});

test("an older .ppt file is told, and nothing is inserted", async ({ page }) => {
  await start(page);
  const compound = Buffer.from([
    0xd0,
    0xcf,
    0x11,
    0xe0,
    0xa1,
    0xb1,
    0x1a,
    0xe1,
    ...new Array(504).fill(0),
  ]);
  await importFile(page, "Old.ppt", compound);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as Dev).galatsaDev.editor()!.notice?.message ?? null,
      ),
    )
    .toBe("galatsa.pptx:notice.old-format");
  await expect(page.getByRole("alert")).toContainText("save it as .pptx");
  expect((await seen(page)).frames).toEqual([]);
});
