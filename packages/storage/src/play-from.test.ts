// SPDX-License-Identifier: GPL-3.0-or-later

// Videos and sounds played straight from the store (the app,
// docs/adr/0068-playing-from-the-disk.md): the session asks the backend for
// an address under the asset's key, with the media type it is given, and
// only for an asset the store has taken.

import { describe, expect, it } from "vitest";
import type { MediaAddress, StorageBackend } from "./backend.ts";
import { keys } from "./layout.ts";
import { blobOf, machine, program } from "./test-helpers.ts";

function bytes(n: number, seed: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);
}

describe("playing from the store", () => {
  it("asks the backend for the asset's key with the media type given", async () => {
    const m = machine();
    const p = program(m);
    const asked: [string, string][] = [];
    (p.backend as StorageBackend).playFrom = async (key, mediaType) => {
      asked.push([key, mediaType]);
      return { url: `http://127.0.0.1:1/${asked.length}`, release() {} };
    };
    const session = await p.storage.create();
    const id = await session.putAsset(blobOf(bytes(500, 1)));
    const address = await session.playFrom(id, "video/webm");
    expect(address?.url).toBe("http://127.0.0.1:1/1");
    expect(asked).toEqual([[keys.asset(session.slot, id), "video/webm"]]);
    await session.close();
  });

  it("gives none where the backend has no way, or the store has not taken the asset", async () => {
    const m = machine();
    const p = program(m);
    const session = await p.storage.create();
    const id = await session.putAsset(blobOf(bytes(500, 2)));
    expect(await session.playFrom(id, "video/mp4")).toBeUndefined();

    const backend = p.backend as StorageBackend;
    let asked = 0;
    backend.playFrom = async () => {
      asked++;
      return { url: "http://127.0.0.1:1/x", release() {} };
    };
    m.store.failWrites(1, "full");
    const waiting = await session.putAsset(blobOf(bytes(700, 3)));
    expect(session.isStored(waiting)).toBe(false);
    // It waits in the session: played from its handle, not from the store.
    expect(await session.playFrom(waiting, "video/mp4")).toBeUndefined();
    expect(asked).toBe(0);
    await session.close();
  });

  it("gives none when the backend fails, so the handle is played instead", async () => {
    const m = machine();
    const p = program(m);
    (p.backend as StorageBackend).playFrom = (): Promise<MediaAddress | undefined> =>
      Promise.reject(new Error("no server"));
    const session = await p.storage.create();
    const id = await session.putAsset(blobOf(bytes(300, 4)));
    expect(await session.playFrom(id, "audio/mpeg")).toBeUndefined();
    expect((await session.getAsset(id))?.size).toBe(300);
    await session.close();
  });
});
