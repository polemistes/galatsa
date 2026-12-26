// SPDX-License-Identifier: GPL-3.0-or-later

// The asset store importers put files into (docs/adr/0005 section 6.1), over
// the storage session: each file is stored once, by the SHA-256 of its bytes,
// and an image's reduced versions are made right away, when it is added
// (docs/adr/0012-images-and-assets.md), so that drawing it never needs the
// original until it is that large on screen. Files go in and come out as
// Blobs (docs/adr/0006-storage.md, section 4.4): a video is never read whole
// into memory here.

import type { AssetId, AssetInfo } from "@galatsa/core";
import {
  IMAGE_QUALITY_LEVELS,
  type AssetStore,
  type ExportAssets,
} from "@galatsa/extension-api/editing";
import {
  pictureType,
  type AssetPreview,
  type PreviewFacts,
  type PreviewMediaType,
} from "@galatsa/format";
import {
  makeImagePreviews,
  measureImage,
  previewSizes,
  addressesOpen,
  probeMedia,
  reduceImage,
  type MediaAddress,
  type MediaAt,
  type MediaProbe,
} from "@galatsa/renderer";

/** What the editor needs of the storage session for assets. */
export interface AssetAccess {
  putAsset(content: Blob): Promise<AssetId>;
  /** A handle to the content; its media type may be empty. */
  getAsset(id: AssetId): Promise<Blob | undefined>;
  /** With `replace`, versions of the same size already stored are overwritten. */
  putPreviews(
    id: AssetId,
    previews: readonly AssetPreview[],
    options?: { readonly replace?: boolean },
  ): Promise<void>;
  previewFacts(id: AssetId): Promise<PreviewFacts[]>;
  getPreview(id: AssetId, facts: PreviewFacts): Promise<Uint8Array | undefined>;
  /** False while the store has not taken the asset (it is full). */
  isStored?(id: AssetId): boolean;
  /**
   * An address a video or a sound plays from straight from the store, as
   * `mediaType` (the app, docs/adr/0068); undefined where there is none.
   */
  playFrom?(id: AssetId, mediaType: string): Promise<MediaAddress | undefined>;
}

/** Makes the reduced versions of an image file (the renderer's, by default). */
export type PreviewMaker = (
  blob: Blob,
  natural: { readonly width: number; readonly height: number },
) => Promise<readonly AssetPreview[]>;

/** True for media types the renderer draws as images. */
export function isImageType(mediaType: string): boolean {
  const type = pictureType(mediaType);
  return (
    type === "image/png" ||
    type === "image/jpeg" ||
    type === "image/webp" ||
    type === "image/svg+xml" ||
    type === "image/gif" ||
    type === "image/avif"
  );
}

/**
 * The sizes of an image's reduced versions that the store does not have:
 * those `previewSizes` gives for its natural size, less the stored ones.
 */
export function missingPreviews(
  natural: { readonly width: number; readonly height: number },
  stored: readonly PreviewFacts[],
): { width: number; height: number }[] {
  return previewSizes(natural.width, natural.height).filter(
    (want) => !stored.some((s) => s.width === want.width && s.height === want.height),
  );
}

/**
 * Makes and stores an image's reduced versions unless the store has every
 * one of them: one that is missing (a file shared with the smallest only, a
 * store that failed half way) has the whole set made again, and the store
 * keeps what it had. With `replace`, the set is made and stored over what is
 * there (versions that would not decode). Never throws: an image whose
 * versions cannot be made is drawn from its original. Returns whether
 * versions were stored.
 */
export async function ensurePreviews(
  access: AssetAccess,
  id: AssetId,
  content: Blob,
  facts: {
    readonly mediaType: string;
    readonly width?: number;
    readonly height?: number;
  },
  make: PreviewMaker = makeImagePreviews,
  options: { readonly replace?: boolean } = {},
): Promise<boolean> {
  const { width, height, mediaType } = facts;
  if (!isImageType(mediaType) || width === undefined || height === undefined)
    return false;
  if (previewSizes(width, height).length === 0) return false;
  try {
    const replace = options.replace === true;
    if (!replace) {
      const stored = await access.previewFacts(id);
      if (missingPreviews({ width, height }, stored).length === 0) return false;
    }
    const previews = await make(typed(content, mediaType), { width, height });
    if (previews.length === 0) return false;
    await access.putPreviews(id, previews, { replace });
    return true;
  } catch {
    return false;
  }
}

/**
 * The content with its media type, for the browser's decoders and players:
 * a part of the same Blob, not a copy (the store's handles have none).
 */
export function typed(content: Blob, mediaType: string): Blob {
  const type = pictureType(mediaType);
  return content.type === type ? content : content.slice(0, content.size, type);
}

/** True for the media types of videos and sounds. */
function isAvType(mediaType: string): boolean {
  return mediaType.startsWith("video/") || mediaType.startsWith("audio/");
}

/** Tries whether this machine plays a video or a sound (the renderer's, by default). */
export type MediaProber = (file: Blob | MediaAt) => Promise<MediaProbe>;

/** Finds an image's pixel size by decoding it (the renderer's, by default). */
export type ImageMeasurer = (blob: Blob) => Promise<{ width: number; height: number }>;

/**
 * The asset store for importers: stores bytes once and makes an image's
 * reduced versions. An image whose importer could not read its size from the
 * header gets it by decoding, so it can be drawn; if that fails too, the
 * description has no size and the importer does not insert it.
 */
export function sessionAssetStore(
  access: AssetAccess,
  make?: PreviewMaker,
  measure: ImageMeasurer = measureImage,
  probe: MediaProber = probeMedia,
): AssetStore &
  Required<Pick<ExportAssets, "versions" | "version" | "reduced">> & {
    isStored(id: AssetId): boolean;
    playFrom?(id: AssetId, mediaType: string): Promise<MediaAddress | undefined>;
  } {
  return {
    async put(content, given) {
      const id = await access.putAsset(content);
      if (isAvType(given.mediaType)) {
        // In the app, the file is tried where the store keeps it, played
        // from the disk: the page holds none of it (docs/adr/0068).
        // One the engine does not play from there is tried from a Blob,
        // as before (an engine that refuses the address).
        const address = await access.playFrom?.(id, given.mediaType);
        if (address !== undefined) {
          try {
            const at = { url: address.url, type: given.mediaType };
            const put = await putMedia(access, id, at, content.size, given, make, probe);
            // Where addresses open, one that does not is a file this
            // machine does not play: no Blob is made of it.
            if (put.media.playable || addressesOpen()) return put;
          } finally {
            address.release();
          }
        }
      }
      // The store's handle from here on: the Blob given may be a part of a
      // file of the user's.
      const stored = (await access.getAsset(id)) ?? content;
      if (isAvType(given.mediaType))
        return putMedia(
          access,
          id,
          typed(stored, given.mediaType),
          stored.size,
          given,
          make,
          probe,
        );
      let facts = given;
      if (
        isImageType(facts.mediaType) &&
        (facts.width === undefined || facts.height === undefined)
      ) {
        try {
          const size = await measure(typed(stored, facts.mediaType));
          if (size.width > 0 && size.height > 0)
            facts = { ...facts, width: size.width, height: size.height };
        } catch {
          // Not an image the browser can decode: no size.
        }
      }
      await ensurePreviews(access, id, stored, facts, make);
      const info: AssetInfo = { ...facts, byteLength: stored.size };
      return { id, info };
    },
    get: (id) => access.getAsset(id),
    isStored: (id) => access.isStored?.(id) ?? true,
    ...(access.playFrom !== undefined
      ? {
          playFrom: (id: AssetId, mediaType: string) => access.playFrom!(id, mediaType),
        }
      : {}),
    // For exports that carry the reduced versions (the HTML file, F2-03).
    async versions(id) {
      const facts = await access.previewFacts(id);
      return [...facts].sort((a, b) => a.width * a.height - b.width * b.height);
    },
    // Smaller copies for sharing (docs/adr/0037-file-size.md): made from the
    // original each time an export asks; nothing is stored.
    async reduced(id, info, level) {
      const content = await access.getAsset(id);
      if (content === undefined) return undefined;
      try {
        const made = await reduceImage(
          typed(content, info.mediaType),
          info,
          IMAGE_QUALITY_LEVELS[level],
        );
        return made ?? undefined;
      } catch {
        // Not an image the browser can decode: the original goes as it is.
        return undefined;
      }
    },
    version(id, version) {
      const type = version.mediaType;
      if (type !== "image/webp" && type !== "image/png" && type !== "image/jpeg")
        return Promise.resolve(undefined);
      return access.getPreview(id, {
        width: version.width,
        height: version.height,
        mediaType: type satisfies PreviewMediaType,
      });
    },
  };
}

/**
 * A video or a sound that was stored (`file`: its handle with its media
 * type, or an address it plays from; `size`: its bytes): whether this machine plays it, its
 * picture's size as the browser shows it, and a video's still
 * picture, kept as reduced versions of the video asset (docs/adr/0064), so
 * the video is drawn before its file is opened. Never throws.
 */
async function putMedia(
  access: AssetAccess,
  id: AssetId,
  file: Blob | MediaAt,
  size: number,
  given: Omit<AssetInfo, "byteLength" | "external">,
  make: PreviewMaker = makeImagePreviews,
  probe: MediaProber,
): Promise<{ id: AssetId; info: AssetInfo; media: { playable: boolean } }> {
  let probed: MediaProbe = { playable: false };
  try {
    probed = await probe(file);
  } catch {
    // Counted as a file this machine does not play.
  }
  // The size the browser shows goes before the header's: a video filmed on
  // its side (a phone's) has its turn in the header's matrix, and the
  // browser shows it turned.
  let facts = given;
  if (probed.width !== undefined && probed.height !== undefined)
    facts = { ...facts, width: probed.width, height: probed.height };
  const { width, height } = facts;
  if (probed.still !== undefined && width !== undefined && height !== undefined) {
    try {
      const stored = await access.previewFacts(id);
      if (missingPreviews({ width, height }, stored).length > 0) {
        const previews = await make(probed.still, { width, height });
        if (previews.length > 0) await access.putPreviews(id, previews);
      }
    } catch {
      // Drawn as a film strip until it plays.
    }
  }
  return {
    id,
    info: { ...facts, byteLength: size },
    media: { playable: probed.playable },
  };
}
