// SPDX-License-Identifier: GPL-3.0-or-later

// A copy to share (docs/adr/0037-file-size.md): the presentation as a
// .galatsa file for others, from the document for sharing (T15: nothing
// deleted travels with it, and no merge history), with its images at the
// level the user chooses: the originals, or smaller copies made for it.
//
// A smaller copy is a new asset: its id is the SHA-256 of its bytes, and
// every reference to the original's id in the copy is changed to it. Its
// description keeps the original's natural size (crops are in the
// original's pixels, docs/adr/0012), with the new media type and length;
// the renderer draws an image at its natural size whatever its pixels.
//
// The presentation itself is never changed.

import {
  EXTENSION_API_VERSION,
  defineViewExtension,
  messageKey,
} from "@galatsa/extension-api";
import {
  defineEditExtension,
  throwIfCancelled,
  type EditExtension,
  type ExportAssets,
  type ExporterDefinition,
  type ExportOptionValues,
  type ImageQuality,
  type Notice,
} from "@galatsa/extension-api/editing";
import {
  referencedAssets,
  type AssetId,
  type AssetInfo,
  type DocumentSnapshot,
} from "@galatsa/core";
import { FILE_EXTENSION, MIMETYPE, writeGalatsaFile } from "@galatsa/format";
import type { BundleKey } from "@galatsa/i18n";
import { shareCopyMessages } from "./messages/index.ts";

export { shareCopyMessages };

export const SHARE_COPY_EXTENSION = "galatsa.share-copy";

function label(key: BundleKey<typeof shareCopyMessages>) {
  return messageKey(shareCopyMessages, key);
}

/** The chosen image quality; "optimized" by default. */
export function chosenQuality(options: ExportOptionValues): ImageQuality {
  const value = options["images"];
  return value === "full" || value === "small" ? value : "optimized";
}

/** The asset id of bytes: "sha256-" and the hex of their SHA-256. */
export async function assetIdOf(bytes: Uint8Array): Promise<AssetId> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>),
  );
  return `sha256-${[...digest].map((b) => b.toString(16).padStart(2, "0")).join("")}` as AssetId;
}

const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
};

/** A display name with the extension of its new media type. */
function renamed(name: string | undefined, mediaType: string): string | undefined {
  const ext = EXTENSIONS[mediaType];
  if (name === undefined || ext === undefined) return name;
  const dot = name.lastIndexOf(".");
  return `${dot > 0 ? name.slice(0, dot) : name}.${ext}`;
}

/** What `shareCopy` made. */
export interface ShareCopy {
  readonly snapshot: DocumentSnapshot;
  readonly assets: ReadonlyMap<AssetId, Uint8Array>;
  /** Assets whose bytes could not be read: left out. */
  readonly missing: number;
  /** Assets replaced by a smaller copy. */
  readonly reduced: number;
}

/**
 * The copy's document and asset bytes: every asset the document uses, the
 * images at `quality` (a smaller copy where the host makes one and it is
 * smaller), with the references changed to the copies' ids.
 */
export async function shareCopy(
  snapshot: DocumentSnapshot,
  assets: ExportAssets,
  quality: ImageQuality,
  step: (done: number, of: number) => void = () => {},
  cancelled: () => void = () => {},
): Promise<ShareCopy> {
  const ids = [...referencedAssets(snapshot)].filter((id) =>
    Object.hasOwn(snapshot.assets, id),
  );
  const bytes = new Map<AssetId, Uint8Array>();
  const infos: Record<string, AssetInfo> = {};
  const rename = new Map<string, AssetId>();
  let missing = 0;
  let reduced = 0;
  for (let i = 0; i < ids.length; i++) {
    cancelled();
    step(i, ids.length);
    const id = ids[i]!;
    const info = snapshot.assets[id]!;
    if (info.external !== undefined) {
      infos[id] = info;
      continue;
    }
    const { width, height } = info;
    if (
      quality !== "full" &&
      assets.reduced !== undefined &&
      typeof width === "number" &&
      typeof height === "number"
    ) {
      const made = await assets
        .reduced(id, { mediaType: info.mediaType, width, height }, quality)
        .catch(() => undefined);
      if (made !== undefined) {
        const newId = await assetIdOf(made.bytes);
        rename.set(id, newId);
        bytes.set(newId, made.bytes);
        const name = renamed(info.name, made.mediaType);
        infos[newId] = {
          ...info,
          mediaType: made.mediaType,
          byteLength: made.bytes.length,
          ...(name !== undefined ? { name } : {}),
        };
        reduced++;
        continue;
      }
    }
    const original = await assets.get(id).catch(() => undefined);
    if (original === undefined) {
      missing++;
      continue;
    }
    bytes.set(id, new Uint8Array(await original.arrayBuffer()));
    infos[id] = info;
  }
  step(ids.length, ids.length);
  // Asset ids are SHA-256 digests, unique: every string equal to one is a
  // reference to it.
  const changed = (
    rename.size === 0
      ? snapshot
      : (JSON.parse(
          JSON.stringify(snapshot, (_key, value: unknown) =>
            typeof value === "string" && rename.has(value) ? rename.get(value) : value,
          ),
        ) as DocumentSnapshot)
  ) as DocumentSnapshot;
  return {
    snapshot: { ...changed, assets: infos } as DocumentSnapshot,
    assets: bytes,
    missing,
    reduced,
  };
}

export const copyExporter: ExporterDefinition = {
  name: "copy",
  label: label("copy"),
  description: label("copy.description"),
  quick: true,
  fileType: {
    label: label("file-type"),
    mediaTypes: [MIMETYPE],
    extensions: [FILE_EXTENSION.slice(1)],
  },
  scopes: ["canvas"],
  options: [
    {
      key: "images",
      label: label("images"),
      quick: true,
      control: {
        kind: "select",
        options: [
          { value: "full", label: label("images.full") },
          { value: "optimized", label: label("images.optimized") },
          { value: "small", label: label("images.small") },
        ],
      },
      default: "optimized",
    },
  ],
  sizeBeforeSave: true,
  async write(input, output, context) {
    const copy = await shareCopy(
      input.snapshot,
      input.assets,
      chosenQuality(input.options),
      (done, of) => context.progress(of === 0 ? 1 : (done / of) * 0.9),
      () => throwIfCancelled(context.cancellation),
    );
    throwIfCancelled(context.cancellation);
    const written = writeGalatsaFile(copy.snapshot, (id) => copy.assets.get(id), {
      forSharing: true,
    });
    await output.write(written.bytes);
    context.progress(1);
    const notices: Notice[] = [];
    if (copy.missing > 0)
      notices.push({ message: label("notice.missing"), values: { count: copy.missing } });
    return { notices };
  },
};

export const shareCopyViewExtension = defineViewExtension({
  id: SHARE_COPY_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [shareCopyMessages],
});

export const shareCopyExtension: EditExtension = defineEditExtension({
  view: shareCopyViewExtension,
  contributes: { exporters: [copyExporter] },
});
