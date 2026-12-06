// SPDX-License-Identifier: GPL-3.0-or-later

// Reading a PowerPoint file into slides (docs/adr/0055): each slide becomes
// a frame the size of the slide, filled with its background colour, holding
// its texts and pictures; a path goes through the frames in the slides'
// order, with the speaker notes as the notes of its slides, named after the
// file. The slides are read one at a time, with the progress told slide by
// slide; a cancel stops between slides. What could not be kept is told in
// notices, once for each kind.

import type { AssetId, AssetInfo, ElementData, Fragment, Rect } from "@galatsa/core";
import type { Label } from "@galatsa/extension-api";
import {
  buildFragment,
  throwIfCancelled,
  type FragmentContainer,
  type FragmentElement,
  type FragmentRoute,
  type ImportContext,
  type Notice,
} from "@galatsa/extension-api/editing";
import { imageFacts } from "@galatsa/extension-image/facts";
import { IMAGE_TYPE, imageView } from "@galatsa/extension-image/view";
import { baseName, pagePlaces, pageScale } from "@galatsa/extension-pdf/layout";
import {
  DEFAULT_STYLES,
  LINE_HEIGHT,
  newTextData,
  TEXT_TYPE,
  textView,
  type Align,
  type Family,
  type StyleId,
} from "@galatsa/extension-text";
import { FileFormatError } from "@galatsa/format";
import { familyOf } from "./fonts.ts";
import { PowerPointPackage } from "./package.ts";
import {
  readPresentation,
  readSlide,
  Templates,
  type LeftOut,
  type Slide,
  type SlidePicture,
  type SlideText,
} from "./slides.ts";
import type { TextParagraph, TextRun } from "./text.ts";

/**
 * The most slides one import takes, and the most elements: within the 2 000
 * elements the drawing was measured with (docs/adr/0004), as for PDF files.
 */
export const MAX_SLIDES = 1000;
export const MAX_ELEMENTS = 2000;

/** The default insets of a text body, in EMU (0.1 and 0.05 inch). */
const INSET_X = 91440;
const INSET_Y = 45720;
/** EMU per point. */
const EMU_PER_POINT = 12700;
/** A generous width per character, in font sizes, for guessing where lines wrap. */
const CHAR_WIDTH = 0.5;

/** The keys of the notices `readPptx` gives. */
export type PptxNotice =
  | "notice.damaged"
  | "notice.not-pptx"
  | "notice.old-format"
  | "notice.empty"
  | "notice.too-many"
  | "notice.slide-failed"
  | "notice.hidden"
  | "notice.fonts-sans"
  | "notice.fonts-serif"
  | "notice.fonts-mono"
  | "notice.levels"
  | "notice.sizes"
  | "notice.underline"
  | "notice.colors"
  | "notice.image-format"
  | `notice.left-out.${LeftOut}`;

/** A share of runs' characters: the value most of the text has. */
function mostCommon<T>(
  runs: readonly TextRun[],
  key: (run: TextRun) => T,
): T | undefined {
  const counts = new Map<T, number>();
  for (const run of runs) {
    const n = [...run.text].length;
    counts.set(key(run), (counts.get(key(run)) ?? 0) + n);
  }
  let best: T | undefined;
  let most = -1;
  for (const [value, n] of counts)
    if (n > most) {
      best = value;
      most = n;
    }
  return best;
}

const ALIGN: { readonly [algn: string]: Align } = {
  l: "left",
  ctr: "center",
  r: "right",
};

/** What reading the texts found, for the notices. */
interface Findings {
  readonly fonts: Map<string, Family>;
  levels: boolean;
  sizes: number;
  underline: boolean;
  colors: boolean;
  readonly formats: Set<string>;
  readonly leftOut: Map<LeftOut, number>;
}

/** The text box of a slide's text, in the slide's world units (`scale` per EMU). */
function textNode(
  item: SlideText,
  scale: number,
  findings: Findings,
): FragmentElement | null {
  const paragraphs = [...item.paragraphs];
  while (
    paragraphs.length > 0 &&
    paragraphs.at(-1)!.runs.every((r) => r.text.trim() === "")
  )
    paragraphs.pop();
  const runs = paragraphs.flatMap((p) => p.runs).filter((r) => r.text !== "\n");
  if (runs.length === 0) return null;
  const style: StyleId =
    item.role === "title" ? "title" : item.role === "subtitle" ? "subtitle" : "body";
  const base = DEFAULT_STYLES[style];
  const sizePt = mostCommon(runs, (r) => r.size) ?? 18;
  if (runs.some((r) => Math.abs(r.size - sizePt) > sizePt * 0.01)) findings.sizes++;
  const fontSize = sizePt * EMU_PER_POINT * scale;
  if (!(fontSize > 0) || !Number.isFinite(fontSize)) return null;
  const fontNameUsed = mostCommon(runs, (r) => r.font ?? "");
  for (const run of runs)
    if (run.font !== undefined && run.text.trim() !== "")
      findings.fonts.set(run.font, familyOf(run.font));
  const fontFamily: Family = fontNameUsed ? familyOf(fontNameUsed) : "sans";
  const bold = mostCommon(runs, (r) => r.bold) ?? false;
  const italic = mostCommon(runs, (r) => r.italic) ?? false;
  const color = mostCommon(runs, (r) => r.color) ?? "#000000";
  if (runs.some((r) => r.underline && r.text.trim() !== "")) findings.underline = true;
  const aligns = paragraphs
    .filter((p) => p.runs.length > 0)
    .map((p) => ({ text: p.runs.map((r) => r.text).join(""), algn: p.align }));
  const alignCounts = new Map<Align, number>();
  for (const a of aligns) {
    const value = ALIGN[a.algn] ?? "left";
    alignCounts.set(value, (alignCounts.get(value) ?? 0) + a.text.length);
  }
  const align = [...alignCounts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "left";

  // The text, with what each run sets over the box as attributes.
  const delta: { insert: string; attributes?: Record<string, string | boolean> }[] = [];
  // Runs with the same attributes are one run, as the text keeps them.
  const push = (insert: string, attributes?: Record<string, string | boolean>): void => {
    const last = delta.at(-1);
    if (
      last !== undefined &&
      JSON.stringify(last.attributes) === JSON.stringify(attributes)
    )
      last.insert += insert;
    else delta.push(attributes === undefined ? { insert } : { insert, attributes });
  };
  const listOf = (p: TextParagraph) =>
    p.bullet === "bullet" ? "bullet" : p.bullet === "ordered" ? "ordered" : undefined;
  for (const p of paragraphs) {
    if (p.level > 0 && p.runs.length > 0) findings.levels = true;
    const list = listOf(p);
    let listed = false;
    const end = (): void => {
      // The list mark goes on the first line of the paragraph only.
      if (list !== undefined && !listed) {
        push("\n", { list });
        listed = true;
      } else push("\n");
    };
    for (const run of p.runs) {
      if (run.text === "\n") {
        end();
        continue;
      }
      const attributes: Record<string, string | boolean> = {};
      if (run.bold !== bold) attributes["bold"] = run.bold;
      if (run.italic !== italic) attributes["italic"] = run.italic;
      if (run.color !== color) attributes["color"] = run.color;
      push(run.text, Object.keys(attributes).length > 0 ? attributes : undefined);
    }
    end();
  }

  const left = item.body.left ?? INSET_X;
  const right = item.body.right ?? INSET_X;
  const top = item.body.top ?? INSET_Y;
  const bottom = item.body.bottom ?? INSET_Y;
  const sizeEmu = sizePt * EMU_PER_POINT;
  const lines = paragraphs.flatMap((p) =>
    p.runs
      .map((r) => r.text)
      .join("")
      .split("\n"),
  );
  let width = Math.max(sizeEmu, item.w - left - right);
  if (item.body.wrap === "none")
    width = Math.max(
      width,
      lines.reduce((n, l) => Math.max(n, [...l].length), 0) * sizeEmu * 0.6 + sizeEmu,
    );
  // Where the text sits in its box: a guess at its height, as the box is
  // fitted to the text only when it is pasted.
  const guess =
    lines.reduce(
      (n, line) =>
        n + Math.max(1, Math.ceil(([...line].length * CHAR_WIDTH * sizeEmu) / width)),
      0,
    ) *
    sizeEmu *
    LINE_HEIGHT;
  const room = item.h - top - bottom;
  const dy =
    item.body.anchor === "ctr"
      ? Math.max(0, (room - guess) / 2)
      : item.body.anchor === "b"
        ? Math.max(0, room - guess)
        : 0;
  // The box's centre, turned with the shape about the shape's centre.
  const localX = left + width / 2 - item.w / 2;
  const localY = top + dy + guess / 2 - item.h / 2;
  const cos = Math.cos(item.rot);
  const sin = Math.sin(item.rot);
  const cx = item.x + item.w / 2 + localX * cos - localY * sin;
  const cy = item.y + item.h / 2 + localX * sin + localY * cos;

  const data = newTextData({
    style,
    scale: fontSize / base.fontSize,
    fontSize,
    ...(fontFamily !== base.fontFamily ? { fontFamily } : {}),
    ...(bold !== base.bold ? { bold } : {}),
    ...(italic !== base.italic ? { italic } : {}),
    ...(color !== base.color ? { color } : {}),
    ...(align !== base.align ? { align } : {}),
  });
  return {
    type: TEXT_TYPE,
    view: textView,
    x: (cx - width / 2) * scale,
    y: (cy - guess / 2) * scale,
    w: width * scale,
    h: guess * scale,
    rot: item.rot,
    ...(item.name !== "" ? { name: item.name } : {}),
    data: { ...data, text: { $y: "text", delta } } as ElementData,
  };
}

/** A stored picture, or null where its format is not one the program reads. */
type Stored = { readonly id: AssetId; readonly info: AssetInfo } | null;

function pictureNode(
  item: SlidePicture,
  stored: Stored,
  scale: number,
): FragmentElement | null {
  if (stored === null) return null;
  const { info } = stored;
  const width = info.width;
  const height = info.height;
  if (!(item.w > 0) || !(item.h > 0)) return null;
  const crop: Rect | null =
    item.crop !== null && width !== undefined && height !== undefined
      ? {
          x: item.crop.l * width,
          y: item.crop.t * height,
          w: (1 - item.crop.l - item.crop.r) * width,
          h: (1 - item.crop.t - item.crop.b) * height,
        }
      : null;
  return {
    type: IMAGE_TYPE,
    view: imageView,
    x: item.x * scale,
    y: item.y * scale,
    w: item.w * scale,
    h: item.h * scale,
    rot: item.rot,
    name: item.name !== "" ? item.name : (info.name ?? ""),
    data: { asset: stored.id, crop: crop === null ? null : { ...crop }, opacity: 1 },
  };
}

/**
 * Reads a PowerPoint file into a fragment of slides. `label` makes the
 * notices' labels (the extension's namespace). Rejects with CancelledError
 * when cancelled.
 */
export async function readPptx(
  source: { readonly name: string; bytes(): Promise<Uint8Array> },
  context: ImportContext,
  label: (key: PptxNotice) => Label,
): Promise<{ fragment: Fragment; notices: Notice[] }> {
  const name = source.name;
  const empty = (notice: PptxNotice) => ({
    fragment: buildFragment([]),
    notices: [{ message: label(notice), values: { name } }],
  });
  context.progress(0);
  const bytes = await source.bytes();
  throwIfCancelled(context.cancellation);
  // An older PowerPoint file, or one with a password: both are compound files.
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  )
    return empty("notice.old-format");
  let pkg: PowerPointPackage;
  try {
    pkg = new PowerPointPackage(bytes);
  } catch (error) {
    if (error instanceof FileFormatError)
      return empty(/\.ppt$/i.test(name) ? "notice.old-format" : "notice.damaged");
    throw error;
  }
  const presentation = readPresentation(pkg);
  if (presentation === null) return empty("notice.not-pptx");
  if (presentation.slides.length === 0) return empty("notice.empty");

  const notices: Notice[] = [];
  const findings: Findings = {
    fonts: new Map(),
    levels: false,
    sizes: 0,
    underline: false,
    colors: false,
    formats: new Set(),
    leftOut: new Map(),
  };
  const templates = new Templates(pkg);
  const scale = pageScale(
    { width: presentation.width, height: presentation.height },
    context.view,
  );
  const base = baseName(name);
  const stored = new Map<string, Promise<Stored>>();
  const store = (part: string): Promise<Stored> => {
    let known = stored.get(part);
    if (known === undefined) {
      known = (async () => {
        const data = pkg.bytes(part);
        const facts = data === null ? null : imageFacts(data, part);
        if (data === null || facts === null) {
          const dot = part.lastIndexOf(".");
          findings.formats.add(dot < 0 ? "?" : part.slice(dot + 1).toUpperCase());
          return null;
        }
        return context.assets.put(data, {
          mediaType: facts.mediaType,
          name: part.slice(part.lastIndexOf("/") + 1),
          ...(facts.width !== undefined
            ? { width: facts.width, height: facts.height! }
            : {}),
        });
      })();
      stored.set(part, known);
    }
    return known;
  };

  const total = Math.min(presentation.slides.length, MAX_SLIDES);
  const read: { slide: Slide; children: FragmentElement[] }[] = [];
  let elements = 0;
  let hidden = 0;
  let stopped = false;
  for (let i = 0; i < total; i++) {
    throwIfCancelled(context.cancellation);
    const number = i + 1;
    let slide: Slide | null;
    try {
      slide = readSlide(pkg, templates, presentation, presentation.slides[i]!, number);
    } catch (error) {
      console.error(error);
      slide = null;
    }
    if (slide === null) {
      notices.push({
        message: label("notice.slide-failed"),
        values: { name, slide: number },
      });
      context.progress(number / total);
      continue;
    }
    const children: FragmentElement[] = [];
    for (const item of slide.items) {
      const node =
        item.kind === "text"
          ? textNode(item, scale, findings)
          : pictureNode(item, await store(item.part), scale);
      throwIfCancelled(context.cancellation);
      if (node !== null) children.push(node);
    }
    if (elements + children.length + 1 > MAX_ELEMENTS) {
      stopped = true;
      break;
    }
    elements += children.length + 1;
    for (const [kind, n] of slide.leftOut)
      findings.leftOut.set(kind, (findings.leftOut.get(kind) ?? 0) + n);
    if (slide.varied) findings.colors = true;
    if (slide.hidden) hidden++;
    read.push({ slide, children });
    context.progress(number / total);
  }
  throwIfCancelled(context.cancellation);
  if (stopped || presentation.slides.length > MAX_SLIDES)
    notices.push({
      message: label("notice.too-many"),
      values: { name, count: presentation.slides.length, limit: read.length },
    });

  // The notices, one for each kind of thing left out or changed.
  if (hidden > 0)
    notices.push({ message: label("notice.hidden"), values: { name, count: hidden } });
  for (const family of ["sans", "serif", "mono"] as const) {
    const fonts = [...findings.fonts]
      .filter(([, f]) => f === family)
      .map(([font]) => font)
      .sort();
    if (fonts.length > 0)
      notices.push({
        message: label(`notice.fonts-${family}`),
        values: { name, fonts: fonts.join(", ") },
      });
  }
  if (findings.levels)
    notices.push({ message: label("notice.levels"), values: { name } });
  if (findings.sizes > 0)
    notices.push({
      message: label("notice.sizes"),
      values: { name, count: findings.sizes },
    });
  if (findings.underline)
    notices.push({ message: label("notice.underline"), values: { name } });
  if (findings.colors)
    notices.push({ message: label("notice.colors"), values: { name } });
  if (findings.formats.size > 0)
    notices.push({
      message: label("notice.image-format"),
      values: { name, formats: [...findings.formats].sort().join(", ") },
    });
  for (const [kind, count] of findings.leftOut)
    notices.push({ message: label(`notice.left-out.${kind}`), values: { name, count } });

  if (read.length === 0)
    return {
      fragment: buildFragment([]),
      notices: notices.length > 0 ? notices : empty("notice.empty").notices,
    };

  const places = pagePlaces(
    read.map(() => ({ width: presentation.width, height: presentation.height })),
    scale,
  );
  const frames: FragmentContainer[] = read.map(({ slide, children }, i) => {
    const at = places[i]!;
    return {
      container: "frame",
      x: at.x,
      y: at.y,
      w: at.w,
      h: at.h,
      name:
        slide.title !== undefined
          ? [...slide.title.split("\n")[0]!].slice(0, 80).join("")
          : String(slide.number),
      key: `slide-${slide.number}`,
      data: { style: "rect", fill: slide.background, stroke: null, clip: true },
      children,
    };
  });
  const route: FragmentRoute = {
    name: base,
    stops: read
      .filter(({ slide }) => !slide.hidden)
      .map(({ slide }) => ({
        element: `slide-${slide.number}`,
        ...(slide.notes !== "" ? { notes: slide.notes } : {}),
      })),
  };
  // The descriptions of the pictures the slides use (not of those on slides left out).
  const used = new Set(
    read.flatMap(({ children }) =>
      children
        .filter((c) => c.type === IMAGE_TYPE)
        .map((c) => c.data["asset"] as AssetId),
    ),
  );
  const assets: { [id: AssetId]: AssetInfo } = {};
  for (const promise of stored.values()) {
    const s = await promise;
    if (s !== null && used.has(s.id)) assets[s.id] = s.info;
  }
  // Every slide hidden: the frames, without a path.
  const routes = route.stops.length > 0 ? [route] : [];
  return { fragment: buildFragment(frames, assets, routes), notices };
}
