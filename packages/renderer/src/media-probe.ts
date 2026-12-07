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
  if (el instanceof HTMLVideoElement) el.playsInline = true;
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
  } catch {
    release(el, url);
    return { playable: false };
  }
  // From here on the file plays: what goes wrong only costs the still
  // picture or the size.
  try {
    // A video can give its first data before its picture's size. One with
    // no picture at all (a WebM of sound only) waits the whole time.
    if (el instanceof HTMLVideoElement) await sized(el, SIZE_WAIT_MS);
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
    return {
      playable: true,
      ...(Number.isFinite(el.duration) ? { duration: el.duration } : {}),
    };
  } finally {
    release(el, url);
  }
}

/** How long a video that plays may take to give its picture's size. */
const SIZE_WAIT_MS = 3_000;

/**
 * Waits until a video knows its picture's size and has the picture, or the
 * time runs out. First by itself; then a seek, which decodes a picture; then
 * a moment of playing, muted (WebKit on macOS gives a WebM's size only once
 * it plays). It is left paused, wherever it got to.
 */
async function sized(el: HTMLVideoElement, ms: number): Promise<void> {
  const end = Date.now() + ms;
  const has = (): boolean =>
    el.videoWidth > 0 && el.videoHeight > 0 && el.readyState >= 2;
  const wait = async (until: number): Promise<boolean> => {
    while (!has()) {
      if (Date.now() >= Math.min(until, end) || el.error !== null) return false;
      await new Promise((done) => setTimeout(done, 50));
    }
    return true;
  };
  if (await wait(Date.now() + ms / 6)) return;
  const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
  if (duration > 0) {
    el.currentTime = Math.min(0.04, duration / 2);
    if (await wait(Date.now() + ms / 3)) return;
  }
  try {
    await el.play();
  } catch {
    return;
  }
  await wait(end);
  el.pause();
}

/** Lets go of a media element and its file. */
function release(el: HTMLMediaElement, url: string): void {
  el.removeAttribute("src");
  try {
    el.load();
  } catch {
    // Let go of anyway.
  }
  URL.revokeObjectURL(url);
}
