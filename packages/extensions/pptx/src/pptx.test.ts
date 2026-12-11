// SPDX-License-Identifier: GPL-3.0-or-later

// The PowerPoint importer on files the tests build, laid out as PowerPoint
// writes them (below): slides become frames with their texts and pictures
// and a path through them with the notes; placeholders take their place and
// look from the layout and the master; what is left out is told; a cancel
// stops between slides; a hostile archive, an older .ppt file and a damaged
// file are told. Importing into the program is tested in the browsers
// (tests/e2e/import-pptx.spec.ts).

import type { AssetId, AssetInfo, Element, Fragment } from "@galatsa/core";
import { FRAME_TYPE } from "@galatsa/core";
import {
  CancelledError,
  type Cancellation,
  type ImportContext,
  type Notice,
} from "@galatsa/extension-api/editing";
import { IMAGE_TYPE } from "@galatsa/extension-image";
import { readShape, SHAPE_TYPE, shapeKinds } from "@galatsa/extension-shape";
import { parseXml } from "@galatsa/extension-svg/xml";
import { TABLE_TYPE } from "@galatsa/extension-table";
import { TEXT_TYPE } from "@galatsa/extension-text";
import { readColor } from "./theme.ts";
import { readFragment } from "@galatsa/extension-basics";
import { describe, expect, it } from "vitest";
import { isPptx, pptxImporter } from "./index.ts";
import { familyOf } from "./fonts.ts";
import { resolveTarget } from "./package.ts";
// Builds small PowerPoint files for the tests, laid out as PowerPoint writes
// them: placeholders on the slides without a place of their own (they take
// it from the layout, or from the master where the layout has none), colours
// and fonts from the theme, a body style on the master with bullets, notes
// pages, pictures with crops and turns. Only what the importer reads is
// written; PowerPoint writes much more.

import { strToU8, zipSync } from "fflate";

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

/** A PNG's first bytes: its signature and header, enough for its size to be read. */
function pngHead(width: number, height: number, tag = 0): Uint8Array {
  const b = new Uint8Array(33 + tag);
  b.set([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
  ]);
  const view = new DataView(b.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  b[24] = 8;
  b[25] = 6;
  return b;
}

interface BuiltSlide {
  /** The shapes of the slide's tree, as XML. */
  readonly shapes: string;
  readonly notes?: string;
  readonly background?: string;
  readonly hidden?: boolean;
  /** Relationships of the slide: id to target (relative to ppt/slides/). */
  readonly rels?: { readonly [id: string]: string };
  /** The layout to use (1, the title and body layout, or 2, the title-only one). */
  readonly layout?: 1 | 2;
  /** Other relationships of the slide: [id, type, target]. */
  readonly links?: readonly (readonly [string, string, string])[];
  /** The whole background element, in place of `background`. */
  readonly bg?: string;
  /** XML after the slide's shapes (timing, transition). */
  readonly extra?: string;
  /** Attributes of the slide element (showMasterSp="0"). */
  readonly attributes?: string;
}

interface BuildOptions {
  readonly slides: readonly BuiltSlide[];
  /** Extra parts, by name. */
  readonly parts?: { readonly [name: string]: Uint8Array };
  /** Shapes on the master that are not placeholders (a logo). */
  readonly masterShapes?: string;
  readonly width?: number;
  readonly height?: number;
  /** Relationships of the master to images: id to target (relative to ppt/slideMasters/). */
  readonly masterRels?: { readonly [id: string]: string };
  /** The theme's fills and lines (fmtScheme), as XML. */
  readonly format?: string;
  /** The table styles part, as XML. */
  readonly tableStyles?: string;
}

function rels(entries: readonly [string, string, string][]): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${RELS_NS}">` +
    entries
      .map(
        ([id, type, target]) =>
          `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`,
      )
      .join("") +
    "</Relationships>"
  );
}

const theme = (
  format = "",
) => `<?xml version="1.0" encoding="UTF-8"?><a:theme ${NS} name="Test"><a:themeElements>
<a:clrScheme name="Test"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
<a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1>
<a:accent2><a:srgbClr val="ED7D31"/></a:accent2></a:clrScheme>
<a:fontScheme name="Test"><a:majorFont><a:latin typeface="Calibri Light"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme>
${format}</a:themeElements></a:theme>`;

/** A placeholder shape: `xfrm` given only where the part has a place of its own. */
function placeholder(options: {
  readonly id: number;
  readonly type?: string;
  readonly idx?: number;
  readonly box?: readonly [number, number, number, number];
  readonly body?: string;
  readonly bodyPr?: string;
  readonly lstStyle?: string;
}): string {
  const ph =
    `<p:ph${options.type !== undefined ? ` type="${options.type}"` : ""}` +
    `${options.idx !== undefined ? ` idx="${options.idx}"` : ""}/>`;
  const xfrm =
    options.box === undefined
      ? ""
      : `<a:xfrm><a:off x="${options.box[0]}" y="${options.box[1]}"/><a:ext cx="${options.box[2]}" cy="${options.box[3]}"/></a:xfrm>`;
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${options.id}" name="Placeholder ${options.id}"/><p:cNvSpPr/>` +
    `<p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${xfrm}</p:spPr>` +
    `<p:txBody>${options.bodyPr ?? "<a:bodyPr/>"}${options.lstStyle ?? "<a:lstStyle/>"}${options.body ?? "<a:p/>"}</p:txBody></p:sp>`
  );
}

/** A paragraph of runs: [text, rPr attributes and children]. */
function para(runs: readonly (string | readonly [string, string])[], pPr = ""): string {
  return (
    `<a:p>${pPr}` +
    runs
      .map((run) => {
        if (run === "\n") return "<a:br/>";
        const [t, props] = typeof run === "string" ? [run, ""] : run;
        const attributes = props.match(/^[^<]*/)![0];
        const inner = props.slice(attributes.length);
        return `<a:r><a:rPr lang="nb-NO"${attributes ? ` ${attributes}` : ""}>${inner}</a:rPr><a:t>${t}</a:t></a:r>`;
      })
      .join("") +
    "</a:p>"
  );
}

/** A picture shape. */
function picture(options: {
  readonly id: number;
  readonly embed: string;
  readonly box: readonly [number, number, number, number];
  readonly rot?: number;
  readonly srcRect?: string;
  readonly name?: string;
}): string {
  const [x, y, w, h] = options.box;
  return (
    `<p:pic><p:nvPicPr><p:cNvPr id="${options.id}" name="${options.name ?? `Picture ${options.id}`}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
    `<p:blipFill><a:blip r:embed="${options.embed}"/>${options.srcRect ?? ""}<a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
    `<p:spPr><a:xfrm${options.rot !== undefined ? ` rot="${options.rot}"` : ""}><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
  );
}

/** A text box (not a placeholder). */
function textBox(options: {
  readonly id: number;
  readonly box: readonly [number, number, number, number];
  readonly body: string;
  readonly bodyPr?: string;
  readonly fill?: string;
  readonly rot?: number;
}): string {
  const [x, y, w, h] = options.box;
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${options.id}" name="TextBox ${options.id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm${options.rot !== undefined ? ` rot="${options.rot}"` : ""}><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${options.fill ?? "<a:noFill/>"}</p:spPr>` +
    `<p:txBody>${options.bodyPr ?? '<a:bodyPr wrap="square"/>'}<a:lstStyle/>${options.body}</p:txBody></p:sp>`
  );
}

/** Builds a .pptx file. */
function buildPptx(options: BuildOptions): Uint8Array {
  const width = options.width ?? 12192000;
  const height = options.height ?? 6858000;
  const files: { [name: string]: Uint8Array } = {};
  const put = (name: string, content: string) => (files[name] = strToU8(content));
  const slides = options.slides;

  put(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`,
  );
  put("_rels/.rels", rels([["rId1", "officeDocument", "ppt/presentation.xml"]]));
  put(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8"?><p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
      `<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 10}"/>`).join("")}</p:sldIdLst>` +
      `<p:sldSz cx="${width}" cy="${height}"/><p:defaultTextStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:defaultTextStyle></p:presentation>`,
  );
  put(
    "ppt/_rels/presentation.xml.rels",
    rels([
      ["rId1", "slideMaster", "slideMasters/slideMaster1.xml"],
      ["rId2", "theme", "theme/theme1.xml"],
      ["rId3", "tableStyles", "tableStyles.xml"],
      ...slides.map((_, i): [string, string, string] => [
        `rId${i + 10}`,
        "slide",
        `slides/slide${i + 1}.xml`,
      ]),
    ]),
  );
  put("ppt/theme/theme1.xml", theme(options.format));
  if (options.tableStyles !== undefined) put("ppt/tableStyles.xml", options.tableStyles);
  // The master: the title and body places, and the styles of their text.
  put(
    "ppt/slideMasters/slideMaster1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>` +
      `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
      placeholder({
        id: 2,
        type: "title",
        box: [838200, 365125, 10515600, 1325563],
        bodyPr: '<a:bodyPr anchor="ctr"/>',
      }) +
      placeholder({
        id: 3,
        type: "body",
        idx: 1,
        box: [838200, 1825625, 10515600, 4351338],
        bodyPr: '<a:bodyPr anchor="t"/>',
      }) +
      (options.masterShapes ?? "") +
      `</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2"/>` +
      `<p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="4400"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle>` +
      `<p:bodyStyle><a:lvl1pPr marL="228600" indent="-228600"><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="2800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr>` +
      `<a:lvl2pPr marL="685800" indent="-228600"><a:buChar char="•"/><a:defRPr sz="2400"/></a:lvl2pPr></p:bodyStyle>` +
      `<p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`,
  );
  put(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    rels([
      ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
      ["rId2", "theme", "../theme/theme1.xml"],
      ...Object.entries(options.masterRels ?? {}).map(
        ([id, target]): [string, string, string] => [id, "image", target],
      ),
    ]),
  );
  // Layout 1: title and content, both taking their place from the master;
  // layout 2: a title with a place of its own.
  put(
    "ppt/slideLayouts/slideLayout1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><p:sldLayout ${NS} type="obj"><p:cSld name="Title and Content"><p:spTree>` +
      `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
      placeholder({ id: 2, type: "title" }) +
      placeholder({ id: 3, idx: 1 }) +
      `</p:spTree></p:cSld></p:sldLayout>`,
  );
  put(
    "ppt/slideLayouts/slideLayout2.xml",
    `<?xml version="1.0" encoding="UTF-8"?><p:sldLayout ${NS} type="titleOnly"><p:cSld name="Title Only"><p:spTree>` +
      `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
      placeholder({
        id: 2,
        type: "title",
        box: [838200, 5000000, 10515600, 1000000],
        bodyPr: '<a:bodyPr anchor="b"/>',
      }) +
      `</p:spTree></p:cSld></p:sldLayout>`,
  );
  for (const n of [1, 2])
    put(
      `ppt/slideLayouts/_rels/slideLayout${n}.xml.rels`,
      rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]),
    );

  slides.forEach((slide, i) => {
    const n = i + 1;
    const bg =
      slide.bg !== undefined
        ? slide.bg
        : slide.background === undefined
          ? ""
          : `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${slide.background}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;
    put(
      `ppt/slides/slide${n}.xml`,
      `<?xml version="1.0" encoding="UTF-8"?><p:sld ${NS}${slide.hidden === true ? ' show="0"' : ""}${slide.attributes !== undefined ? ` ${slide.attributes}` : ""}><p:cSld>${bg}<p:spTree>` +
        `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
        slide.shapes +
        `</p:spTree></p:cSld>${slide.extra ?? ""}</p:sld>`,
    );
    const slideRels: [string, string, string][] = [
      ["rIdL", "slideLayout", `../slideLayouts/slideLayout${slide.layout ?? 1}.xml`],
    ];
    for (const [id, target] of Object.entries(slide.rels ?? {}))
      slideRels.push([id, "image", target]);
    for (const link of slide.links ?? []) slideRels.push([...link]);
    if (slide.notes !== undefined) {
      slideRels.push(["rIdN", "notesSlide", `../notesSlides/notesSlide${n}.xml`]);
      put(
        `ppt/notesSlides/notesSlide${n}.xml`,
        `<?xml version="1.0" encoding="UTF-8"?><p:notes ${NS}><p:cSld><p:spTree>` +
          `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
          placeholder({ id: 2, type: "sldImg" }) +
          placeholder({
            id: 3,
            type: "body",
            idx: 1,
            body: slide.notes
              .split("\n")
              .map((line) => para([line]))
              .join(""),
          }) +
          placeholder({ id: 4, type: "sldNum", idx: 5, body: para(["7"]) }) +
          `</p:spTree></p:cSld></p:notes>`,
      );
    }
    put(`ppt/slides/_rels/slide${n}.xml.rels`, rels(slideRels));
  });
  for (const [name, bytes] of Object.entries(options.parts ?? {})) files[name] = bytes;
  return zipSync(files);
}

// ---------------------------------------------------------------------------
// Importing
// ---------------------------------------------------------------------------

/** The slide size and view of the tests: 16:9 at 13.33 by 7.5 inches, fitted to 800 of 1000. */
const VIEW = { x: 0, y: 0, w: 1000, h: 800 };
const SCALE = (VIEW.w * 0.8) / 12192000;

function context(
  options: { cancelAfter?: number } = {},
): ImportContext & { puts: number } {
  let cancelled = false;
  const state = { puts: 0 };
  const cancellation: Cancellation = {
    get cancelled() {
      return cancelled;
    },
    onCancel: () => () => {},
  };
  return {
    cancellation,
    view: VIEW,
    get puts() {
      return state.puts;
    },
    progress: () => {},
    assets: {
      async put(content, facts) {
        state.puts++;
        if (options.cancelAfter !== undefined && state.puts >= options.cancelAfter)
          cancelled = true;
        const id = `sha256-${String(content.size).padStart(64, "0")}` as AssetId;
        return { id, info: { ...facts, byteLength: content.size } as AssetInfo };
      },
      get: async () => undefined,
    },
  };
}

async function importFile(
  bytes: Uint8Array,
  name = "Foredrag.pptx",
  ctx: ImportContext = context(),
): Promise<{ fragment: Fragment; notices: readonly Notice[] }> {
  return pptxImporter.read(
    {
      name,
      mediaType: undefined,
      size: bytes.length,
      bytes: async () => bytes,
      async *chunks() {
        yield bytes;
      },
      blob: () => new Blob([bytes as Uint8Array<ArrayBuffer>]),
    },
    ctx,
  );
}

function frames(fragment: Fragment): Element[] {
  return fragment.roots.map((id) => fragment.elements[id]!);
}

function childrenOf(fragment: Fragment, frame: Element): Element[] {
  const id = Object.entries(fragment.elements).find(([, e]) => e === frame)![0];
  return Object.values(fragment.elements).filter((e) => e.parent === id);
}

function textOf(element: Element): string {
  const delta = (element.data["text"] as { delta: { insert: string }[] }).delta;
  return delta.map((d) => d.insert).join("");
}

function keys(notices: readonly Notice[]): string[] {
  return notices.map((n) => String(n.message).replace(/^galatsa\.pptx:/, ""));
}

const title = (text: string, id = 2) =>
  placeholder({ id, type: "title", body: para([text]) });
const body = (paragraphs: string, id = 3) =>
  placeholder({ id, idx: 1, body: paragraphs });

describe("the PowerPoint importer", () => {
  it("takes .pptx files, and .ppt files to say they must be saved as .pptx", () => {
    expect(pptxImporter.fileTypes.flatMap((t) => t.extensions)).toEqual(["pptx", "ppt"]);
    expect(
      isPptx(buildPptx({ slides: [{ shapes: title("A") }] }).subarray(0, 4096)),
    ).toBe(true);
    expect(isPptx(zipSync({ "document.json": strToU8("{}") }))).toBe(false);
    expect(isPptx(strToU8("%PDF-1.7"))).toBe(false);
  });

  it("makes ten slides ten frames, with a path through them in order and the notes", async () => {
    const slides: BuiltSlide[] = Array.from({ length: 10 }, (_, i) => ({
      shapes: title(`Lysbilde ${i + 1}`) + body(para([`Tekst ${i + 1}`])),
      ...(i % 3 === 0 ? { notes: `Notat ${i + 1}\nAndre linje` } : {}),
    }));
    const { fragment } = await importFile(buildPptx({ slides }));
    const all = frames(fragment);
    expect(all).toHaveLength(10);
    expect(all.every((f) => f.type === FRAME_TYPE)).toBe(true);
    expect(all.map((f) => f.name)).toEqual(slides.map((_, i) => `Lysbilde ${i + 1}`));
    const [frame] = all;
    expect((frame as { size: { w: number; h: number } }).size.w).toBeCloseTo(800, 6);
    expect((frame as { size: { w: number; h: number } }).size.h).toBeCloseTo(450, 6);
    const routes = Object.values(fragment.routes);
    expect(routes.map((r) => r.name)).toEqual(["Foredrag"]);
    const entries = Object.values(routes[0]!.entries).sort((a, b) =>
      a.order < b.order ? -1 : 1,
    );
    const shown = entries.map((e) => {
      const stop = fragment.stops[e.stop]!;
      const view = stop.view as { element: string };
      return [
        fragment.elements[view.element]!.name,
        stop.notes.delta.map((d) => d.insert).join(""),
      ];
    });
    expect(shown[0]).toEqual(["Lysbilde 1", "Notat 1\nAndre linje"]);
    expect(shown[1]).toEqual(["Lysbilde 2", ""]);
    expect(shown.map((s) => s[0])).toEqual(slides.map((_, i) => `Lysbilde ${i + 1}`));
    // The paste command reads it cleanly, as it reads what is pasted from elsewhere.
    expect(readFragment(JSON.parse(JSON.stringify(fragment))).problems).toEqual([]);
  });

  it("places a placeholder where its layout or master has it, not in a corner", async () => {
    const { fragment } = await importFile(
      buildPptx({
        slides: [
          { shapes: title("Fra malen") + body(para(["Brødtekst"])) },
          { shapes: title("Fra oppsettet"), layout: 2 },
        ],
      }),
    );
    const [first, second] = frames(fragment);
    const [heading, text] = childrenOf(fragment, first!);
    // The master's title place, inside the default insets, its text in the middle of it.
    expect(heading!.pos.x).toBeCloseTo((838200 + 91440) * SCALE, 6);
    expect(heading!.pos.y).toBeGreaterThan(365125 * SCALE);
    expect(heading!.pos.y).toBeLessThan((365125 + 1325563 / 2) * SCALE);
    expect(heading!.data["style"]).toBe("title");
    expect(text!.pos.x).toBeCloseTo((838200 + 91440) * SCALE, 6);
    expect(text!.pos.y).toBeCloseTo((1825625 + 45720) * SCALE, 6);
    expect(text!.data["style"]).toBe("body");
    // The layout's own place, its text at the bottom of it.
    const [low] = childrenOf(fragment, second!);
    expect(low!.pos.y).toBeGreaterThan((5000000 + 200000) * SCALE);
    expect(low!.pos.y + (low as { size: { h: number } }).size.h).toBeCloseTo(
      (6000000 - 45720) * SCALE,
      6,
    );
  });

  it("keeps bold, italic, colours, sizes, alignment, lists and line breaks", async () => {
    const { fragment, notices } = await importFile(
      buildPptx({
        slides: [
          {
            shapes:
              title("Tittel") +
              body(
                para(["Vanlig ", ["fet", 'b="1"'], " og ", ["kursiv", 'i="1"']]) +
                  para([
                    ["Rød", '<a:solidFill><a:srgbClr val="C00000"/></a:solidFill>'],
                  ]) +
                  para([
                    ["Aksent", '<a:solidFill><a:schemeClr val="accent2"/></a:solidFill>'],
                  ]) +
                  para(["Nivå to"], '<a:pPr lvl="1"/>') +
                  para(["Uten punkt"], "<a:pPr><a:buNone/></a:pPr>") +
                  para(["Første linje", "\n", "andre linje"]),
              ) +
              textBox({
                id: 4,
                box: [1000000, 6000000, 4000000, 500000],
                body: para([["Midtstilt", 'sz="1200"']], '<a:pPr algn="ctr"/>'),
              }),
          },
        ],
      }),
    );
    const [frame] = frames(fragment);
    const [heading, text, box] = childrenOf(fragment, frame!);
    expect(textOf(heading!)).toBe("Tittel\n");
    // The title's 44 pt in Calibri Light, the theme's text colour (black, the title style's own default is not).
    expect(heading!.data["fontSize"]).toBeCloseTo(44 * 12700 * SCALE, 6);
    expect(heading!.data["color"]).toBe("#000000");
    expect(heading!.data["bold"]).toBe(false);
    const delta = (
      text!.data["text"] as { delta: { insert: string; attributes?: object }[] }
    ).delta;
    expect(delta).toContainEqual({ insert: "fet", attributes: { bold: true } });
    expect(delta).toContainEqual({ insert: "kursiv", attributes: { italic: true } });
    expect(delta).toContainEqual({ insert: "Rød", attributes: { color: "#c00000" } });
    expect(delta).toContainEqual({ insert: "Aksent", attributes: { color: "#ed7d31" } });
    expect(textOf(text!)).toBe(
      "Vanlig fet og kursiv\nRød\nAksent\nNivå to\nUten punkt\nFørste linje\nandre linje\n",
    );
    const lists = delta.flatMap((d) =>
      [...d.insert]
        .filter((c) => c === "\n")
        .map(() => (d.attributes as { list?: string } | undefined)?.list),
    );
    // Bullets from the master's body style; none where the paragraph says so;
    // on the first line of a paragraph with a line break.
    expect(lists).toEqual([
      "bullet",
      "bullet",
      "bullet",
      "bullet",
      undefined,
      "bullet",
      undefined,
    ]);
    expect(text!.data["fontSize"]).toBeCloseTo(28 * 12700 * SCALE, 6);
    expect(box!.data["align"]).toBe("center");
    expect(box!.data["fontSize"]).toBeCloseTo(12 * 12700 * SCALE, 6);
    expect(readFragment(JSON.parse(JSON.stringify(fragment))).problems).toEqual([]);
    expect(keys(notices)).toContain("notice.levels");
    // Runs of another size than the box's keep theirs, as a factor of it
    // (docs/adr/0070-character-sizes.md): the second level is 24 pt in 28.
    expect(delta).toContainEqual({ insert: "Nivå to", attributes: { size: 24 / 28 } });
    expect(keys(notices)).not.toContain("notice.sizes");
    expect(
      notices.find((n) => n.message === "galatsa.pptx:notice.fonts-sans")?.values,
    ).toEqual({ name: "Foredrag.pptx", fonts: "Calibri, Calibri Light" });
  });

  it("shrinks text as autofit did, and turns a text box", async () => {
    const { fragment } = await importFile(
      buildPptx({
        slides: [
          {
            shapes:
              placeholder({
                id: 3,
                idx: 1,
                bodyPr: '<a:bodyPr><a:normAutofit fontScale="50000"/></a:bodyPr>',
                body: para(["Halvert"]),
              }) +
              textBox({
                id: 4,
                box: [0, 0, 2000000, 1000000],
                rot: 5400000,
                body: para(["Dreid"]),
              }),
          },
        ],
      }),
    );
    const [frame] = frames(fragment);
    const [shrunk, turned] = childrenOf(fragment, frame!);
    expect(shrunk!.data["fontSize"]).toBeCloseTo(14 * 12700 * SCALE, 6);
    expect((turned as { rot: number }).rot).toBeCloseTo(Math.PI / 2, 9);
  });

  it("brings pictures with their crop and turn, stores each once, and places pictures in groups", async () => {
    const png = pngHead(800, 600);
    const group =
      `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="9" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
      `<p:grpSpPr><a:xfrm><a:off x="6000000" y="1000000"/><a:ext cx="2000000" cy="2000000"/><a:chOff x="0" y="0"/><a:chExt cx="1000000" cy="1000000"/></a:xfrm></p:grpSpPr>` +
      picture({ id: 10, embed: "rId2", box: [500000, 0, 500000, 500000] }) +
      `</p:grpSp>`;
    const ctx = context();
    const { fragment } = await importFile(
      buildPptx({
        slides: [
          {
            shapes:
              picture({
                id: 4,
                embed: "rId2",
                box: [1000000, 1000000, 3000000, 2000000],
                srcRect: '<a:srcRect l="10000" t="25000" r="10000" b="0"/>',
                name: "Bilde",
              }) +
              picture({
                id: 5,
                embed: "rId2",
                box: [0, 0, 1000000, 1000000],
                rot: 1800000,
              }) +
              group,
            rels: { rId2: "../media/image1.png" },
          },
        ],
        parts: { "ppt/media/image1.png": png },
      }),
      "Foredrag.pptx",
      ctx,
    );
    expect(ctx.puts).toBe(1);
    const [frame] = frames(fragment);
    const pictures = childrenOf(fragment, frame!).filter((e) => e.type === IMAGE_TYPE);
    expect(pictures).toHaveLength(3);
    const [cropped, turned, grouped] = pictures;
    expect(cropped!.name).toBe("Bilde");
    expect(cropped!.data["crop"]).toEqual({ x: 80, y: 150, w: 640, h: 450 });
    expect(cropped!.pos.x).toBeCloseTo(1000000 * SCALE, 6);
    expect((cropped as { size: { w: number } }).size.w).toBeCloseTo(3000000 * SCALE, 6);
    expect((turned as { rot: number }).rot).toBeCloseTo(Math.PI / 6, 9);
    // In the group: its child space (0..1 000 000) stretched onto its box at double size.
    expect(grouped!.pos.x).toBeCloseTo(7000000 * SCALE, 6);
    expect(grouped!.pos.y).toBeCloseTo(1000000 * SCALE, 6);
    expect((grouped as { size: { w: number } }).size.w).toBeCloseTo(1000000 * SCALE, 6);
    expect(Object.keys(fragment.assets)).toHaveLength(1);
  });

  it("fills a frame with its slide's background, else the master's", async () => {
    const { fragment } = await importFile(
      buildPptx({
        slides: [
          { shapes: title("Gul"), background: "FFF2CC" },
          { shapes: title("Hvit") },
        ],
      }),
    );
    expect(frames(fragment).map((f) => f.data["fill"])).toEqual(["#fff2cc", "#ffffff"]);
    expect(frames(fragment).map((f) => f.data["style"])).toEqual(["rect", "rect"]);
  });

  it("tells what it leaves out, once for each kind, and leaves hidden slides out of the path", async () => {
    const chart =
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
      `<p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>`;
    const filled = textBox({
      id: 6,
      box: [0, 0, 1000000, 1000000],
      body: para(["I en form"]),
      fill: '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>',
    });
    const emf = picture({ id: 7, embed: "rId3", box: [0, 0, 1000000, 1000000] });
    const { fragment, notices } = await importFile(
      buildPptx({
        slides: [
          {
            shapes: title("En") + chart + filled + emf,
            rels: { rId3: "../media/image2.emf" },
          },
          { shapes: title("To") + chart, hidden: true },
        ],
        parts: { "ppt/media/image2.emf": new Uint8Array([1, 0, 0, 0, 0x6c, 0, 0, 0]) },
      }),
    );
    expect(frames(fragment)).toHaveLength(2);
    const route = Object.values(fragment.routes)[0]!;
    expect(Object.keys(route.entries)).toHaveLength(1);
    const byKey = new Map(
      notices.map((n) => [String(n.message).replace(/^galatsa\.pptx:/, ""), n.values]),
    );
    expect(byKey.get("notice.left-out.charts")).toEqual({
      name: "Foredrag.pptx",
      slides: "1, 2",
      limit: 3000,
    });
    expect(byKey.get("notice.image-format")).toEqual({
      name: "Foredrag.pptx",
      formats: "EMF",
      slides: "1",
    });
    expect(byKey.get("notice.hidden")).toEqual({ name: "Foredrag.pptx", count: 1 });
    // The chart and the EMF picture are marked boxes with their names; the
    // filled box is a shape under its text.
    expect(childrenOf(fragment, frames(fragment)[0]!).map((e) => e.type)).toEqual([
      TEXT_TYPE,
      SHAPE_TYPE,
      TEXT_TYPE,
      SHAPE_TYPE,
      TEXT_TYPE,
      SHAPE_TYPE,
      TEXT_TYPE,
    ]);
  });

  it("gives the frames without a path when every slide is hidden", async () => {
    const { fragment } = await importFile(
      buildPptx({ slides: [{ shapes: title("En"), hidden: true }] }),
    );
    expect(frames(fragment)).toHaveLength(1);
    expect(Object.keys(fragment.routes)).toHaveLength(0);
  });

  it("tells an older or password-protected file, a damaged one, one that is not a presentation, and a hostile archive", async () => {
    const compound = new Uint8Array([
      0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0,
    ]);
    expect(keys((await importFile(compound, "Gammel.ppt")).notices)).toEqual([
      "notice.old-format",
    ]);
    expect(keys((await importFile(strToU8("not a zip"), "Rot.pptx")).notices)).toEqual([
      "notice.damaged",
    ]);
    expect(
      keys((await importFile(zipSync({ "word/document.xml": strToU8("<w/>") }))).notices),
    ).toEqual(["notice.not-pptx"]);
    const hostile = zipSync({
      "../../etc/passwd": strToU8("x"),
      "ppt/presentation.xml": strToU8("<p/>"),
    });
    const result = await importFile(hostile);
    expect(keys(result.notices)).toEqual(["notice.damaged"]);
    expect(result.fragment.roots).toHaveLength(0);
  });

  it("stops when cancelled, giving nothing", async () => {
    const slides: BuiltSlide[] = Array.from({ length: 5 }, (_, i) => ({
      shapes: picture({ id: 4, embed: "rId2", box: [0, 0, 100, 100] }) + title(`S${i}`),
      rels: { rId2: `../media/image${i}.png` },
    }));
    const parts: { [name: string]: Uint8Array } = {};
    for (let i = 0; i < 5; i++) parts[`ppt/media/image${i}.png`] = pngHead(10, 10, i);
    const ctx = context({ cancelAfter: 2 });
    await expect(
      importFile(buildPptx({ slides, parts }), "X.pptx", ctx),
    ).rejects.toBeInstanceOf(CancelledError);
    expect(ctx.puts).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Part 2: shapes, tables, colours, backgrounds and the report (F3-11b)
// ---------------------------------------------------------------------------

/** A shape (not a text box): its geometry, properties and style given as XML. */
function shape(options: {
  readonly id: number;
  readonly box: readonly [number, number, number, number];
  readonly geometry?: string;
  readonly props?: string;
  readonly style?: string;
  readonly xfrm?: string;
  readonly body?: string;
  readonly name?: string;
  readonly connector?: boolean;
}): string {
  const [x, y, w, h] = options.box;
  const tag = options.connector === true ? "cxnSp" : "sp";
  const nv = options.connector === true ? "nvCxnSpPr" : "nvSpPr";
  const cNv = options.connector === true ? "<p:cNvCxnSpPr/>" : "<p:cNvSpPr/>";
  return (
    `<p:${tag}><p:${nv}><p:cNvPr id="${options.id}" name="${options.name ?? `Shape ${options.id}`}"/>${cNv}<p:nvPr/></p:${nv}>` +
    `<p:spPr><a:xfrm${options.xfrm ?? ""}><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>` +
    `${options.geometry ?? '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'}${options.props ?? ""}</p:spPr>` +
    (options.style ?? "") +
    (options.body !== undefined
      ? `<p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/>${options.body}</p:txBody>`
      : "") +
    `</p:${tag}>`
  );
}

const prst = (name: string, adjust = "") =>
  `<a:prstGeom prst="${name}"><a:avLst>${adjust}</a:avLst></a:prstGeom>`;
const gd = (name: string, value: number) => `<a:gd name="${name}" fmla="val ${value}"/>`;
const solid = (hex: string) => `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;

/** The theme's fills and lines as Office's theme has them, shortened. */
const FORMAT =
  `<a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>` +
  `<a:gradFill><a:gsLst><a:gs pos="0"><a:schemeClr val="phClr"><a:lumMod val="110000"/></a:schemeClr></a:gs><a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="50000"/></a:schemeClr></a:gs></a:gsLst><a:lin ang="5400000"/></a:gradFill>` +
  `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>` +
  `<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>` +
  `<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>` +
  `<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>`;

/** The style PowerPoint gives a new shape: accent 1, its line darker, its text light. */
const SHAPE_STYLE =
  `<p:style><a:lnRef idx="2"><a:schemeClr val="accent1"><a:shade val="50000"/></a:schemeClr></a:lnRef>` +
  `<a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef>` +
  `<a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>`;

function byKind(elements: readonly Element[], type: string): Element[] {
  return elements.filter((e) => e.type === type);
}

const box = (e: Element) =>
  e as Element & { size: { w: number; h: number }; rot: number };

/** The paste reads the fragment cleanly, and every shape's data reads without a report. */
function readsCleanly(fragment: Fragment): void {
  expect(readFragment(JSON.parse(JSON.stringify(fragment))).problems).toEqual([]);
  for (const element of Object.values(fragment.elements)) {
    if (element.type !== SHAPE_TYPE) continue;
    const problems: string[] = [];
    readShape(shapeKinds, element.data, (path, problem) =>
      problems.push(`${path}: ${problem}`),
    );
    expect(problems).toEqual([]);
  }
}

describe("colours", () => {
  const colors = {
    theme: {
      colors: new Map([
        ["accent1", "#4472c4"],
        ["accent2", "#ed7d31"],
        ["lt1", "#ffffff"],
      ]),
      major: undefined,
      minor: undefined,
      fills: [],
      lines: [],
      backgrounds: [],
    },
    map: new Map([["bg1", "lt1"]]),
  };
  const color = (xml: string) =>
    readColor(
      parseXml(`<a:x xmlns:a="a">${xml}</a:x>`).root!.children[0] as never,
      colors,
    )?.color;

  // The values were worked out by hand from the standard's rules (ECMA-376
  // part 1, 20.1.2.3): a tint mixes with white and a shade with black in
  // linear light, through the sRGB curve; luminance is changed in HSL. They
  // are the ones Office shows: 4472C4 shaded 50 % is 2F528F
  // (https://github.com/openooxml/betteroffice/pull/1540), ED7D31 shaded 50 %
  // is AE5A21 (https://github.com/eigenpal/docx-editor/pull/1836), and the
  // "lighter" and "darker" colours of its palette.
  it("works out lighter, darker and other variants as Office does", () => {
    const scheme = (variants: string, name = "accent1") =>
      color(`<a:schemeClr val="${name}">${variants}</a:schemeClr>`);
    expect(scheme('<a:shade val="50000"/>')).toBe("#2f528f");
    expect(scheme('<a:shade val="50000"/>', "accent2")).toBe("#ae5a21");
    expect(scheme('<a:tint val="40000"/>')).toBe("#cfd5ea");
    expect(scheme('<a:tint val="20000"/>')).toBe("#e9ebf5");
    expect(scheme("<a:inv/>")).toBe("#f8ebb3");
    // Lighter 80 %, 60 %, 40 %; darker 25 %, 50 %.
    expect(scheme('<a:lumMod val="20000"/><a:lumOff val="80000"/>')).toBe("#dae3f3");
    expect(scheme('<a:lumMod val="40000"/><a:lumOff val="60000"/>')).toBe("#b4c7e7");
    expect(scheme('<a:lumMod val="60000"/><a:lumOff val="40000"/>')).toBe("#8faadc");
    expect(scheme('<a:lumMod val="75000"/>')).toBe("#2f5597");
    expect(scheme('<a:lumMod val="50000"/>')).toBe("#203864");
    expect(scheme('<a:lumMod val="85000"/>', "bg1")).toBe("#d9d9d9");
    // Transparency is kept as the colour's alpha.
    expect(color('<a:srgbClr val="FF0000"><a:alpha val="50000"/></a:srgbClr>')).toBe(
      "#ff000080",
    );
  });
});

describe("shapes", () => {
  it("makes preset shapes our kinds, with their adjustments, and others free shapes or rectangles", async () => {
    const square: [number, number, number, number] = [0, 0, 1000000, 1000000];
    const shapes = [
      shape({
        id: 10,
        box: [0, 0, 2000000, 1000000],
        geometry: prst("roundRect", gd("adj", 25000)),
      }),
      shape({ id: 11, box: square, geometry: prst("ellipse") }),
      shape({ id: 12, box: square, geometry: prst("triangle", gd("adj", 30000)) }),
      shape({ id: 13, box: square, geometry: prst("rtTriangle"), xfrm: ' flipH="1"' }),
      shape({ id: 14, box: square, geometry: prst("star5") }),
      shape({ id: 15, box: [0, 0, 2000000, 1000000], geometry: prst("rightArrow") }),
      shape({ id: 16, box: [0, 0, 1000000, 2000000], geometry: prst("upArrow") }),
      shape({ id: 17, box: square, geometry: prst("diamond") }),
      shape({
        id: 18,
        box: square,
        geometry:
          `<a:custGeom><a:avLst/><a:gdLst><a:gd name="half" fmla="*/ w 1 2"/></a:gdLst><a:pathLst><a:path w="100" h="100">` +
          `<a:moveTo><a:pt x="0" y="50"/></a:moveTo><a:arcTo wR="50" hR="50" stAng="10800000" swAng="10800000"/><a:lnTo><a:pt x="100" y="100"/></a:lnTo><a:lnTo><a:pt x="0" y="100"/></a:lnTo><a:close/></a:path></a:pathLst></a:custGeom>`,
      }),
      shape({ id: 19, box: square, geometry: prst("heart") }),
    ].map((xml) => xml.replace("</p:spPr>", `${solid("FF0000")}</p:spPr>`));
    const { fragment, notices } = await importFile(
      buildPptx({ slides: [{ shapes: shapes.join("") }] }),
    );
    const all = byKind(childrenOf(fragment, frames(fragment)[0]!), SHAPE_TYPE);
    expect(all.map((e) => e.data["kind"])).toEqual([
      "rect",
      "ellipse",
      "triangle",
      "triangle",
      "star",
      "block-arrow",
      "block-arrow",
      "path",
      "path",
      "rect",
    ]);
    const [round, , triangle, right, star, arrow, up, diamond, custom] = all;
    expect(round!.data["cornerRadius"]).toBeCloseTo(250000 * SCALE, 9);
    expect(triangle!.data["apexX"]).toBeCloseTo(0.3, 9);
    // A right triangle flipped left to right has its right angle on the right.
    expect(right!.data["apexX"]).toBe(1);
    expect(star!.data["tips"]).toBe(5);
    expect(star!.data["innerRadius"]).toBeCloseTo(19098 / 50000, 9);
    expect(arrow!.data["shaftWidth"]).toBeCloseTo(0.5, 9);
    expect(arrow!.data["headLength"]).toBeCloseTo(0.25, 9);
    // An arrow up is our arrow to the right turned a quarter back, in a box with its sides swapped.
    expect(box(up!).rot).toBeCloseTo((3 * Math.PI) / 2, 9);
    expect(box(up!).size.w).toBeCloseTo(2000000 * SCALE, 6);
    expect(up!.pos.x).toBeCloseTo(-500000 * SCALE, 6);
    expect((diamond!.data["nodes"] as { points: unknown[] }[])[0]!.points).toHaveLength(
      4,
    );
    // The arc of the custom shape is a half circle of curves, its box fitted to the outline.
    const run = (
      custom!.data["nodes"] as { closed: boolean; points: { in?: unknown }[] }[]
    )[0]!;
    expect(run.closed).toBe(true);
    expect(run.points.some((p) => p.in !== undefined)).toBe(true);
    expect(box(custom!).size.h).toBeCloseTo(1000000 * SCALE, 6);
    expect(all.every((e) => e.data["fill"] === "#ff0000")).toBe(true);
    expect(notices.find((n) => keys([n])[0] === "notice.shapes-unknown")?.values).toEqual(
      {
        name: "Foredrag.pptx",
        shapes: "heart",
        slides: "1",
      },
    );
  });

  it("fills and outlines shapes from their own properties, else from the theme's styles", async () => {
    const shapes =
      shape({
        id: 10,
        box: [0, 0, 1000000, 1000000],
        style: SHAPE_STYLE,
        body: para(["Hei"]),
      }) +
      shape({
        id: 11,
        box: [0, 0, 1000000, 1000000],
        props:
          `<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs><a:gs pos="50000"><a:srgbClr val="00FF00"/></a:gs><a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs></a:gsLst><a:lin ang="5400000"/></a:gradFill>` +
          `<a:ln w="25400"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:prstDash val="dash"/></a:ln>`,
      }) +
      shape({
        id: 12,
        box: [0, 0, 1000000, 1000000],
        props: "<a:noFill/><a:ln><a:noFill/></a:ln>",
        style: SHAPE_STYLE,
      });
    const { fragment, notices } = await importFile(
      buildPptx({ slides: [{ shapes }], format: FORMAT }),
    );
    const children = childrenOf(fragment, frames(fragment)[0]!);
    const [styled, gradient, bare] = byKind(children, SHAPE_TYPE);
    expect(styled!.data["fill"]).toBe("#4472c4");
    expect(styled!.data["stroke"]).toBe("#2f528f");
    expect(styled!.data["strokeWidth"]).toBeCloseTo(12700 * SCALE, 9);
    // Its text has the colour of the style's font reference.
    const text = byKind(children, TEXT_TYPE)[0]!;
    expect(text.data["color"]).toBe("#ffffff");
    // Straight down is 90° in DrawingML and 180° in CSS; three colours become the first and last.
    expect(gradient!.data["fill"]).toEqual({
      kind: "linear",
      from: "#ff0000",
      to: "#0000ff",
      angle: 180,
    });
    expect(gradient!.data["stroke"]).toBe("#000000");
    // A dashed line is dashed (docs/adr/0059), and nothing is told of it.
    expect(gradient!.data["strokeDash"]).toBe("dash");
    expect(styled!.data["strokeDash"]).toBe("solid");
    expect(bare!.data["fill"]).toBe(null);
    expect(bare!.data["stroke"]).toBe(null);
    expect(keys(notices)).toContain("notice.left-out.gradient-stops");
    expect(keys(notices)).not.toContain("notice.left-out.dashes");
  });

  it("draws lines as lines and arrows, and bent connectors as free shapes with their heads", async () => {
    const line =
      '<a:ln w="12700"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:tailEnd type="triangle"/></a:ln>';
    const shapes =
      shape({
        id: 10,
        box: [1000000, 1000000, 2000000, 1000000],
        geometry: prst("straightConnector1"),
        props: line,
        xfrm: ' flipV="1"',
        connector: true,
      }) +
      shape({
        id: 11,
        box: [0, 0, 2000000, 1000000],
        geometry: prst("bentConnector3"),
        props: line,
        connector: true,
      }) +
      shape({
        id: 12,
        box: [0, 0, 2000000, 0],
        geometry: prst("line"),
        props:
          '<a:ln w="12700"><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:ln>',
      });
    const { fragment } = await importFile(buildPptx({ slides: [{ shapes }] }));
    const [arrow, bent, plain] = byKind(
      childrenOf(fragment, frames(fragment)[0]!),
      SHAPE_TYPE,
    );
    // From the bottom-left corner to the top-right one: up and to the right.
    expect(arrow!.data["kind"]).toBe("arrow");
    expect(arrow!.data["endHead"]).toBe("arrow");
    expect(arrow!.data["startHead"]).toBe("none");
    expect(box(arrow!).rot).toBeCloseTo(-Math.atan2(1, 2), 9);
    expect(box(arrow!).size.w).toBeCloseTo(Math.hypot(2000000, 1000000) * SCALE, 6);
    expect(box(arrow!).size.h).toBe(0);
    expect(bent!.data["kind"]).toBe("path");
    const runs = bent!.data["nodes"] as {
      closed: boolean;
      role?: string;
      points: unknown[];
    }[];
    expect(runs[0]!.closed).toBe(false);
    expect(runs[0]!.points).toHaveLength(4);
    expect(runs[1]!.role).toBe("mark");
    expect(bent!.data["fill"]).toBe(null);
    expect(plain!.data["kind"]).toBe("line");
    expect(plain!.data["stroke"]).toBe("#00ff00");
    readsCleanly(fragment);
  });
});

describe("tables", () => {
  const cell = (text: string, extra = "", tcPr = "") =>
    `<a:tc${extra}><a:txBody><a:bodyPr/><a:lstStyle/>${para([text])}</a:txBody>` +
    `<a:tcPr${tcPr === "" ? "/>" : `>${tcPr}</a:tcPr>`}</a:tc>`;
  const merged = (extra: string) =>
    `<a:tc${extra}><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody><a:tcPr/></a:tc>`;
  const table = (
    rows: string,
    props = '<a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr>',
  ) =>
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Tabell 4"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="1000000" y="1000000"/><a:ext cx="6000000" cy="1110000"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl>${props}` +
    `<a:tblGrid><a:gridCol w="3000000"/><a:gridCol w="2000000"/><a:gridCol w="1000000"/></a:tblGrid>${rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  const row = (cells: string, h = 370000) => `<a:tr h="${h}">${cells}</a:tr>`;
  type YMap = { entries: Record<string, unknown> };
  const ordered = (map: YMap) =>
    Object.entries(map.entries)
      .sort((a, b) =>
        (a[1] as { order: string }).order < (b[1] as { order: string }).order ? -1 : 1,
      )
      .map(([id, v]) => ({ id, ...(v as { size: number }) }));

  it("makes a table a table, in PowerPoint's default style, with merged cells and the cells' own look", async () => {
    const rows =
      row(cell("Navn") + cell("Antall") + cell("Pris")) +
      row(
        cell("Epler", ' gridSpan="2"') +
          merged(' hMerge="1"') +
          cell("3", "", solid("FFFF00")),
      ) +
      row(cell("Pærer") + cell("4") + cell("5"));
    const { fragment } = await importFile(
      buildPptx({ slides: [{ shapes: table(rows) }], format: FORMAT }),
    );
    const [element] = byKind(childrenOf(fragment, frames(fragment)[0]!), TABLE_TYPE);
    expect(element).toBeDefined();
    const data = element!.data as unknown as Record<string, YMap>;
    const rowsRead = ordered(data["rows"]!);
    const cols = ordered(data["cols"]!);
    expect(rowsRead).toHaveLength(3);
    expect(cols.map((c) => c.size)).toEqual([0.5, 2 / 6, 1 / 6]);
    expect(rowsRead[0]!.size).toBeCloseTo(370000 * SCALE, 9);
    expect(Object.values(data["merges"]!.entries)).toEqual([
      { r0: rowsRead[1]!.id, c0: cols[0]!.id, r1: rowsRead[1]!.id, c1: cols[1]!.id },
    ]);
    const fill = (r: number, c: number) =>
      data["format"]!.entries[`${rowsRead[r]!.id}:${cols[c]!.id}/fill`];
    // The header row in accent 1, the first band 40 % of it, the second the table's 20 %.
    expect(fill(0, 0)).toBe("#4472c4");
    expect(fill(1, 0)).toBe("#cfd5ea");
    expect(fill(1, 2)).toBe("#ffff00");
    expect(fill(2, 0)).toBe("#e9ebf5");
    const text = (r: number, c: number) =>
      (
        data["cells"]!.entries[`${rowsRead[r]!.id}:${cols[c]!.id}`] as {
          delta: { insert: string; attributes?: object }[];
        }
      ).delta;
    expect(text(0, 0)).toEqual([
      { insert: "Navn", attributes: { color: "#ffffff" } },
      { insert: "\n" },
    ]);
    // The table's text is dark 1 (black), not the program's body text colour.
    expect(text(1, 0)).toEqual([
      { insert: "Epler", attributes: { color: "#000000" } },
      { insert: "\n" },
    ]);
    expect(element!.data["border"]).toEqual({ color: "#ffffff", width: 12700 * SCALE });
    expect(box(element!).size.w).toBeCloseTo(6000000 * SCALE, 6);
    readsCleanly(fragment);
  });

  it("uses the file's own table style, and tells one it does not have", async () => {
    const styles =
      `<?xml version="1.0" encoding="UTF-8"?><a:tblStyleLst ${NS} def="{X}"><a:tblStyle styleId="{X}" styleName="Egen">` +
      `<a:wholeTbl><a:tcTxStyle b="on"><a:srgbClr val="112233"/></a:tcTxStyle><a:tcStyle><a:tcBdr/><a:fill>${solid("ABCDEF")}</a:fill></a:tcStyle></a:wholeTbl></a:tblStyle></a:tblStyleLst>`;
    const rows = row(cell("A") + cell("B") + cell("C"));
    const own = table(rows, "<a:tblPr><a:tableStyleId>{X}</a:tableStyleId></a:tblPr>");
    const missing = table(
      rows,
      "<a:tblPr><a:tableStyleId>{Y}</a:tableStyleId></a:tblPr>",
    );
    const { fragment, notices } = await importFile(
      buildPptx({ slides: [{ shapes: own }, { shapes: missing }], tableStyles: styles }),
    );
    const [first] = byKind(childrenOf(fragment, frames(fragment)[0]!), TABLE_TYPE);
    const data = first!.data as unknown as Record<string, YMap>;
    expect(Object.values(data["format"]!.entries)).toContain("#abcdef");
    const firstCell = Object.values(data["cells"]!.entries)[0] as { delta: unknown };
    expect(firstCell.delta).toEqual([
      { insert: "A", attributes: { bold: true, color: "#112233" } },
      { insert: "\n" },
    ]);
    expect(
      notices.find((n) => keys([n])[0] === "notice.left-out.table-style")?.values,
    ).toMatchObject({ slides: "2" });
  });
});

describe("what the template draws, and backgrounds", () => {
  it("puts the master's own shapes on every slide, under the slide's, unless the slide hides them", async () => {
    const logo = picture({
      id: 20,
      embed: "rIdLogo",
      box: [100, 100, 1000000, 500000],
      name: "Logo",
    });
    const stripe = shape({
      id: 21,
      box: [0, 6000000, 12192000, 858000],
      props: solid("4472C4"),
      name: "Stripe",
    });
    const { fragment } = await importFile(
      buildPptx({
        slides: [
          { shapes: title("Med") },
          { shapes: title("Uten"), attributes: 'showMasterSp="0"' },
        ],
        masterShapes: logo + stripe,
        masterRels: { rIdLogo: "../media/logo.png" },
        parts: { "ppt/media/logo.png": pngHead(200, 100) },
      }),
    );
    const [first, second] = frames(fragment);
    expect(childrenOf(fragment, first!).map((e) => e.name)).toEqual([
      "Logo",
      "Stripe",
      "Placeholder 2",
    ]);
    expect(childrenOf(fragment, second!).map((e) => e.name)).toEqual(["Placeholder 2"]);
  });

  it("puts a background picture under the slide, and keeps a gradient background as the frame's fill", async () => {
    const picturedBg =
      '<p:bg><p:bgPr><a:blipFill><a:blip r:embed="rIdBg"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>';
    const gradientBg =
      '<p:bg><p:bgPr><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FFFFFF"/></a:gs><a:gs pos="100000"><a:schemeClr val="accent1"/></a:gs></a:gsLst><a:lin ang="0"/></a:gradFill><a:effectLst/></p:bgPr></p:bg>';
    const { fragment } = await importFile(
      buildPptx({
        slides: [
          { shapes: title("Bilde"), bg: picturedBg, rels: { rIdBg: "../media/bg.png" } },
          { shapes: title("Overgang"), bg: gradientBg },
        ],
        parts: { "ppt/media/bg.png": pngHead(1920, 1080) },
      }),
    );
    const [first, second] = frames(fragment);
    const under = childrenOf(fragment, first!)[0]!;
    expect(under.type).toBe(IMAGE_TYPE);
    expect(under.pos.x).toBe(0);
    expect(box(under).size.w).toBeCloseTo(800, 6);
    expect(second!.data["fill"]).toEqual({
      kind: "linear",
      from: "#ffffff",
      to: "#4472c4",
      angle: 90,
    });
  });
});

describe("the report", () => {
  it("lists a chart, SmartArt and a video by slide, and keeps the first two as marked boxes", async () => {
    const frame = (id: number, name: string, uri: string) =>
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${name}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
      `<p:xfrm><a:off x="1000000" y="1000000"/><a:ext cx="4000000" cy="3000000"/></p:xfrm>` +
      `<a:graphic><a:graphicData uri="${uri}"><c:chart xmlns:c="c" r:id="rIdC"/></a:graphicData></a:graphic></p:graphicFrame>`;
    const chart = frame(
      7,
      "Diagram 6",
      "http://schemas.openxmlformats.org/drawingml/2006/chart",
    );
    const smartArt = frame(
      8,
      "SmartArt 7",
      "http://schemas.openxmlformats.org/drawingml/2006/diagram",
    );
    const video =
      `<p:pic><p:nvPicPr><p:cNvPr id="9" name="Video 8"/><p:cNvPicPr/><p:nvPr><a:videoFile r:link="rIdV"/></p:nvPr></p:nvPicPr>` +
      `<p:blipFill><a:blip r:embed="rIdP"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
      `<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="1000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    const timing =
      '<p:timing><p:tnLst><p:par><p:cTn id="1"/></p:par></p:tnLst></p:timing>';
    const transition = '<p:transition spd="slow"><p:fade/></p:transition>';
    const { fragment, notices } = await importFile(
      buildPptx({
        slides: [
          { shapes: title("Graf") + chart, extra: transition },
          {
            shapes: title("Resten") + smartArt + video,
            rels: { rIdP: "../media/poster.png" },
            extra: transition + timing,
          },
        ],
        parts: { "ppt/media/poster.png": pngHead(16, 9) },
      }),
    );
    const byKey = new Map(notices.map((n) => [keys([n])[0], n.values]));
    expect(byKey.get("notice.left-out.charts")).toMatchObject({ slides: "1" });
    expect(byKey.get("notice.left-out.diagrams")).toMatchObject({ slides: "2" });
    expect(byKey.get("notice.left-out.media")).toMatchObject({ slides: "2" });
    expect(byKey.get("notice.left-out.animations")).toMatchObject({ slides: "2" });
    expect(byKey.get("notice.left-out.transitions")).toMatchObject({ slides: "1, 2" });
    const [first, second] = frames(fragment);
    expect(byKind(childrenOf(fragment, first!), SHAPE_TYPE).map((b) => b.name)).toEqual([
      "Diagram 6",
    ]);
    expect(childrenOf(fragment, first!).map(textOfMaybe)).toContain("Diagram 6\n");
    const rest = childrenOf(fragment, second!);
    expect(byKind(rest, SHAPE_TYPE).map((b) => b.name)).toEqual(["SmartArt 7"]);
    // The video's poster is kept.
    expect(byKind(rest, IMAGE_TYPE).map((b) => b.name)).toEqual(["Video 8"]);
    readsCleanly(fragment);
  });
});

describe("damaged files", () => {
  /** A small random number generator, so that a failure can be repeated from its seed. */
  function random(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const WEIRD = [
    "",
    "-1",
    "0",
    "NaN",
    "1e400",
    "99999999999999",
    "abc",
    "-2147483648",
    "2147483647",
  ];

  it("never throws on a file whose numbers and attributes are damaged, and gives what the paste reads", async () => {
    const shapes =
      title("Skadet") +
      shape({
        id: 10,
        box: [0, 0, 2000000, 1000000],
        geometry: prst("roundRect", gd("adj", 25000)),
        style: SHAPE_STYLE,
        body: para(["A"]),
      }) +
      shape({
        id: 11,
        box: [0, 0, 1000000, 2000000],
        geometry: prst("upArrow"),
        xfrm: ' flipH="1" rot="5400000"',
      }) +
      shape({
        id: 12,
        box: [0, 0, 2000000, 1000000],
        geometry: prst("bentConnector3"),
        props:
          '<a:ln w="12700"><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:solidFill><a:headEnd type="arrow"/></a:ln>',
        connector: true,
      }) +
      shape({
        id: 13,
        box: [0, 0, 1000000, 1000000],
        geometry:
          `<a:custGeom><a:avLst/><a:gdLst><a:gd name="g" fmla="*/ w 1 2"/><a:gd name="a" fmla="at2 w h"/></a:gdLst><a:pathLst><a:path w="100" h="100">` +
          `<a:moveTo><a:pt x="g" y="0"/></a:moveTo><a:arcTo wR="50" hR="25" stAng="a" swAng="5400000"/><a:quadBezTo><a:pt x="0" y="0"/><a:pt x="10" y="90"/></a:quadBezTo><a:close/></a:path></a:pathLst></a:custGeom>`,
        props: `<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"><a:alpha val="40000"/></a:srgbClr></a:gs><a:gs pos="100000"><a:schemeClr val="accent2"/></a:gs></a:gsLst><a:path path="circle"/></a:gradFill>`,
      }) +
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="T"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
      `<p:xfrm><a:off x="0" y="0"/><a:ext cx="3000000" cy="740000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl>` +
      `<a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr><a:tblGrid><a:gridCol w="1500000"/><a:gridCol w="1500000"/></a:tblGrid>` +
      `<a:tr h="370000"><a:tc gridSpan="2" rowSpan="2"><a:txBody><a:bodyPr/><a:p><a:r><a:t>x</a:t></a:r></a:p></a:txBody><a:tcPr anchor="b"/></a:tc><a:tc hMerge="1"/></a:tr>` +
      `<a:tr h="370000"><a:tc vMerge="1"/><a:tc vMerge="1" hMerge="1"/></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    const good = buildPptx({
      slides: [{ shapes, extra: "<p:transition><p:fade/></p:transition>" }],
      format: FORMAT,
    });
    // The slide's XML, whose attribute values are damaged one by one at random.
    const { unzipSync } = await import("fflate");
    const files = unzipSync(good);
    const slide = new TextDecoder().decode(files["ppt/slides/slide1.xml"]);
    const values = [...slide.matchAll(/="([^"]*)"/g)];
    for (let seed = 1; seed <= 200; seed++) {
      const next = random(seed);
      let damaged = slide;
      for (let k = 0; k < 6; k++) {
        const target = values[Math.floor(next() * values.length)]!;
        const weird = WEIRD[Math.floor(next() * WEIRD.length)]!;
        damaged = damaged.replace(target[0], `="${weird}"`);
      }
      const bytes = zipSync({ ...files, "ppt/slides/slide1.xml": strToU8(damaged) });
      const { fragment } = await importFile(bytes);
      const problems = readFragment(JSON.parse(JSON.stringify(fragment))).problems;
      expect(problems, `seed ${seed}: ${JSON.stringify(problems)}`).toEqual([]);
      for (const element of Object.values(fragment.elements)) {
        const b = box(element);
        for (const v of [
          element.pos.x,
          element.pos.y,
          b.size?.w ?? 0,
          b.size?.h ?? 0,
          b.rot ?? 0,
        ])
          expect(Number.isFinite(v), `seed ${seed}`).toBe(true);
      }
    }
  });
});

function textOfMaybe(element: Element): string | null {
  return element.type === TEXT_TYPE ? textOf(element) : null;
}

describe("reading the parts", () => {
  it("resolves relationship targets against their source's folder", () => {
    expect(resolveTarget("ppt/slides/slide1.xml", "../media/image1.png")).toBe(
      "ppt/media/image1.png",
    );
    expect(resolveTarget("ppt/presentation.xml", "slides/slide1.xml")).toBe(
      "ppt/slides/slide1.xml",
    );
    expect(resolveTarget("ppt/slides/slide1.xml", "/ppt/media/a%20b.png")).toBe(
      "ppt/media/a b.png",
    );
    expect(resolveTarget("", "ppt/presentation.xml")).toBe("ppt/presentation.xml");
  });

  it("stands a family in for a font name", () => {
    expect(familyOf("Calibri")).toBe("sans");
    expect(familyOf("Times New Roman")).toBe("serif");
    expect(familyOf("Georgia Pro")).toBe("serif");
    expect(familyOf("Consolas")).toBe("mono");
    expect(familyOf("Courier New")).toBe("mono");
    expect(familyOf("Something Else")).toBe("sans");
  });
});
