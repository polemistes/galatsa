// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The URLs media elements play from (docs/adr/0064, docs/adr/0068): one per
// asset, a Blob URL made here or an address given (the app plays from the
// disk), let go of once when nothing uses it.

import { describe, expect, it } from "vitest";
import { addressOpened } from "./media-address.ts";
import { MediaUrls, type MediaAddress } from "./media.ts";

function address(url: string): MediaAddress & { released: number } {
  return {
    url,
    released: 0,
    release() {
      this.released++;
    },
  };
}

describe("media URLs", () => {
  it("plays an address given as it is, and releases it once when the last user lets go", async () => {
    const given = address("http://127.0.0.1:5/abc");
    let asked = 0;
    const urls = new MediaUrls(async () => {
      asked++;
      return given;
    });
    expect(await urls.acquire("a")).toBe("http://127.0.0.1:5/abc");
    expect(await urls.acquire("a")).toBe("http://127.0.0.1:5/abc");
    expect(asked).toBe(1);
    urls.release("a");
    expect(given.released).toBe(0);
    urls.release("a");
    expect(given.released).toBe(1);
    urls.release("a");
    expect(given.released).toBe(1);
  });

  it("releases an address that comes after it was let go of", async () => {
    const given = address("http://127.0.0.1:5/late");
    let arrive: (a: MediaAddress) => void = () => {};
    const urls = new MediaUrls(() => new Promise((done) => (arrive = done)));
    const url = urls.acquire("a");
    urls.release("a");
    arrive(given);
    expect(await url).toBeUndefined();
    expect(given.released).toBe(1);
  });

  it("releases addresses when an asset is forgotten and when disposed", async () => {
    const first = address("http://127.0.0.1:5/1");
    const second = address("http://127.0.0.1:5/2");
    const urls = new MediaUrls(async (asset) => (asset === "a" ? first : second));
    await urls.acquire("a");
    await urls.acquire("b");
    urls.forget("a");
    expect(first.released).toBe(1);
    urls.dispose();
    expect(second.released).toBe(1);
    expect(first.released).toBe(1);
  });

  it("falls back to a Blob when an address does not open, keeping every hold", async () => {
    const given = address("http://127.0.0.1:5/refused");
    const asked: boolean[] = [];
    const urls = new MediaUrls(async (_asset, { address: fromAddress }) => {
      asked.push(fromAddress);
      return fromAddress ? given : new Blob([new Uint8Array([1])], { type: "video/mp4" });
    });
    // Two players hold it (the canvas and the stage).
    expect(await urls.acquire("a")).toBe(given.url);
    await urls.acquire("a");
    expect(urls.fallBack("a", "http://127.0.0.1:5/other")).toBe(false);
    expect(urls.fallBack("a", given.url)).toBe(true);
    expect(given.released).toBe(1);
    // The other player's error with the same address: also a fall back.
    expect(urls.fallBack("a", given.url)).toBe(true);
    // A player asks again before letting go of its hold.
    const blob = await urls.acquire("a");
    expect(blob).toMatch(/^blob:/);
    urls.release("a");
    urls.release("a");
    expect(await urls.acquire("a")).toBe(blob);
    urls.release("a");
    urls.release("a");
    // Let go by all: asked again, never from an address.
    expect(await urls.acquire("a")).toMatch(/^blob:/);
    expect(asked).toEqual([true, false, false]);
    expect(given.released).toBe(1);
    urls.dispose();
  });

  it("makes a Blob URL of a Blob, and none for a missing file", async () => {
    const urls = new MediaUrls(async (asset) =>
      asset === "a"
        ? new Blob([new Uint8Array([1, 2, 3])], { type: "video/mp4" })
        : undefined,
    );
    expect(await urls.acquire("a")).toMatch(/^blob:/);
    expect(await urls.acquire("missing")).toBeUndefined();
    urls.dispose();
  });

  // Last: it changes the page's state for the rest of the file.
  it("does not fall back once an address has opened in the page: the file is one this machine does not play", async () => {
    const given = address("http://127.0.0.1:5/unplayable");
    const urls = new MediaUrls(async () => given);
    await urls.acquire("a");
    addressOpened();
    expect(urls.fallBack("a", given.url)).toBe(false);
    expect(given.released).toBe(0);
    urls.dispose();
  });
});
