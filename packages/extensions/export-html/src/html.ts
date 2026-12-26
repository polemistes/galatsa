// SPDX-License-Identifier: GPL-3.0-or-later

// Writing a presentation as one HTML page with the standalone player
// (docs/adr/0030-the-standalone-player.md, "Data in the page"): the document
// for sharing as JSON, then each image version and font file as a part,
// then the player. Written piece by piece as it is read: one part at a
// time is held, in slices, so that a presentation with many large images is
// never held whole in memory more than once (by the host, which keeps what
// is written). Videos and sounds go into the page in parts of their own, or
// as files beside it that the host writes from the assets' handles. See
// docs/adr/0035-html-export.md.

import { referencedAssets, type AssetId, type DocumentSnapshot } from "@galatsa/core";
import { isProgramData, mediaFileName, pictureType } from "@galatsa/format";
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
  type EmbeddedMedia,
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

/**
 * A video or a sound in the page is cut into parts of this many bytes (16
 * slices, 3 MiB), each its own script element: a part's text is then 4 MiB,
 * far below the longest string an engine makes (Chromium's is about 512 M
 * characters), and the player decodes one at a time into the file's Blob.
 */
export const MEDIA_PART_BYTES = 16 * SLICE_BYTES;

/**
 * Where the videos and sounds go: into the page, into files beside it, or
 * nowhere (the page shows their still pictures).
 */
export type MediaPlace = "page" | "beside" | "none";

/** A video or a sound the presentation shows, as the document describes it. */
export interface MediaAsset {
  readonly asset: AssetId;
  readonly mediaType: string;
  readonly byteLength: number;
}

/** The videos and sounds a presentation refers to, by id. */
export function mediaAssetsOf(snapshot: DocumentSnapshot): MediaAsset[] {
  const out: MediaAsset[] = [];
  for (const asset of [...referencedAssets(snapshot)].sort()) {
    if (!Object.hasOwn(snapshot.assets, asset)) continue;
    const info = snapshot.assets[asset]!;
    if (!info.mediaType.startsWith("video/") && !info.mediaType.startsWith("audio/"))
      continue;
    out.push({ asset, mediaType: info.mediaType, byteLength: info.byteLength });
  }
  return out;
}

/**
 * The program's own data that elements are drawn from (a map's piece of the map
 * data, docs/adr/0073-the-map-element.md): carried as it is, whatever the
 * quality of the images, since the page can get it from nowhere else. Not a
 * picture among them (a map's relief): that goes with the images.
 */
export function dataAssetsOf(snapshot: DocumentSnapshot): AssetId[] {
  return [...referencedAssets(snapshot)].sort().filter((asset) => {
    if (!Object.hasOwn(snapshot.assets, asset)) return false;
    const { mediaType } = snapshot.assets[asset]!;
    return isProgramData(mediaType) && pictureType(mediaType) === mediaType;
  });
}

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
 * SVG goes as it is (drawn sharp at any size). A video's stored still
 * pictures go too; the video itself is written by `writePresentation`.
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
    if (info === undefined) continue;
    // A video's still pictures, the reduced versions stored beside it
    // (docs/adr/0064), shown before it plays and where it cannot.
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
    const mediaType = pictureType(info.mediaType);
    if (!IMAGE_MEDIA_TYPES.includes(mediaType)) continue;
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
        level: { mediaType, width, height },
      });
    };
    if (mediaType === "image/svg+xml") {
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
      made = await assets.reduced(asset, { mediaType, width, height }, quality);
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
  /** Where the videos and sounds go; "none" by default. */
  readonly media?: MediaPlace;
  /** Writes a file beside the page (for media "beside"): its name, and the asset's handle. */
  writeFile?(name: string, blob: Blob): Promise<void>;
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
  /** Maps' data that could not be read (written empty; the map says that it is missing). */
  readonly dataMissing: number;
  /** Videos and sounds that could not be read: the page shows their still pictures. */
  readonly mediaMissing: number;
  /** The files written beside the page. */
  readonly besideFiles: number;
}

/** Writes the page of a presentation, piece by piece. */
export async function writePresentation(
  input: PresentationInput,
): Promise<PresentationResult> {
  const { snapshot, cancellation } = input;
  const encoder = new TextEncoder();
  const text = (value: string): Promise<void> => input.write(encoder.encode(value));

  // The fonts the text needs, and the image versions, numbered as parts.
  const uses = await fontsUsed(snapshot, {
    bytes: async (asset) => {
      throwIfCancelled(cancellation);
      const file = await input.assets.get(asset);
      return file === undefined ? undefined : new Uint8Array(await file.arrayBuffer());
    },
  });
  throwIfCancelled(cancellation);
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
  ].filter((asset): asset is AssetId => asset !== undefined);
  const dataFiles = dataAssetsOf(snapshot);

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

  const fileParts: Record<string, number> = {};
  for (const asset of [...ownFiles, ...dataFiles]) fileParts[asset] ??= part++;

  // The videos and sounds: their handles first (nothing is read yet), so
  // that the data can say where each is.
  const place = input.media ?? "none";
  if (place === "beside" && input.writeFile === undefined)
    throw new Error("Media beside the page need writeFile");
  const media: Record<string, EmbeddedMedia> = {};
  const mediaParts: { first: number; blob: Blob }[] = [];
  const besides: { name: string; blob: Blob }[] = [];
  let mediaMissing = 0;
  if (place !== "none")
    for (const item of mediaAssetsOf(snapshot)) {
      throwIfCancelled(cancellation);
      let blob: Blob | undefined;
      try {
        blob = await input.assets.get(item.asset);
      } catch {
        blob = undefined;
      }
      if (blob === undefined) {
        mediaMissing += 1;
        continue;
      }
      if (place === "beside") {
        const name = mediaFileName(item.asset, item.mediaType);
        media[item.asset] = { mediaType: item.mediaType, file: name };
        besides.push({ name, blob });
        continue;
      }
      const count = Math.max(1, Math.ceil(blob.size / MEDIA_PART_BYTES));
      const numbers = Array.from({ length: count }, (_, i) => part + i);
      part += count;
      media[item.asset] = { mediaType: item.mediaType, parts: numbers };
      mediaParts.push({ first: numbers[0]!, blob });
    }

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
      ...(Object.keys(fileParts).length > 0 ? { files: fileParts } : {}),
      ...(Object.keys(media).length > 0 ? { media } : {}),
    })}\n`,
  );
  /** Parts of each kind that could not be read; a video's pieces are counted where they are read. */
  const missing = { image: 0, font: 0, data: 0, media: 0 };
  const writePart = async (
    number: number,
    bytes: Uint8Array | undefined,
    kind: keyof typeof missing,
  ): Promise<void> => {
    throwIfCancelled(cancellation);
    if (bytes === undefined) missing[kind] += 1;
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
    await writePart(i, await read(() => fontFiles[i]!.bytes()), "font");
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
    await writePart(fontFiles.length + i, bytes, "image");
  }
  const data = new Set<string>(dataFiles);
  for (const [asset, number] of Object.entries(fileParts))
    await writePart(
      number,
      await read(async () => contentBytes(await input.assets.get(asset as AssetId))),
      data.has(asset) ? "data" : "font",
    );
  // A video or sound a piece at a time, read from its handle. One that
  // cannot be read is written empty: the player shows its still picture.
  for (const { first, blob } of mediaParts) {
    const count = Math.max(1, Math.ceil(blob.size / MEDIA_PART_BYTES));
    let failed = false;
    for (let i = 0; i < count; i++) {
      const bytes = failed
        ? undefined
        : await read(
            async () =>
              new Uint8Array(
                await blob
                  .slice(
                    i * MEDIA_PART_BYTES,
                    Math.min(blob.size, (i + 1) * MEDIA_PART_BYTES),
                  )
                  .arrayBuffer(),
              ),
          );
      if (bytes === undefined && !failed) {
        failed = true;
        mediaMissing += 1;
      }
      await writePart(first + i, bytes, "media");
    }
  }
  throwIfCancelled(cancellation);
  await text(frame.end);
  step();
  for (const file of besides) {
    throwIfCancelled(cancellation);
    await input.writeFile!(file.name, file.blob);
  }
  return {
    missing: missing.image,
    fonts: fontsRead && missing.font === 0,
    fontFiles: fontFiles.length,
    imageParts: images.length,
    dataMissing: missing.data,
    mediaMissing,
    besideFiles: besides.length,
  };
}
