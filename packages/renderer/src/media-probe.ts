// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// What this machine makes of a video or a sound file (docs/adr/0064): whether
// it plays it (its first picture or sound decodes), the picture's size, its
// length, and a video's still picture at a moment, as a PNG for the reduced
// versions. Tried in a media element of the browser's own, unseen in the page.

import { addressOpened } from "./media-address.ts";
import { mediaRefused } from "./media-engine.ts";
import { placeUnseen } from "./media-element.ts";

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
 * A file at an address, played from there (the app plays from the disk,
 * docs/adr/0068), with its media type.
 */
export interface MediaAt {
  readonly url: string;
  readonly type: string;
}

/**
 * Tries a file in a media element. Never throws: anything that goes wrong is
 * a file this machine does not play. `at` is the still picture's moment in
 * seconds (default 0); `still: false` makes none. The file is a Blob, or an
 * address (`MediaAt`) the caller keeps.
 */
export async function probeMedia(
  blob: Blob | MediaAt,
  options: {
    readonly at?: number;
    readonly still?: boolean;
    readonly timeoutMs?: number;
  } = {},
): Promise<MediaProbe> {
  const doc = (globalThis as { document?: Document }).document;
  if (doc === undefined || typeof URL.createObjectURL !== "function" || mediaRefused())
    return { playable: false };
  const given = "url" in blob ? blob.url : null;
  const video = !blob.type.startsWith("audio/");
  const el = doc.createElement(video ? "video" : "audio");
  el.muted = true;
  el.preload = "auto";
  if (el instanceof HTMLVideoElement) el.playsInline = true;
  placeUnseen(el, doc);
  const url = given ?? URL.createObjectURL(blob as Blob);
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
    if (given !== null) addressOpened();
  } catch {
    release(el, url, given === null);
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
    const seek = async (t: number): Promise<void> => {
      if (Math.abs(el.currentTime - t) <= 0.001) return;
      const seeked = until(["seeked"]);
      el.currentTime = t;
      await seeked;
    };
    await seek(at);
    const canvas = doc.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx === null) return base;
    const drawn = (): boolean => {
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(el, 0, 0, width, height);
      return painted(ctx, width, height);
    };
    // A paused video can give nothing to draw (WebKit, before it has played
    // and in the first moments after a seek): a still picture that would be
    // empty is tried again, then after a moment of playing. A video with
    // see-through pictures, empty where the points are, gets none.
    if (!(await retry(drawn, STILL_WAIT_MS / 4))) {
      await playAMoment(el, STILL_WAIT_MS / 2);
      await seek(at);
      if (!(await retry(drawn, STILL_WAIT_MS / 4))) return base;
    }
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
    release(el, url, given === null);
  }
}

/** How long a video that plays may take to give its picture's size. */
const SIZE_WAIT_MS = 3_000;

/** How long a video that plays may take to give a picture to draw. */
const STILL_WAIT_MS = 4_000;

/**
 * Whether anything was drawn: a video's pictures cover their whole size, so
 * a few points of it tell.
 */
function painted(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  for (let i = 1; i <= 4; i++)
    for (let j = 1; j <= 4; j++) {
      const x = Math.min(width - 1, Math.floor((width * i) / 5));
      const y = Math.min(height - 1, Math.floor((height * j) / 5));
      if (ctx.getImageData(x, y, 1, 1).data[3]! > 0) return true;
    }
  return false;
}

/** Tries `done` until it holds or the time runs out. */
async function retry(done: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  for (;;) {
    if (done()) return true;
    if (Date.now() >= end) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Plays a video muted until it has moved on, or the time runs out; then pauses it. */
async function playAMoment(el: HTMLVideoElement, ms: number): Promise<void> {
  const from = el.currentTime;
  try {
    await el.play();
  } catch {
    return;
  }
  await retry(() => el.currentTime > from || el.ended || el.error !== null, ms);
  el.pause();
}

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
function release(el: HTMLMediaElement, url: string, made: boolean): void {
  el.remove();
  el.removeAttribute("src");
  try {
    el.load();
  } catch {
    // Let go of anyway.
  }
  if (made) URL.revokeObjectURL(url);
}
