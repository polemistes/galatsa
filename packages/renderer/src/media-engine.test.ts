// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";
import { mediaMissing, mediaRefused, refuseMedia } from "./media-engine.ts";
import { probeMedia } from "./media-probe.ts";

describe("a machine that cannot play media", () => {
  afterEach(() => refuseMedia(null));

  it("makes no media element, and tells the user once", async () => {
    const tell = vi.fn();
    refuseMedia(["gst-plugins-good"], tell);
    expect(mediaMissing()).toEqual(["gst-plugins-good"]);
    expect(mediaRefused()).toBe(true);
    expect(mediaRefused()).toBe(true);
    expect(tell).toHaveBeenCalledTimes(1);
    expect(await probeMedia(new Blob([], { type: "video/webm" }))).toEqual({
      playable: false,
    });
  });

  it("plays where nothing is missing", () => {
    refuseMedia([]);
    expect(mediaRefused()).toBe(false);
    expect(mediaMissing()).toBeNull();
  });
});
