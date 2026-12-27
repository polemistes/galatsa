// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Which fonts a presentation needs, and for which characters: for an
// exporter, so that a page carries only the faces and the parts of them its
// text is drawn with (docs/adr/0030-the-standalone-player.md). Not part of
// the player itself.
//
// The player knows no element type, and neither does this: every element is
// drawn, once, with the standalone player's element types (views.ts) into a
// drawing context that draws nothing and writes down what text is laid out
// in which style. The faces follow from the style as the renderer chooses
// them: the family the generic name stands for (`BUNDLED_FAMILIES`), weight
// 700 for bold and 400 otherwise, italic or normal, per run of the text. An
// element type whose words are in an asset, or that leaves out what is too
// small to read, says them itself (`ElementTypeView.texts`).

import type {
  AssetId,
  DocumentSnapshot,
  ElementData,
  ElementId,
  Json,
} from "@galatsa/core";
import type {
  AnyElementView,
  AssetDecoder,
  DecodedAsset,
  DocumentSettings,
  DrawContext,
  DrawnText,
  ElementBox,
  ElementFacts,
  Path,
  TextContent,
  TextLayout,
  TextStyle,
  ViewHost,
} from "@galatsa/extension-api";
import { createI18n } from "@galatsa/i18n";
import { BUNDLED_FAMILIES, paragraphStyle, parseRichText } from "@galatsa/renderer";
import { standaloneViews } from "./views.ts";

/** One face a presentation draws text with, and the characters it draws in it. */
export interface FontUse {
  /** The family, as the renderer names it ("Noto Sans"). */
  readonly family: string;
  readonly weight: "400" | "700";
  readonly style: "normal" | "italic";
  /** Every character drawn in the face, once each, in code point order. */
  readonly text: string;
}

/** The first family of a CSS font family list, without quotes. */
function firstFamily(list: string): string {
  const first = list.split(",")[0]?.trim() ?? "";
  return first.replace(/^["']|["']$/g, "");
}

/** The family a style's generic name stands for (as `cssFamily` in the renderer). */
function familyOf(name: string): string {
  return firstFamily(BUNDLED_FAMILIES[name] ?? BUNDLED_FAMILIES["sans"] ?? "sans-serif");
}

/** A path that is never drawn: every method does nothing. */
const NO_PATH = new Proxy(
  {},
  {
    get: () => () => undefined,
  },
) as Path;

const NO_LAYOUT: TextLayout = { width: 0, height: 0, lineCount: 0 };

/**
 * A drawing context that draws nothing and gives each text laid out, with
 * its style, to `seen`. It runs everything an element type draws inside
 * (opacity, clipping, offsets), so that text drawn there is seen too.
 */
function recordingContext(
  seen: (content: TextContent, style: TextStyle) => void,
  t: DrawContext["t"],
): DrawContext {
  return {
    scale: 1,
    detail: "full",
    view: { x: -1e9, y: -1e9, w: 2e9, h: 2e9 },
    createPath: () => NO_PATH,
    keptPath: () => NO_PATH,
    fill() {},
    stroke() {},
    withOpacity: (_alpha, draw) => draw(),
    withClip: (_path, draw) => draw(),
    withOffset: (_x, _y, draw) => draw(),
    drawImage: () => "drawn",
    // Not "missing", which an element type may say in words.
    decoded: () => ({ state: "loading" }),
    layoutText(content, style) {
      seen(content, style);
      return NO_LAYOUT;
    },
    drawText() {},
    t,
  };
}

/** The bytes of an asset; undefined where they cannot be read. */
export type AssetReader = (asset: AssetId) => Promise<Uint8Array | undefined>;

/**
 * What an element type makes of the assets it asks for
 * (`ElementTypeView.texts`), read while it waits: it is asked again until it
 * has all it asks for.
 */
async function textsOf(
  view: AnyElementView,
  model: unknown,
  box: ElementBox,
  bytes: AssetReader,
): Promise<readonly DrawnText[]> {
  const read = new Map<AssetDecoder<unknown>, Map<AssetId, DecodedAsset<unknown>>>();
  let waiting: Promise<void>[] = [];
  const decoded = <T>(asset: AssetId, decoder: AssetDecoder<T>): DecodedAsset<T> => {
    let known = read.get(decoder);
    if (known === undefined) read.set(decoder, (known = new Map()));
    const there = known.get(asset);
    if (there !== undefined) return there as DecodedAsset<T>;
    known.set(asset, { state: "loading" });
    waiting.push(
      (async () => {
        const file = await bytes(asset);
        const value = file === undefined ? null : await decoder.decode(file);
        known.set(
          asset,
          value === null ? { state: "missing" } : { state: "ready", value },
        );
      })().catch(() => void known.set(asset, { state: "missing" })),
    );
    return { state: "loading" };
  };
  for (;;) {
    const texts = view.texts!(model, box, { decoded });
    if (waiting.length === 0) return texts;
    const reading = waiting;
    waiting = [];
    await Promise.all(reading);
  }
}

/**
 * The faces a presentation's text is drawn in, with the characters of each,
 * as the standalone player draws it. Line breaks are left out; list markers
 * count in the face of their paragraph's first run and in the style's own.
 * `bytes` reads the assets an element's words are in: the names on a map
 * (docs/adr/0080-names-on-a-map.md).
 */
export async function fontsUsed(
  snapshot: DocumentSnapshot,
  options: { readonly host?: ViewHost; readonly bytes?: AssetReader } = {},
): Promise<FontUse[]> {
  const { host, bytes = () => Promise.resolve(undefined) } = options;
  const i18n = createI18n({ dev: false });
  const views = host ?? standaloneViews(i18n);
  const faces = new Map<string, Set<number>>();
  const add = (style: TextStyle, bold: boolean, italic: boolean, text: string): void => {
    const key = `${familyOf(style.fontFamily)}|${bold ? "700" : "400"}|${italic ? "italic" : "normal"}`;
    let chars = faces.get(key);
    if (chars === undefined) faces.set(key, (chars = new Set()));
    for (const c of text) {
      const code = c.codePointAt(0)!;
      if (code !== 0x0a && code !== 0x0d) chars.add(code);
    }
  };
  const seen = (content: TextContent, style: TextStyle): void => {
    let rich;
    try {
      rich = parseRichText(content);
    } catch {
      return;
    }
    for (const paragraph of rich.paragraphs) {
      // In its own style, where it names one (docs/adr/0057).
      const ps = paragraphStyle(style, paragraph);
      const baseBold = ps.bold === true;
      const baseItalic = ps.italic === true;
      for (const run of paragraph.runs)
        add(ps, run.bold ?? baseBold, run.italic ?? baseItalic, run.text);
      if (paragraph.marker !== null) {
        const first = paragraph.runs[0];
        add(ps, baseBold, baseItalic, paragraph.marker);
        if (first !== undefined)
          add(ps, first.bold ?? baseBold, first.italic ?? baseItalic, paragraph.marker);
      }
    }
  };
  const ctx = recordingContext(seen, (label, values) => i18n.t(label, values));
  const settings: DocumentSettings = (key) =>
    Object.hasOwn(snapshot.settings, key) ? (snapshot.settings[key] as Json) : undefined;
  for (const [id, element] of Object.entries(snapshot.elements)) {
    try {
      views.drawElement(ctx, element, id as ElementId, settings);
      const view = views.elementView(element.type);
      const model = view?.texts === undefined ? undefined : views.read(element, settings);
      if (view === undefined || model === undefined || !("size" in element)) continue;
      const box = { id: id as ElementId, ...element.size };
      for (const { content, style } of await textsOf(view, model.model, box, bytes))
        seen(content, style);
    } catch {
      // An element type that fails to draw shows no text.
    }
  }
  const out: FontUse[] = [];
  for (const [key, chars] of faces) {
    if (chars.size === 0) continue;
    const [family, weight, style] = key.split("|") as [
      string,
      FontUse["weight"],
      FontUse["style"],
    ];
    const text = String.fromCodePoint(...[...chars].sort((a, b) => a - b));
    out.push({ family, weight, style, text });
  }
  return out.sort((a, b) =>
    `${a.family}|${a.weight}|${a.style}`.localeCompare(
      `${b.family}|${b.weight}|${b.style}`,
    ),
  );
}

/** An element as an element type draws it. */
type Drawable = ElementFacts & {
  readonly data: ElementData;
  readonly size?: { w: number; h: number } | undefined;
};

/**
 * The family names each element's text is drawn in (`TextStyle.fontFamily`,
 * the generic names and `font:<id>`, docs/adr/0058-own-fonts.md), its
 * paragraphs' styles too: by family, the elements that use it. For the
 * editor, which tells of the presentation's own fonts that are missing.
 */
export function familiesByElement(
  elements: Iterable<readonly [ElementId, Drawable]>,
  settings: DocumentSettings,
  host: ViewHost,
): Map<string, Set<ElementId>> {
  const out = new Map<string, Set<ElementId>>();
  let current: ElementId | null = null;
  const add = (family: string): void => {
    if (current === null) return;
    let ids = out.get(family);
    if (ids === undefined) out.set(family, (ids = new Set()));
    ids.add(current);
  };
  const ctx = recordingContext(
    (_content, style) => {
      add(style.fontFamily);
      for (const paragraph of Object.values(style.paragraphs ?? {}))
        add(paragraph.fontFamily);
    },
    (label) => String(label),
  );
  for (const [id, element] of elements) {
    current = id;
    try {
      host.drawElement(ctx, element, id, settings);
    } catch {
      // An element type that fails to draw shows no text.
    }
  }
  return out;
}
