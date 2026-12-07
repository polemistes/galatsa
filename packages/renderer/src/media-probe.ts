// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// What this machine makes of a video or a sound file (docs/adr/0064): whether
// it plays it (its first picture or sound decodes), the picture's size, its
// length, and a video's still picture at a moment, as a PNG for the reduced
// versions. Tried in a media element of the browser's own, out of the page.

/** What a try at playing a file found. */
export interface MediaProbe {
  /** The browser opened it and decoded its first picture or sound. */
  readonly playable: boolean;
  /** The picture's size, for a video that plays. */
  readonly width?: number;
  readonly height?: number;
  /** Its length in seconds, where the browser knows it. */
  readonly duration?: number;
  /** A video's picture at the moment asked for, as a PNG. */
  readonly still?: Blob;
}

/** How long a file may take to open before it counts as one that does not play. */
export const PROBE_TIMEOUT_MS = 15_000;

/**
 * Tries a file in a media element. Never throws: anything that goes wrong is
 * a file this machine does not play. `at` is the still picture's moment in
 * seconds (default 0); `still: false` makes none.
 */
export async function probeMedia(
  blob: Blob,
  options: {
    readonly at?: number;
    readonly still?: boolean;
    readonly timeoutMs?: number;
  } = {},
): Promise<MediaProbe> {
  const doc = (globalThis as { document?: Document }).document;
  if (doc === undefined || typeof URL.createObjectURL !== "function")
    return { playable: false };
  const video = !blob.type.startsWith("audio/");
  const el = doc.createElement(video ? "video" : "audio");
  el.muted = true;
  el.preload = "auto";
  const url = URL.createObjectURL(blob);
  const timeout = options.timeoutMs ?? PROBE_TIMEOUT_MS;
  /** Waits for one of `events`, or fails on an error or the time running out. */
  const until = (events: readonly string[]): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => done(new Error("timeout")), timeout);
      const ok = (): void => done(null);
      const fail = (): void => done(new Error("error"));
      const done = (error: Error | null): void => {
        clearTimeout(timer);
        for (const e of events) el.removeEventListener(e, ok);
        el.removeEventListener("error", fail);
        if (error === null) resolve();
        else reject(error);
      };
      for (const e of events) el.addEventListener(e, ok);
      el.addEventListener("error", fail);
    });
  try {
    const opened = until(["loadeddata"]);
    el.src = url;
    await opened;
    const duration = Number.isFinite(el.duration) ? el.duration : undefined;
    if (
      !(el instanceof HTMLVideoElement) ||
      !(el.videoWidth > 0) ||
      !(el.videoHeight > 0)
    )
      return { playable: true, ...(duration !== undefined ? { duration } : {}) };
    const width = el.videoWidth;
    const height = el.videoHeight;
    const base = {
      playable: true,
      width,
      height,
      ...(duration !== undefined ? { duration } : {}),
    };
    if (options.still === false) return base;
    // The picture at the moment asked for (a seek decodes it).
    const at = Math.min(
      Math.max(0, options.at ?? 0),
      Math.max(0, (duration ?? 0) - 0.001),
    );
    if (Math.abs(el.currentTime - at) > 0.001) {
      const seeked = until(["seeked"]);
      el.currentTime = at;
      await seeked;
    }
    const canvas = doc.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return base;
    ctx.drawImage(el, 0, 0, width, height);
    const still = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    return still === null ? base : { ...base, still };
  } catch {
    return { playable: false };
  } finally {
    el.removeAttribute("src");
    try {
      el.load();
    } catch {
      // Let go of anyway.
    }
    URL.revokeObjectURL(url);
  }
}
