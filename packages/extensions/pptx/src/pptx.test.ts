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
import { TEXT_TYPE } from "@galatsa/extension-text";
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
}

interface BuildOptions {
  readonly slides: readonly BuiltSlide[];
  /** Extra parts, by name. */
  readonly parts?: { readonly [name: string]: Uint8Array };
  /** Shapes on the master that are not placeholders (a logo). */
  readonly masterShapes?: string;
  readonly width?: number;
  readonly height?: number;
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

const THEME = `<?xml version="1.0" encoding="UTF-8"?><a:theme ${NS} name="Test"><a:themeElements>
<a:clrScheme name="Test"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
<a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1>
<a:accent2><a:srgbClr val="ED7D31"/></a:accent2></a:clrScheme>
<a:fontScheme name="Test"><a:majorFont><a:latin typeface="Calibri Light"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme>
</a:themeElements></a:theme>`;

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
      ...slides.map((_, i): [string, string, string] => [
        `rId${i + 10}`,
        "slide",
        `slides/slide${i + 1}.xml`,
      ]),
    ]),
  );
  put("ppt/theme/theme1.xml", THEME);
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
      slide.background === undefined
        ? ""
        : `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${slide.background}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;
    put(
      `ppt/slides/slide${n}.xml`,
      `<?xml version="1.0" encoding="UTF-8"?><p:sld ${NS}${slide.hidden === true ? ' show="0"' : ""}><p:cSld>${bg}<p:spTree>` +
        `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
        slide.shapes +
        `</p:spTree></p:cSld></p:sld>`,
    );
    const slideRels: [string, string, string][] = [
      ["rIdL", "slideLayout", `../slideLayouts/slideLayout${slide.layout ?? 1}.xml`],
    ];
    for (const [id, target] of Object.entries(slide.rels ?? {}))
      slideRels.push([id, "image", target]);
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
      async put(bytes, facts) {
        state.puts++;
        if (options.cancelAfter !== undefined && state.puts >= options.cancelAfter)
          cancelled = true;
        const id = `sha256-${String(bytes.length).padStart(64, "0")}` as AssetId;
        return { id, info: { ...facts, byteLength: bytes.length } as AssetInfo };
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
    expect(keys(notices)).toContain("notice.sizes");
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
    const table =
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
      `<p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"/></a:graphic></p:graphicFrame>`;
    const shape = textBox({
      id: 6,
      box: [0, 0, 1000000, 1000000],
      body: para(["I en form"]),
      fill: '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>',
    });
    const emf = picture({ id: 7, embed: "rId3", box: [0, 0, 100, 100] });
    const logo = picture({ id: 20, embed: "rIdX", box: [0, 0, 100, 100] });
    const { fragment, notices } = await importFile(
      buildPptx({
        slides: [
          {
            shapes: title("En") + table + shape + emf,
            rels: { rId3: "../media/image2.emf" },
          },
          { shapes: title("To") + table, hidden: true },
        ],
        parts: { "ppt/media/image2.emf": new Uint8Array([1, 0, 0, 0, 0x6c, 0, 0, 0]) },
        masterShapes: logo,
      }),
    );
    expect(frames(fragment)).toHaveLength(2);
    const route = Object.values(fragment.routes)[0]!;
    expect(Object.keys(route.entries)).toHaveLength(1);
    const byKey = new Map(
      notices.map((n) => [String(n.message).replace(/^galatsa\.pptx:/, ""), n.values]),
    );
    expect(byKey.get("notice.left-out.tables")).toEqual({
      name: "Foredrag.pptx",
      count: 2,
    });
    expect(byKey.get("notice.left-out.shapes")).toEqual({
      name: "Foredrag.pptx",
      count: 1,
    });
    expect(byKey.get("notice.image-format")).toEqual({
      name: "Foredrag.pptx",
      formats: "EMF",
    });
    expect(byKey.get("notice.hidden")).toEqual({ name: "Foredrag.pptx", count: 1 });
    expect(byKey.has("notice.left-out.decorations")).toBe(true);
    // The text of the shape is kept.
    expect(childrenOf(fragment, frames(fragment)[0]!).map((e) => e.type)).toEqual([
      TEXT_TYPE,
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
