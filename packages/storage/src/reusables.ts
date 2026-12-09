// SPDX-License-Identifier: GPL-3.0-or-later

// Reusables (docs/adr/0044-library-part-2.md): elements and frames the user
// uses often, kept in the library apart from any presentation, with the bytes
// of their images, so that they can be put into any presentation, also when
// the one they came from is gone.
//
//   lib/r/<id>/info          name and time (JSON); the reusable exists once this does
//   lib/r/<id>/fragment      what was copied (the clipboard's fragment, JSON)
//   lib/r/<id>/picture       a small picture of it (JPEG), when there is one
//   lib/r/<id>/a/<asset id>  its images, by content address (a Blob in IndexedDB)
//   lib/r/<id>/af/<asset id> their sizes and CRC-32 (assets.ts)
//
// The fragment, the images and the picture are written first and the
// description last (`create`); removing takes the description first.

import type { AssetId } from "@galatsa/core";
import { ASSET_ID_PATTERN } from "@galatsa/core";
import { checkedBlob, storeAsset, type AssetKeys } from "./assets.ts";
import type { StorageBackend } from "./backend.ts";
import { digestBlob } from "./digest.ts";
import { encodeJson, libraryName, randomId } from "./layout.ts";

export const REUSABLES_PREFIX = "lib/r/";

const reusableKeys = {
  info: (id: string) => `${REUSABLES_PREFIX}${id}/info`,
  fragment: (id: string) => `${REUSABLES_PREFIX}${id}/fragment`,
  picture: (id: string) => `${REUSABLES_PREFIX}${id}/picture`,
  asset: (id: string, asset: string) => `${REUSABLES_PREFIX}${id}/a/${asset}`,
  all: (id: string) => `${REUSABLES_PREFIX}${id}/`,
};

export interface Reusable {
  id: string;
  name: string;
  createdAt: number;
}

/** What a reusable holds: the fragment as stored (unchecked JSON) and its images. */
export interface ReusableContent {
  fragment: unknown;
  assets: Map<AssetId, Blob>;
}

/** Where one image of a reusable and its facts are kept. */
function assetKeysOf(id: string, asset: string): AssetKeys {
  return {
    asset: reusableKeys.asset(id, asset),
    facts: `${REUSABLES_PREFIX}${id}/af/${asset}`,
  };
}

const decoder = new TextDecoder();

function idOf(key: string): string {
  return key.slice(REUSABLES_PREFIX.length).split("/")[0]!;
}

/** The reusables, the newest first. */
export async function listReusables(backend: StorageBackend): Promise<Reusable[]> {
  const ids = [
    ...new Set(
      (await backend.list(REUSABLES_PREFIX))
        .filter((key) => key.endsWith("/info"))
        .map(idOf),
    ),
  ];
  const out: Reusable[] = [];
  for (const id of ids) {
    const bytes = await backend.read(reusableKeys.info(id)).catch(() => undefined);
    if (!bytes) continue;
    try {
      const raw = JSON.parse(decoder.decode(bytes)) as Record<string, unknown>;
      out.push({
        id,
        name: typeof raw["name"] === "string" ? raw["name"] : "",
        createdAt: typeof raw["createdAt"] === "number" ? raw["createdAt"] : 0,
      });
    } catch {
      // A damaged description: not listed.
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/** Keeps a reusable; its description. Throws if the store does not take it. */
export async function addReusable(
  backend: StorageBackend,
  input: {
    name: string;
    fragment: unknown;
    assets: ReadonlyMap<AssetId, Blob>;
    picture: Uint8Array | null;
    now: number;
  },
): Promise<Reusable> {
  const id = randomId();
  for (const [asset, blob] of input.assets) {
    const digest = await digestBlob(blob);
    // One that does not read as its id is not kept: the reusable shows it missing.
    if (digest.id === asset)
      await storeAsset(backend, assetKeysOf(id, asset), blob, digest);
  }
  await backend.write(reusableKeys.fragment(id), encodeJson(input.fragment));
  if (input.picture !== null && input.picture.length > 0)
    await backend.write(reusableKeys.picture(id), input.picture);
  const info = { name: libraryName(input.name), createdAt: input.now };
  if (!(await backend.create(reusableKeys.info(id), encodeJson(info))))
    throw new Error("A reusable's id was taken");
  return { id, ...info };
}

/** What a reusable holds; null if it is gone or its fragment cannot be read. */
export async function readReusable(
  backend: StorageBackend,
  id: string,
): Promise<ReusableContent | null> {
  if (!(await backend.read(reusableKeys.info(id)).catch(() => undefined))) return null;
  const bytes = await backend.read(reusableKeys.fragment(id)).catch(() => undefined);
  if (!bytes) return null;
  let fragment: unknown;
  try {
    fragment = JSON.parse(decoder.decode(bytes));
  } catch {
    return null;
  }
  const assets = new Map<AssetId, Blob>();
  const prefix = `${REUSABLES_PREFIX}${id}/a/`;
  for (const key of await backend.list(prefix)) {
    const asset = key.slice(prefix.length);
    const data = await readReusableAsset(backend, id, asset);
    if (data !== undefined) assets.set(asset as AssetId, data);
  }
  return { fragment, assets };
}

/** A reusable's image, checked against its id (see `checkedBlob`). */
async function readReusableAsset(
  backend: StorageBackend,
  id: string,
  asset: string,
): Promise<Blob | undefined> {
  if (!ASSET_ID_PATTERN.test(asset)) return undefined;
  return checkedBlob(backend, assetKeysOf(id, asset), asset as AssetId).catch(
    () => undefined,
  );
}

/** An image from any reusable that has it; undefined if none. */
export async function findReusableAsset(
  backend: StorageBackend,
  asset: AssetId,
): Promise<Blob | undefined> {
  const suffix = `/a/${asset}`;
  for (const key of await backend.list(REUSABLES_PREFIX)) {
    if (!key.endsWith(suffix)) continue;
    const bytes = await readReusableAsset(backend, idOf(key), asset);
    if (bytes !== undefined) return bytes;
  }
  return undefined;
}

export async function reusablePicture(
  backend: StorageBackend,
  id: string,
): Promise<Uint8Array | null> {
  const bytes = await backend.read(reusableKeys.picture(id)).catch(() => undefined);
  return bytes !== undefined && bytes.length > 0 ? bytes : null;
}

export async function renameReusable(
  backend: StorageBackend,
  id: string,
  name: string,
): Promise<boolean> {
  const bytes = await backend.read(reusableKeys.info(id)).catch(() => undefined);
  if (!bytes) return false;
  try {
    const raw = JSON.parse(decoder.decode(bytes)) as Record<string, unknown>;
    await backend.write(
      reusableKeys.info(id),
      encodeJson({ ...raw, name: libraryName(name) }),
    );
    return true;
  } catch {
    return false;
  }
}

/** Removes a reusable: its description first, so what is left never counts. */
export async function deleteReusable(backend: StorageBackend, id: string): Promise<void> {
  await backend.remove([reusableKeys.info(id)]);
  await backend.remove(await backend.list(reusableKeys.all(id)));
}

/** A new id for a reusable is random; this checks one read from a key or a caller. */
export function isReusableId(id: string): boolean {
  return /^[a-z0-9]{20}$/.test(id) && !id.includes("/");
}
