// SPDX-License-Identifier: GPL-3.0-or-later

// Writing a presentation as one HTML page with the standalone player
// (docs/adr/0030-the-standalone-player.md, "Data in the page"): the document
// for sharing as JSON, then each image version and font file as a part,
// then the player. Written piece by piece as it is read: one part at a
// time is held, in slices, so that a presentation with many large images is
// never held whole in memory more than once (by the host, which keeps what
// is written). See docs/adr/0035-html-export.md.

import { referencedAssets, type AssetId, type DocumentSnapshot } from "@galatsa/core";
import {
  FONT_FACES,
  fontIdOfKey,
  readDocumentFont,
  type DocumentFont,
} from "@galatsa/extension-api";
import {
  IMAGE_QUALITY_LEVELS,
  throwIfCancelled,
  type AssetVersion,
  type Cancellation,
  type ExportAssets,
  type FontFile,
  type ImageQuality,
  type ProgramFonts,
  type ReducedImage,
} from "@galatsa/extension-api/editing";
import {
  IMAGE_MEDIA_TYPES,
  PART_ELEMENT_PREFIX,
  base64,
  dataElement,
  fontsUsed,
  htmlComment,
  pageFrame,
  type EmbeddedFont,
  type EmbeddedImageLevel,
  type FontUse,
} from "@galatsa/player/embed";
import { notice } from "./notice.ts";

/** Which image versions the file carries (docs/adr/0037-file-size.md). */
export type { ImageQuality };

/**
 * The bytes of a part are written in slices of this many (a multiple of
 * three, so that the slices' base64 joins without padding in between).
 */
export const SLICE_BYTES = 3 * 64 * 1024;

/** The code point ranges of a CSS unicode-range ("U+0-FF, U+131, U+4??"). */
export function unicodeRanges(range: string): [number, number][] {
  const out: [number, number][] = [];
  for (const part of range.split(",")) {
    const m = /^\s*U\+([0-9a-f?]+)(?:-([0-9a-f]+))?\s*$/i.exec(part);
    if (!m) continue;
    const from = parseInt(m[1]!.replace(/\?/g, "0"), 16);
    const to =
      m[2] !== undefined ? parseInt(m[2], 16) : parseInt(m[1]!.replace(/\?/g, "f"), 16);
    out.push([from, to]);
  }
  return out;
}

/** Whether a font file has any of the characters of `text`. */
export function covers(file: Pick<FontFile, "unicodeRange">, text: string): boolean {
  if (file.unicodeRange === undefined || file.unicodeRange.trim() === "") return true;
  const ranges = unicodeRanges(file.unicodeRange);
  for (const c of text) {
    const code = c.codePointAt(0)!;
    if (ranges.some(([from, to]) => code >= from && code <= to)) return true;
  }
  return false;
}

/** An asset's bytes, read from its handle where it is written into the page. */
async function contentBytes(content: Blob | undefined): Promise<Uint8Array | undefined> {
  return content === undefined ? undefined : new Uint8Array(await content.arrayBuffer());
}

/** CSS's font-weight as the player reads it. */
function weightOf(weight: string): string {
  return weight === "normal" ? "400" : weight === "bold" ? "700" : weight;
}

/**
 * The font files a presentation needs: of each face its text is drawn in,
 * the files whose characters the text uses (the program's fonts come in
 * parts by script, as the page loads them: Latin, Latin Extended, Greek and
 * so on).
 */
export function fontFilesFor(
  uses: readonly FontUse[],
  files: readonly FontFile[],
): FontFile[] {
  return files.filter((file) =>
    uses.some(
      (use) =>
        use.family === file.family &&
        use.weight === weightOf(file.weight) &&
        use.style === file.style &&
        covers(file, use.text),
    ),
  );
}

/** The presentation's own fonts (docs/adr/0058-own-fonts.md), as its settings say. */
function ownFonts(snapshot: DocumentSnapshot): DocumentFont[] {
  const settings = (key: string) =>
    Object.hasOwn(snapshot.settings, key) ? snapshot.settings[key] : undefined;
  const ids = new Set<string>();
  for (const key of Object.keys(snapshot.settings)) {
    const id = fontIdOfKey(key);
    if (id !== null) ids.add(id);
  }
  return [...ids].sort().flatMap((id) => readDocumentFont(settings, id) ?? []);
}

/** Whether an asset is kept beside the presentation, not in it (docs/adr/0001, section 8.4). */
function isExternal(snapshot: DocumentSnapshot, asset: AssetId): boolean {
  return (
    Object.hasOwn(snapshot.assets, asset) &&
    snapshot.assets[asset]!.external !== undefined
  );
}

/** One image version in the page, before its bytes are read. */
interface ImagePart {
  readonly asset: AssetId;
  /**
   * Where its bytes come from: a stored reduced version, the original, or a
   * smaller copy made for this export (kept as a blob until it is written).
   */
  readonly source:
    | { readonly kind: "version"; readonly version: AssetVersion }
    | { readonly kind: "original" }
    | { readonly kind: "reduced"; readonly blob: Blob };
  readonly level: Omit<EmbeddedImageLevel, "part">;
}

/**
 * The image versions of a presentation in the page, smallest first per
 * image (docs/adr/0037-file-size.md):
 *
 * - "full": the stored reduced versions and the original;
 * - "optimized", "small": the stored versions smaller than the level's
 *   longest side, then a copy made at that side (`assets.reduced`), or the
 *   original where the copy would not be smaller. Where the host cannot make
 *   copies, the original if it is within the side, else the stored versions.
 *
 * SVG goes as it is (drawn sharp at any size). A video goes as its stored
 * still pictures only.
 */
export async function imagePartsFor(
  snapshot: DocumentSnapshot,
  assets: ExportAssets,
  quality: ImageQuality,
): Promise<ImagePart[]> {
  const out: ImagePart[] = [];
  for (const asset of [...referencedAssets(snapshot)].sort()) {
    const info = Object.hasOwn(snapshot.assets, asset)
      ? snapshot.assets[asset]
      : undefined;
    if (info === undefined || info.external !== undefined) continue;
    // A video goes as its still picture, the reduced versions stored beside
    // it (docs/adr/0064); the video itself is not in the page yet (F3-09b).
    if (info.mediaType.startsWith("video/")) {
      let stills: readonly AssetVersion[];
      try {
        stills = (await assets.versions?.(asset)) ?? [];
      } catch {
        stills = [];
      }
      for (const version of [...stills]
        .filter(
          (v) => IMAGE_MEDIA_TYPES.includes(v.mediaType) && v.width >= 1 && v.height >= 1,
        )
        .sort((a, b) => a.width - b.width))
        out.push({
          asset,
          source: { kind: "version", version },
          level: {
            mediaType: version.mediaType,
            width: version.width,
            height: version.height,
          },
        });
      continue;
    }
    if (!IMAGE_MEDIA_TYPES.includes(info.mediaType)) continue;
    const { width, height } = info;
    if (
      typeof width !== "number" ||
      typeof height !== "number" ||
      width < 1 ||
      height < 1
    )
      continue;
    const original = (): void => {
      out.push({
        asset,
        source: { kind: "original" },
        level: { mediaType: info.mediaType, width, height },
      });
    };
    if (info.mediaType === "image/svg+xml") {
      original();
      continue;
    }
    let versions: readonly AssetVersion[];
    try {
      versions = (await assets.versions?.(asset)) ?? [];
    } catch {
      versions = [];
    }
    const cap = quality === "full" ? Infinity : IMAGE_QUALITY_LEVELS[quality].longSide;
    const kept = versions
      .filter(
        (v) =>
          IMAGE_MEDIA_TYPES.includes(v.mediaType) &&
          v.width >= 1 &&
          v.height >= 1 &&
          Math.max(v.width, v.height) < cap,
      )
      .sort((a, b) => a.width - b.width);
    for (const version of kept)
      out.push({
        asset,
        source: { kind: "version", version },
        level: {
          mediaType: version.mediaType,
          width: version.width,
          height: version.height,
        },
      });
    if (quality === "full") {
      original();
      continue;
    }
    if (assets.reduced === undefined) {
      if (Math.max(width, height) <= cap || kept.length === 0) original();
      continue;
    }
    let made: ReducedImage | undefined;
    try {
      made = await assets.reduced(
        asset,
        { mediaType: info.mediaType, width, height },
        quality,
      );
    } catch {
      made = undefined;
    }
    if (made === undefined) original();
    else
      out.push({
        asset,
        source: {
          kind: "reduced",
          blob: new Blob([made.bytes as Uint8Array<ArrayBuffer>], {
            type: made.mediaType,
          }),
        },
        level: { mediaType: made.mediaType, width: made.width, height: made.height },
      });
  }
  return out;
}

/** What `writePresentation` needs. */
export interface PresentationInput {
  readonly snapshot: DocumentSnapshot;
  readonly quality: ImageQuality;
  readonly assets: ExportAssets;
  /** The program's fonts; without them the text is drawn in the viewer's. */
  readonly fonts: ProgramFonts | undefined;
  /** The standalone player's built script. */
  readonly script: string;
  write(chunk: Uint8Array): Promise<void>;
  readonly cancellation: Cancellation;
  progress(fraction: number | undefined): void;
}

/** What went into the page. */
export interface PresentationResult {
  /** Image versions that could not be read (written empty; the player draws other versions). */
  readonly missing: number;
  /** Whether the text has its fonts in the page (false when it needs some that could not be read). */
  readonly fonts: boolean;
  readonly fontFiles: number;
  readonly imageParts: number;
}

/** Writes the page of a presentation, piece by piece. */
export async function writePresentation(
  input: PresentationInput,
): Promise<PresentationResult> {
  const { snapshot, cancellation } = input;
  const encoder = new TextEncoder();
  const text = (value: string): Promise<void> => input.write(encoder.encode(value));

  // The fonts the text needs, and the image versions, numbered as parts.
  const uses = fontsUsed(snapshot);
  let files: readonly FontFile[] = [];
  let fontsRead = true;
  if (uses.length > 0) {
    try {
      files = input.fonts === undefined ? [] : await input.fonts.files();
    } catch {
      files = [];
    }
    fontsRead = files.length > 0;
  }
  const fontFiles = fontFilesFor(uses, files);
  throwIfCancelled(cancellation);
  const images = await imagePartsFor(snapshot, input.assets, input.quality);
  throwIfCancelled(cancellation);
  const own = ownFonts(snapshot);
  const ownFiles = [
    ...new Set(own.flatMap((font) => FONT_FACES.map((face) => font.faces[face]))),
  ].filter(
    (asset): asset is AssetId => asset !== undefined && !isExternal(snapshot, asset),
  );

  let part = 0;
  const fonts: EmbeddedFont[] = fontFiles.map((file) => ({
    part: part++,
    family: file.family,
    weight: weightOf(file.weight),
    style: file.style,
    ...(file.unicodeRange !== undefined ? { unicodeRange: file.unicodeRange } : {}),
  }));
  const levels: Record<string, EmbeddedImageLevel[]> = {};
  for (const image of images)
    (levels[image.asset] ??= []).push({ part: part++, ...image.level });

  const fontFileParts: Record<string, number> = {};
  for (const asset of ownFiles) fontFileParts[asset] = part++;

  const families = [...new Set(fontFiles.map((f) => f.family))].sort();
  const ownNames = [...new Set(own.map((f) => f.name).filter((n) => n !== null))].sort();
  const frame = await pageFrame({
    title: snapshot.title,
    script: input.script,
    head: htmlComment(notice(families, ownNames)),
  });
  const total = part + 1;
  let done = 0;
  const step = (): void => input.progress(++done / total);

  await text(frame.start);
  await text(
    `${dataElement({
      document: snapshot,
      images: levels,
      fonts,
      ...(ownFiles.length > 0 ? { fontFiles: fontFileParts } : {}),
    })}\n`,
  );
  let missing = 0;
  let fontsMissing = 0;
  const writePart = async (
    number: number,
    bytes: Uint8Array | undefined,
    image: boolean,
  ): Promise<void> => {
    throwIfCancelled(cancellation);
    if (bytes === undefined) {
      if (image) missing += 1;
      else fontsMissing += 1;
    }
    await text(
      `<script type="application/octet-stream" id="${PART_ELEMENT_PREFIX}${number}">`,
    );
    const all = bytes ?? new Uint8Array();
    for (let at = 0; at < all.length; at += SLICE_BYTES) {
      await text(base64(all.subarray(at, at + SLICE_BYTES)));
      throwIfCancelled(cancellation);
    }
    await text("</script>\n");
    step();
  };
  const read = async (load: () => Promise<Uint8Array | undefined>) => {
    try {
      return await load();
    } catch {
      return undefined;
    }
  };
  for (let i = 0; i < fontFiles.length; i++)
    await writePart(i, await read(() => fontFiles[i]!.bytes()), false);
  for (let i = 0; i < images.length; i++) {
    const image = images[i]!;
    const source = image.source;
    const bytes = await read(async () =>
      source.kind === "original"
        ? contentBytes(await input.assets.get(image.asset))
        : source.kind === "reduced"
          ? new Uint8Array(await source.blob.arrayBuffer())
          : (input.assets.version?.(image.asset, source.version) ?? undefined),
    );
    await writePart(fontFiles.length + i, bytes, true);
  }
  for (const asset of ownFiles)
    await writePart(
      fontFileParts[asset]!,
      await read(async () => contentBytes(await input.assets.get(asset))),
      false,
    );
  throwIfCancelled(cancellation);
  await text(frame.end);
  step();
  return {
    missing,
    fonts: fontsRead && fontsMissing === 0,
    fontFiles: fontFiles.length,
    imageParts: images.length,
  };
}
